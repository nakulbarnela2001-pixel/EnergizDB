const test = require('node:test');
const assert = require('node:assert/strict');
const crc32 = (buffer) => {
  let checksum = 0xffffffff;
  for (const byte of buffer) {
    checksum ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      checksum = checksum & 1 ? (checksum >>> 1) ^ 0xedb88320 : checksum >>> 1;
    }
  }
  return (checksum ^ 0xffffffff) >>> 0;
};
const XLSX = require('@e965/xlsx');
const {
  buildMappingOptions,
  buildDatasetFromSheet,
  extractTabularRows,
  parseTabularFile,
  parseTextReportFile,
  parseWordFile
} = require('../src/services/tabular-extraction');

function createStoredZip(entries) {
  const localChunks = [];
  const directoryChunks = [];
  let localOffset = 0;

  for (const [fileName, content] of Object.entries(entries)) {
    const name = Buffer.from(fileName, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const checksum = crc32(data);
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(data.length, 18);
    localHeader.writeUInt32LE(data.length, 22);
    localHeader.writeUInt16LE(name.length, 26);
    localChunks.push(localHeader, name, data);

    const directoryHeader = Buffer.alloc(46);
    directoryHeader.writeUInt32LE(0x02014b50, 0);
    directoryHeader.writeUInt16LE(20, 4);
    directoryHeader.writeUInt16LE(20, 6);
    directoryHeader.writeUInt32LE(checksum, 16);
    directoryHeader.writeUInt32LE(data.length, 20);
    directoryHeader.writeUInt32LE(data.length, 24);
    directoryHeader.writeUInt16LE(name.length, 28);
    directoryHeader.writeUInt32LE(localOffset, 42);
    directoryChunks.push(directoryHeader, name);
    localOffset += localHeader.length + name.length + data.length;
  }

  const directory = Buffer.concat(directoryChunks);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(entries).length, 8);
  end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...localChunks, directory, end]);
}

test('sales rows with missing dates or amounts are invalid', () => {
  const sheets = parseTabularFile(Buffer.from([
    'Customer,Product,Voucher Date,Quantity,Amount',
    'Shop A,Tablet,2025-01-02,2,100.00',
    'Shop A,Tablet,,2,100.00',
    'Shop A,Tablet,2025-01-02,,100.00',
    'Shop A,Tablet,2025-01-02,2,',
    'Shop A,Tablet,2025-01-02,2,-100.00'
  ].join('\n')), '.csv');
  const options = buildMappingOptions(sheets);
  const result = extractTabularRows(sheets, options, '');

  assert.equal(result.parsedRowCount, 5);
  assert.equal(result.validRowCount, 1);
  assert.ok(result.rows[1].errors.includes('Voucher date is missing or invalid.'));
  assert.ok(result.rows[2].errors.includes('Quantity is missing or invalid.'));
  assert.ok(result.rows[3].errors.includes('Amount is missing or invalid.'));
  assert.ok(result.rows[4].errors.includes('Quantity and amount have different signs.'));
});

test('reads report dates from spreadsheet headings without assigning them to rows', () => {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['Company: NEW AMAR PHARMACEUTICALS PRIVATE LIMITED'],
    ['From 01-Nov-2026 To 30-Nov-2026'],
    ['Customer', 'Item Name', 'Qty.', 'Value'],
    ['MEDICAL SHOP', 'PRODUCT A', 2, 100]
  ]), 'Sheet1');

  const [sheet] = parseTabularFile(
    XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }),
    '.xlsx'
  );

  assert.equal(sheet.reportPeriodStart, '2026-11-01');
  assert.equal(sheet.reportPeriodEnd, '2026-11-30');
  assert.equal(sheet.rows[3][0], 'MEDICAL SHOP');
});

test('flags low-confidence typo matches for verification and supports manual confirmation', () => {
  const rows = Array.from({ length: 42 }, (_, index) => [`Report note ${index + 1}`]);
  rows.push(['Net Val', 'Medicne Description', 'Invoce Date', 'Cstmer Name', 'Qantity']);
  rows.push(['100.50', 'PRODUCT A', '2026-11-07', 'MEDICAL SHOP A', 2]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Monthly Export 2026');
  const sheets = parseTabularFile(
    XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }),
    '.xlsx'
  );
  const options = buildMappingOptions(sheets);

  assert.equal(options.selectedSheet, 'Monthly Export 2026');
  assert.equal(options.selectedHeaderRowIndex, 42);
  assert.equal(options.mapping.amount, 0);
  assert.equal(options.mapping.productName, 1);
  assert.equal(options.mapping.voucherDate, 2);
  assert.equal(options.mapping.customerName, null);
  assert.equal(options.mapping.quantity, null);
  assert.equal(options.mappingSuggestions.customerName.index, 3);
  assert.ok(options.mappingSuggestions.customerName.score < 0.9);
  assert.equal(options.mappingSuggestions.quantity.index, 4);
  assert.ok(options.mappingSuggestions.quantity.score < 0.9);

  const verifiedOptions = {
    ...options,
    mapping: { ...options.mapping, customerName: 3, quantity: 4 }
  };
  const extraction = extractTabularRows(sheets, verifiedOptions, '');
  assert.equal(extraction.validRowCount, 1);
  assert.equal(extraction.rows[0].amount, 100.5);
  assert.equal(extraction.rows[0].customerName, 'MEDICAL SHOP A');
});

test('recognizes the pharmaceutical field aliases and parses numeric text and date variants', () => {
  const sheets = parseTabularFile(Buffer.from([
    'Party Name,Party Address,Territory,Medicine,Pack Size,Invoice Date,InvNum,Type,Batch No,Exp Date,Qty,Free Qty,TaxPer,Disc %,MRP,Unit Rate,Net Amount,CompCode',
    'SHOP A,"12 Main Road",Pune,DRUG A,10TAB,46327,INV-1,SALE,B-1,"Nov 30, 2028",2,1,5%,"2,5%","120,00","80,50","161,00",ENE'
  ].join('\n')), '.csv');
  const options = buildMappingOptions(sheets);
  const extraction = extractTabularRows(sheets, options, '');

  assert.equal(extraction.validRowCount, 1);
  assert.equal(extraction.rows[0].customerName, 'SHOP A');
  assert.equal(extraction.rows[0].address, '12 Main Road');
  assert.equal(extraction.rows[0].area, 'Pune');
  assert.equal(extraction.rows[0].productName, 'DRUG A');
  assert.equal(extraction.rows[0].voucherDate, '2026-11-01');
  assert.equal(extraction.rows[0].voucherNumber, 'INV-1');
  assert.equal(extraction.rows[0].expiryDate, '2028-11-30');
  assert.equal(extraction.rows[0].quantity, 2);
  assert.equal(extraction.rows[0].schemeQuantity, 1);
  assert.equal(extraction.rows[0].taxPercent, 5);
  assert.equal(extraction.rows[0].discount, 2.5);
  assert.equal(extraction.rows[0].discountType, 'percent');
  assert.equal(extraction.rows[0].discountPercent, 2.5);
  assert.equal(extraction.rows[0].mrp, 120);
  assert.equal(extraction.rows[0].rate, 80.5);
  assert.equal(extraction.rows[0].amount, 161);
  assert.equal(extraction.rows[0].companyCode, 'ENE');
});

test('parses TSV, JSON, ODS, and DOCX import structures', async () => {
  const tsv = parseTabularFile(Buffer.from([
    'Customer\tProduct\tDate\tQty\tAmount',
    'SHOP A\tDRUG A\t2026-11-07\t2\t100.00'
  ].join('\n')), '.tsv');
  assert.equal(tsv[0].rows[1][0], 'SHOP A');

  const json = parseTabularFile(Buffer.from(JSON.stringify({
    transactions: [{ Customer: 'SHOP B', Product: 'DRUG B', Date: '2026-11-08', Qty: 3, Amount: 150 }]
  })), '.json');
  assert.equal(json[0].rows[1][0], 'SHOP B');
  assert.equal(json[0].rows[1][4], 150);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['Customer', 'Product', 'Date', 'Qty', 'Amount'],
    ['SHOP C', 'DRUG C', '2026-11-09', 4, 200]
  ]), 'Transactions');
  const ods = parseTabularFile(XLSX.write(workbook, { bookType: 'ods', type: 'buffer' }), '.ods');
  assert.equal(ods[0].rows[1][0], 'SHOP C');
  assert.equal(ods[0].rows[1][4], 200);

  const docx = createStoredZip({
    '[Content_Types].xml': '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/document.xml': '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Customer</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Product</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>SHOP D</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>DRUG D</w:t></w:r></w:p></w:tc></w:tr></w:tbl><w:sectPr/></w:body></w:document>'
  });
  const docxSheets = await parseWordFile(docx, '.docx');
  assert.equal(docxSheets[0].rows[0][0], 'Customer');
  assert.equal(docxSheets[0].rows[1][0], 'SHOP D');
});

test('supports Excel formats, worksheets, merged headers, visibility, and original row numbers', () => {
  for (const [bookType, extension] of [
    ['xls', '.xls'],
    ['xlsx', '.xlsx'],
    ['xlsm', '.xlsm']
  ]) {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['Notes']]), 'Cover');
    const worksheet = XLSX.utils.aoa_to_sheet([
      [],
      ['Report title'],
      [],
      [null, 'Party Name', null, 'Product', 'Date', 'Qty', 'Amount'],
      [null, 'SHOP A', null, 'DRUG A', '01-Nov-2026', '2', '100.00'],
      [],
      [null, 'SHOP B', null, 'DRUG B', 'Nov 2, 2026', '3', '200.00']
    ]);
    worksheet['!merges'] = [{ s: { r: 3, c: 1 }, e: { r: 3, c: 2 } }];
    worksheet['!rows'] = [null, null, null, null, null, null, { hidden: true }];
    worksheet['!cols'] = [null, null, { hidden: true }];
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Sales Export');

    const sheets = parseTabularFile(
      XLSX.write(workbook, { bookType, type: 'buffer', cellStyles: true }),
      extension
    );
    const options = buildMappingOptions(sheets);
    const extraction = extractTabularRows(sheets, options, '');
    const selectedSheet = options.sheets.find((sheet) => sheet.name === 'Sales Export');

    assert.equal(sheets.length, 2);
    assert.equal(options.selectedSheet, 'Sales Export');
    assert.equal(selectedSheet.metadata.hiddenRowCount, bookType === 'xls' ? 0 : 1);
    assert.equal(selectedSheet.metadata.hiddenColumnCount, 1);
    assert.equal(selectedSheet.metadata.mergedRangeCount, 1);
    assert.deepEqual(extraction.rows.map((row) => row.sourceRowNumber), [5, 7]);
    assert.equal(extraction.validRowCount, 2);
    assert.equal(extraction.rows[1].customerName, 'SHOP B');
  }
});

test('converts numeric Excel dates with the 1904 date system without timezone shifts', () => {
  const workbook = XLSX.utils.book_new();
  workbook.Workbook = { WBProps: { date1904: true } };
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['Party Name', 'Product', 'Date', 'Qty', 'Amount'],
    ['SHOP A', 'DRUG A', 0, 1, 100]
  ]), 'Transactions');
  const sheets = parseTabularFile(
    XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }),
    '.xlsx'
  );
  const extraction = extractTabularRows(sheets, buildMappingOptions(sheets), '');

  assert.equal(extraction.rows[0].voucherDate, '1904-01-01');
  assert.equal(extraction.validRowCount, 1);
});

test('combines merged multi-row headers before extracting records', () => {
  const workbook = XLSX.utils.book_new();
  const worksheet = XLSX.utils.aoa_to_sheet([
    ['Sales', null, 'Sales', null, null],
    ['Party Name', 'Product', 'Date', 'Qty', 'Amount'],
    ['SHOP A', 'DRUG A', '2026-11-01', 2, 100]
  ]);
  worksheet['!merges'] = [{ s: { r: 0, c: 2 }, e: { r: 0, c: 4 } }];
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Grouped report');
  const sheets = parseTabularFile(
    XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' }),
    '.xlsx'
  );
  const options = buildMappingOptions(sheets);
  const extraction = extractTabularRows(sheets, options, '');

  assert.equal(options.selectedHeaderRowIndex, 0);
  assert.equal(options.sheets[0].candidates[0].headerRowEndIndex, 1);
  assert.equal(extraction.rows[0].sourceRowNumber, 3);
  assert.equal(extraction.validRowCount, 1);
});

test('processes spreadsheet datasets larger than the previous 50,000-row cap', () => {
  const rows = ['Party Name,Product,Date,Qty,Amount'];
  for (let index = 0; index < 50001; index += 1) {
    rows.push(`SHOP ${index},DRUG A,2026-11-01,1,100.00`);
  }
  const sheets = parseTabularFile(Buffer.from(rows.join('\n')), '.csv');
  const options = buildMappingOptions(sheets);
  const dataset = buildDatasetFromSheet(sheets, options);

  assert.equal(dataset.rowCount, 50001);
  assert.equal(dataset.rows[dataset.rows.length - 1].sourceRowNumber, 50002);
});

test('Text report discounts can be followed by a form-feed page header', () => {
  const lines = [
    'Company-Party wise Sale for ENE from 01/01/2025 to 31/01/2025',
    'Vou.No. type  Date     Product                Pack   Batch No.     Qty.  Schm.    Rate     Amount Disc%',
    '--------------------------------------------------------------------------------',
    'MEDICAL STORE',
    '250110 CSB  03/01/2025 TOPENZO PLUS TAB       10TAB  PZ15AJ02         1    0    193.57     193.57',
    `${' '.repeat(92)}0.00\f SENIOR AGENCY`,
    'Grand Total 193.57'
  ];

  const [sheet] = parseTextReportFile(Buffer.from(lines.join('\n')));

  assert.equal(sheet.rows.length, 2);
  assert.equal(sheet.rows[1][0], 'MEDICAL STORE');
  assert.equal(sheet.rows[1][1], 'TOPENZO PLUS TAB');
  assert.equal(sheet.rows[1][12], 0);
  assert.equal(sheet.printedReportTotal, 193.57);
});

test('party-wise customer context survives repeated report page headers', () => {
  const header = 'Vou.No. type  Date     Product                Pack   Batch No.     Qty.  Schm.    Rate     Amount Disc%';
  const lines = [
    'Company-Party wise Sale for ENE from 01/04/2026 to 30/04/2026 Page 1 of 2',
    header,
    '--------------------------------------------------------------------------------',
    'DRUG PHARMA. VIMANNAGAR',
    '    18 CRB  01/04/2026 COLLESTA-PRO CAP(ENERG 10CAP  CF-250569       12    0    618.67    7424.04',
    '                                                                                            0.00',
    'SENIOR AGENCY',
    'GAGANGIRI ENCLAVE 727 C SADASHIV PETH',
    'PUNE 411030 01/05/2026',
    'Company-Party wise Sale for ENE from 01/04/2026 to 30/04/2026 Page 2 of 2',
    '--------------------------------------------------------------------------------',
    header,
    '--------------------------------------------------------------------------------',
    '   580 CRB  01/04/2026 PALMIO (ENERGIZE)      10TAB  T-260001         2    0    330.36     660.72',
    '                                                                                            0.00',
    'Total 8084.76',
    'Grand Total 8084.76'
  ];

  const [sheet] = parseTextReportFile(Buffer.from(lines.join('\n')));

  assert.equal(sheet.rows.length, 3);
  assert.equal(sheet.rows[1][0], 'DRUG PHARMA. VIMANNAGAR');
  assert.equal(sheet.rows[2][0], 'DRUG PHARMA. VIMANNAGAR');
  assert.equal(sheet.printedReportTotal, 8084.76);
});

test('RTF content in a DOC file is read as positioned table cells', async () => {
  const rtf = String.raw`{\rtf1\ansi
{\pard\posx120\posy100\overlay NAME OF PRODUCTS\par}
{\pard\posx400\posy100\overlay PACK\par}
{\pard\posx600\posy100\overlay QTY\par}
{\pard\posx800\posy100\overlay FREE\par}
{\pard\posx1000\posy100\overlay AMOUNT\par}
{\pard\posx120\posy200\overlay COLLESTA-PRO\par}
{\pard\posx400\posy200\overlay 10S\par}
{\pard\posx600\posy200\overlay 2.00\par}
{\pard\posx1000\posy200\overlay 100.00\par}}`;

  const [sheet] = await parseWordFile(Buffer.from(rtf), '.doc');

  assert.deepEqual(sheet.rows[0], ['NAME OF PRODUCTS', 'PACK', 'QTY', 'FREE', 'AMOUNT']);
  assert.deepEqual(sheet.rows[1], ['COLLESTA-PRO', '10S', '2.00', null, '100.00']);
});
