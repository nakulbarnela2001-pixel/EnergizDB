const XLSX = require('@e965/xlsx');
const { parse: parseCsv } = require('csv-parse/sync');
const mammoth = require('mammoth');
const parse5 = require('parse5');
const WordExtractor = require('word-extractor');
const windows1252Decoder = new TextDecoder('windows-1252');

const FIELD_ALIASES = {
  customerName: [
    'customer', 'customer name', 'customer/medical name', 'medical', 'medical name',
    'medical shop', 'medical shop name', 'medical store name', 'shop', 'shop name',
    'party', 'party name', 'party ledger', 'account name', 'client name', 'buyer name',
    'customer ledger', 'ledger name', 'retailer', 'retailer name', 'pharmacy name', 'chemist'
  ],
  address: ['address', 'party address', 'customer address', 'location'],
  area: ['area', 'territory', 'sales area'],
  productName: [
    'product', 'product name', 'product description', 'product details', 'item',
    'item name', 'item description', 'item details', 'medicine', 'medicine name',
    'medicine description', 'medication', 'drug', 'drug name', 'drug description',
    'stock item', 'stock item name', 'particular', 'particulars', 'description',
    'article name'
  ],
  company: ['company', 'company name', 'co', 'co name', 'manufacturer', 'division'],
  companyCode: ['company code', 'comp code', 'division code'],
  voucherDate: [
    'date', 'voucher date', 'vch date', 'bill date', 'bill dt', 'invoice date',
    'transaction date', 'document date'
  ],
  voucherNumber: [
    'voucher no', 'voucher number', 'vch no', 'bill no', 'bill number', 'invoice no',
    'invoice number', 'inv num', 'invnum', 'document no', 'reference no', 'ref no'
  ],
  voucherType: ['type', 'voucher type', 'vch type', 'transaction type', 'document type'],
  pack: ['pack', 'pack size', 'packing'],
  batchNumber: ['batch no', 'batch number', 'batch'],
  expiryDate: ['expiry', 'expiry date', 'exp date', 'expiration date'],
  quantity: [
    'qty', 'quantity', 'sales qty', 'sale qty', 'sales quantity', 'sale quantity',
    'sold qty', 'bill qty', 'billed quantity', 'trade qty', 'qty nos', 'quantity nos'
  ],
  schemeQuantity: [
    'free', 'scheme qty', 'scheme quantity', 'scm qty', 'free qty', 'free quantity',
    'bonus qty', 'bonus quantity', 'fqty'
  ],
  schemeDiscount: ['scheme discount', 'scheme disc', 'scm disc', 'scheme discount amount'],
  taxPercent: ['tax', 'taxper', 'tax percent', 'tax percentage', 'tax %', 'gst', 'gst percent', 'gst %'],
  discount: [
    'discount', 'discount amount', 'discount amt', 'discount percent', 'discount percentage',
    'disc', 'disc amount', 'disc amt', 'disc percent', 'disc %'
  ],
  mrp: ['mrp', 'maximum retail price'],
  rate: ['rate', 'unit rate', 'price per unit'],
  amount: [
    'amount', 'amount rs', 'amount inr', 'net amount', 'net amount rs', 'sale amount',
    'sales amount', 'sales value', 'sale value', 'net sales', 'total amount',
    'net value', 'net val', 'value'
  ]
};

const FIELD_NAMES = Object.keys(FIELD_ALIASES);
const MAX_SHEET_ROWS = 1048576;
const AUTO_MAP_CONFIDENCE = 0.9;
const PARTY_WISE_HEADERS = [
  'Medical shop', 'Product', 'Company', 'Voucher date', 'Voucher number',
  'Voucher type', 'Pack', 'Batch number', 'Quantity', 'Scheme quantity',
  'Rate', 'Amount', 'Discount percent'
];

function buildPartyWiseReportSheet(rows, metadata = {}) {
  return [{
    name: 'Report',
    rows: [PARTY_WISE_HEADERS, ...rows],
    ...metadata
  }];
}

function decodeText(buffer) {
  if (buffer[0] === 0xff && buffer[1] === 0xfe) return buffer.subarray(2).toString('utf16le');
  if (buffer[0] === 0xfe && buffer[1] === 0xff) {
    const bytes = Buffer.from(buffer.subarray(2));
    for (let index = 0; index + 1 < bytes.length; index += 2) {
      const current = bytes[index];
      bytes[index] = bytes[index + 1];
      bytes[index + 1] = current;
    }
    return bytes.toString('utf16le');
  }
  return buffer.toString('utf8');
}

function detectDelimiter(text) {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || '';
  const counts = { ',': 0, ';': 0, '\t': 0, '|': 0 };
  let quoted = false;
  for (let index = 0; index < firstLine.length; index += 1) {
    const character = firstLine[index];
    if (character === '"' && firstLine[index + 1] === '"' && quoted) {
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (!quoted && Object.hasOwn(counts, character)) {
      counts[character] += 1;
    }
  }
  return Object.entries(counts).sort((left, right) => right[1] - left[1])[0][0];
}

function parseTabularFile(buffer, extension) {
  let sheets;
  if (extension === '.json') {
    sheets = parseJsonFile(buffer);
  } else if (extension === '.csv' || extension === '.tsv') {
    const text = decodeText(buffer);
    const delimiter = extension === '.tsv' ? '\t' : detectDelimiter(text);
    sheets = [{
      name: 'Data',
      rows: parseCsv(text, {
        bom: true,
        delimiter,
        relax_column_count: true,
        skip_empty_lines: false,
        trim: true
      })
    }];
  } else {
    const workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: false,
      cellStyles: true,
      dense: false
    });
    sheets = workbook.SheetNames.map((name) => {
      const worksheet = workbook.Sheets[name];
      const range = worksheet['!ref']
        ? XLSX.utils.decode_range(worksheet['!ref'])
        : null;
      const mergedRanges = (worksheet['!merges'] || []).map((merge) =>
        XLSX.utils.encode_range(merge)
      );
      if (range) {
        for (const merge of worksheet['!merges'] || []) {
          range.e.r = Math.max(range.e.r, merge.e.r);
          range.e.c = Math.max(range.e.c, merge.e.c);
        }
        range.s = { r: 0, c: 0 };
      }
      const rows = range
        ? XLSX.utils.sheet_to_json(worksheet, {
            header: 1,
            raw: true,
            defval: null,
            blankrows: true,
            skipHidden: false,
            range
          })
        : [];
      const hiddenRows = (worksheet['!rows'] || [])
        .flatMap((row, index) => row?.hidden ? [index] : []);
      const hiddenColumns = (worksheet['!cols'] || [])
        .flatMap((column, index) => column?.hidden ? [index] : []);
      return {
        name,
        rows,
        mergedRanges,
        date1904: Boolean(workbook.Workbook?.WBProps?.date1904),
        metadata: {
          hiddenRowCount: hiddenRows.length,
          hiddenRowIndexes: hiddenRows.slice(0, 100),
          hiddenColumnCount: hiddenColumns.length,
          hiddenColumnIndexes: hiddenColumns.slice(0, 100),
          mergedRangeCount: mergedRanges.length,
          mergedRanges: mergedRanges.slice(0, 100)
        }
      };
    });
  }

  if (!sheets.length) throw new Error('No worksheets or rows were found in this file.');
  if (sheets.some((sheet) => sheet.rows.length > MAX_SHEET_ROWS)) {
    throw new Error(`A worksheet exceeds the ${MAX_SHEET_ROWS.toLocaleString()}-row processing limit.`);
  }
  for (const sheet of sheets) {
    const reportPeriod = extractTabularReportPeriod(sheet.rows);
    if (reportPeriod) Object.assign(sheet, reportPeriod);
    addStatementDateColumn(sheet);
  }
  return sheets;
}

// Statements without a date column: use the printed "From ... To ..." period, but only
// when it lies within one month. Otherwise rows stay flagged rather than guessed.
function addStatementDateColumn(sheet) {
  const { reportPeriodStart: start, reportPeriodEnd: end } = sheet;
  if (!end || start.slice(0, 7) !== end.slice(0, 7)) return;
  for (let headerIndex = 0; headerIndex < sheet.rows.length; headerIndex += 1) {
    const header = sheet.rows[headerIndex];
    if (!Array.isArray(header) || !looksLikeHeaderRow(header)) continue;
    const { mapping } = suggestMapping(Array.from(header, headerName), true);
    if (mapping.quantity === null || mapping.amount === null) continue;
    if (mapping.voucherDate !== null) return;
    const column = sheet.rows.reduce((width, row) => Math.max(width, row?.length || 0), 0);
    const setCell = (row, value) => {
      while (row.length < column) row.push(null);
      row[column] = value;
    };
    setCell(header, 'Date');
    for (const row of sheet.rows.slice(headerIndex + 1)) {
      if (row && parseSpreadsheetNumber(row[mapping.quantity]) !== null) setCell(row, end);
    }
    return;
  }
}

function extractTabularReportPeriod(rows) {
  const datePattern = String.raw`\d{1,2}[-/\s](?:[a-z]{3,9}|\d{1,2})[-/\s]\d{2,4}`;
  const periodPattern = new RegExp(`\\bFrom\\s+(${datePattern})\\s+To\\s+(${datePattern})\\b`, 'i');
  for (const row of rows) {
    const cells = Array.isArray(row) ? row : Object.values(row || {});
    const text = cells.map(cellText).filter(Boolean).join(' ');
    const match = text.match(periodPattern);
    if (!match) continue;
    const reportPeriodStart = parseSpreadsheetDate(match[1]);
    const reportPeriodEnd = parseSpreadsheetDate(match[2]);
    if (reportPeriodStart && reportPeriodEnd && reportPeriodStart <= reportPeriodEnd) {
      return { reportPeriodStart, reportPeriodEnd };
    }
  }
  return null;
}

function flattenJsonObject(value, prefix = '', result = {}) {
  for (const [key, nestedValue] of Object.entries(value)) {
    const name = prefix ? `${prefix}.${key}` : key;
    if (
      nestedValue &&
      typeof nestedValue === 'object' &&
      !Array.isArray(nestedValue) &&
      !(nestedValue instanceof Date)
    ) {
      flattenJsonObject(nestedValue, name, result);
    } else {
      result[name] = Array.isArray(nestedValue)
        ? JSON.stringify(nestedValue)
        : nestedValue;
    }
  }
  return result;
}

function parseJsonFile(buffer) {
  let document;
  try {
    document = JSON.parse(decodeText(buffer).replace(/^\uFEFF/, ''));
  } catch (error) {
    throw new Error(`Invalid JSON: ${error.message}`);
  }

  let records = document;
  if (
    document &&
    !Array.isArray(document) &&
    typeof document === 'object'
  ) {
    const nestedRows = Object.values(document).find((value) =>
      Array.isArray(value) && value.length &&
      (Array.isArray(value[0]) || (value[0] && typeof value[0] === 'object'))
    );
    if (nestedRows) records = nestedRows;
  }

  if (!Array.isArray(records)) records = [records];
  if (!records.length) throw new Error('The JSON file contains no records.');
  if (records.every((record) => Array.isArray(record))) {
    return [{ name: 'Data', rows: records }];
  }
  if (!records.every((record) => record && typeof record === 'object')) {
    records = records.map((value) => ({ Value: value }));
  }

  const flattened = records.map((record) => flattenJsonObject(record));
  const headers = [...new Set(flattened.flatMap((record) => Object.keys(record)))];
  if (!headers.length) throw new Error('The JSON file contains no tabular fields.');
  return [{
    name: 'Data',
    rows: [
      headers,
      ...flattened.map((record) => headers.map((header) => record[header] ?? null))
    ]
  }];
}

function parsePartyWiseReportLines(lines) {
  const reportLineIndex = lines.findIndex((line) => /Company-Party wise Sale for/i.test(line));
  const headerLine = lines.find((line) =>
    line.includes('Vou.No.') && line.includes('Batch No.') && line.includes('Disc%')
  );
  if (reportLineIndex < 0 || !headerLine) {
    throw new Error('No tables or supported party-wise sales report layout were found in this file.');
  }

  const reportInfo = lines[reportLineIndex].match(
    /Company-Party wise Sale for\s+(.+?)\s+from\s+(\d{2}\/\d{2}\/\d{4})\s+to\s+(\d{2}\/\d{2}\/\d{4})/i
  );
  if (!reportInfo) throw new Error('Could not read the company and date range from the report header.');

  const productStart = headerLine.indexOf('Product');
  const packStart = headerLine.indexOf('Pack');
  const batchStart = headerLine.indexOf('Batch No.');
  const numericStart = headerLine.indexOf('Qty.');
  if ([productStart, packStart, batchStart, numericStart].some((index) => index < 0)) {
    throw new Error('The report column headings are incomplete.');
  }

  const rows = [];
  let currentCustomer = '';
  let detailRowCount = 0;
  const repeatedPageHeaderLines = new Set();
  for (let lineIndex = reportLineIndex + 1; lineIndex < lines.length; lineIndex += 1) {
    if (!/Company-Party wise Sale for/i.test(lines[lineIndex])) continue;
    for (let headerLineIndex = Math.max(reportLineIndex + 1, lineIndex - 3);
      headerLineIndex < lineIndex;
      headerLineIndex += 1) {
      repeatedPageHeaderLines.add(headerLineIndex);
    }
  }

  for (let lineIndex = reportLineIndex + 1; lineIndex < lines.length; lineIndex += 1) {
    if (repeatedPageHeaderLines.has(lineIndex)) continue;
    const line = lines[lineIndex];
    const trimmed = line.trim();
    if (!trimmed) continue;

    const detail = line.match(/^\s*(\d+)\s+([A-Z0-9/-]+)\s+(\d{2}\/\d{2}\/\d{4})/i);
    if (detail) {
      const numbers = line.slice(numericStart).match(/-?\d[\d,]*(?:\.\d+)?/g) || [];
      const productName = line.slice(productStart, packStart).trim();
      const pack = line.slice(packStart, batchStart).trim();
      const batchNumber = line.slice(batchStart, numericStart).trim();
      if (numbers.length === 4) {
        const discountLine = (lines[lineIndex + 1] || '')
          .match(/^\s*(-?\d[\d,]*(?:\.\d+)?)(?:\s*\f.*)?\s*$/);
        if (!discountLine) {
          throw new Error(`Could not read the discount percent on transaction row ${detailRowCount + 1}.`);
        }
        numbers.push(discountLine[1]);
        lineIndex += 1;
      }
      if (numbers.length !== 5 || !productName || !pack || !batchNumber || !currentCustomer) {
        throw new Error(`Could not parse transaction row ${detailRowCount + 1} in the report.`);
      }

      const values = numbers.map(parseSpreadsheetNumber);
      if (values.some((value) => value === null)) {
        throw new Error(`Could not parse numeric values on transaction row ${detailRowCount + 1} in the report.`);
      }
      rows.push([
        currentCustomer,
        productName,
        reportInfo[1].trim(),
        parseSpreadsheetDate(detail[3]),
        detail[1],
        detail[2],
        pack,
        batchNumber,
        ...values
      ]);
      detailRowCount += 1;
      continue;
    }

    if (/Company-Party wise Sale|Vou\.No\.|^\s*-{3,}|^\s*(?:Grand\s+)?Total\b/i.test(trimmed) ||
        /\b\d{2}\/\d{2}\/\d{4}\b/.test(trimmed)) continue;
    currentCustomer = trimmed.replace(/\s+/g, ' ');
  }

  if (!detailRowCount) throw new Error('No transaction rows were found in the report.');
  const grandTotalLine = lines.find((line) => /^\s*Grand Total\b/i.test(line));
  const totalMatch = grandTotalLine?.match(/Grand Total\s+([\d,.]+)/i);

  return buildPartyWiseReportSheet(rows, {
    reportPeriodStart: parseSpreadsheetDate(reportInfo[2]),
    reportPeriodEnd: parseSpreadsheetDate(reportInfo[3]),
    printedReportTotal: totalMatch ? parseSpreadsheetNumber(totalMatch[1]) : null
  });
}

function decodeRtfText(value) {
  return value
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex) =>
      windows1252Decoder.decode(Uint8Array.of(parseInt(hex, 16))))
    .replace(/\\u(-?\d+)\??/g, (_, code) =>
      String.fromCharCode((Number(code) + 65536) % 65536))
    .replace(/\\(?:tab|cell)\b ?/gi, '\t')
    .replace(/\\(?:row|line|par)\b ?/gi, '\n')
    .replace(/\\([\\{}])/g, '$1')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '')
    .trim();
}

function extractRtfParagraphs(buffer) {
  const source = buffer.toString('latin1');
  const paragraphs = [];
  for (const match of source.matchAll(/\\pard\b([\s\S]*?)\\par/g)) {
    const body = match[1];
    const overlayIndex = body.lastIndexOf('\\overlay');
    const text = decodeRtfText(
      overlayIndex < 0 ? body : body.slice(overlayIndex + '\\overlay'.length)
    );
    if (!text) continue;

    const x = body.match(/\\posx(-?\d+)/);
    const y = body.match(/\\posy(-?\d+)/);
    paragraphs.push({
      x: x ? Number(x[1]) : null,
      y: y ? Number(y[1]) : null,
      text
    });
  }
  return paragraphs;
}

function parsePositionedRtf(paragraphs) {
  const positioned = paragraphs.filter((paragraph) =>
    paragraph.x !== null && paragraph.y !== null
  );
  if (!positioned.length) return null;

  const rowGroups = [];
  for (const paragraph of positioned) {
    let row = rowGroups[rowGroups.length - 1];
    if (!row || Math.abs(row.y - paragraph.y) > 24) {
      row = { y: paragraph.y, cells: [] };
      rowGroups.push(row);
    }
    row.cells.push(paragraph);
  }

  const headerRowIndex = rowGroups.findIndex(({ cells }) => {
    const text = cells.map((cell) => cell.text).join(' ').toLocaleLowerCase('en');
    return /products?/.test(text) && /\bpack\b/.test(text) &&
      /\bqty\b/.test(text) && /\bamount\b/.test(text);
  });
  const headerCells = headerRowIndex < 0 ? [] : rowGroups[headerRowIndex].cells;
  const columns = [...new Set(positioned.map((paragraph) => paragraph.x))]
    .sort((left, right) => left - right);
  const labelsByPosition = new Map(headerCells.map((cell) => [cell.x, cell.text]));
  const headers = columns.map((position) =>
    labelsByPosition.get(position) || `Text at position ${position}`
  );
  const rows = rowGroups
    .filter((_, index) => index !== headerRowIndex)
    .map(({ cells }) => {
      const values = new Map();
      for (const cell of cells) {
        const current = values.get(cell.x);
        values.set(cell.x, current ? `${current} ${cell.text}` : cell.text);
      }
      return columns.map((position) => values.get(position) ?? null);
    });

  return [{ name: 'RTF', rows: [headers, ...rows] }];
}

function parseParagraphsAsSheet(paragraphs) {
  const rows = paragraphs
    .map((paragraph) => String(paragraph ?? '').trim())
    .filter(Boolean)
    .map((paragraph) => [paragraph]);
  if (!rows.length) throw new Error('No readable text was found in this Word file.');
  return [{ name: 'Paragraphs', rows: [['Paragraph'], ...rows] }];
}

function parseRtfFile(buffer) {
  const paragraphs = extractRtfParagraphs(buffer);
  const positionedSheet = parsePositionedRtf(paragraphs);
  if (positionedSheet) return positionedSheet;

  const text = paragraphs.map((paragraph) => paragraph.text).join('\n');
  const lines = text.split(/\r?\n/);
  return lines.some((line) => /Company-Party wise Sale/i.test(line))
    ? parsePartyWiseReportLines(lines)
    : parseParagraphsAsSheet(lines);
}

async function parseWordFile(buffer, extension = '.docx') {
  if (extension === '.doc') {
    if (/^\s*\{\\rtf/i.test(buffer.toString('latin1', 0, 16))) {
      return parseRtfFile(buffer);
    }
    const document = await new WordExtractor().extract(buffer);
    const text = document.getBody();
    const lines = text.split(/\r?\n/);
    return lines.some((line) => /Company-Party wise Sale/i.test(line))
      ? parsePartyWiseReportLines(lines)
      : parseDelimitedText(text);
  }

  const { value: html } = await mammoth.convertToHtml({ buffer });
  const document = parse5.parse(html);
  const findElements = (root, tagName) => {
    const matches = [];
    const pending = [root];
    while (pending.length) {
      const current = pending.pop();
      if (current.tagName === tagName) matches.push(current);
      for (let index = (current.childNodes || []).length - 1; index >= 0; index -= 1) {
        pending.push(current.childNodes[index]);
      }
    }
    return matches;
  };
  const textContent = (root) => {
    const text = [];
    const pending = [root];
    while (pending.length) {
      const current = pending.pop();
      if (current.nodeName === '#text') {
        text.push(current.value);
        continue;
      }
      for (let index = (current.childNodes || []).length - 1; index >= 0; index -= 1) {
        pending.push(current.childNodes[index]);
      }
    }
    return text.join('');
  };
  const sheets = [];

  for (const [tableIndex, table] of findElements(document, 'table').entries()) {
    const rows = [];
    for (const row of findElements(table, 'tr')) {
      let parent = row.parentNode;
      while (parent && parent.tagName !== 'table') parent = parent.parentNode;
      if (parent !== table) continue;
      const cells = (row.childNodes || [])
        .filter((cell) => cell.tagName === 'th' || cell.tagName === 'td')
        .map((cell) => textContent(cell).replace(/\s+/g, ' ').trim());
      if (cells.some((cell) => cell)) rows.push(cells);
    }
    if (rows.length) sheets.push({ name: `Table ${tableIndex + 1}`, rows });
  }

  if (sheets.length) return sheets;
  const paragraphs = findElements(document, 'p').map(textContent);
  if (paragraphs.some((line) => /Company-Party wise Sale/i.test(line))) {
    return parsePartyWiseReportLines(paragraphs);
  }
  return parseParagraphsAsSheet(paragraphs);
}

function parseTextReportFile(buffer) {
  const text = decodeText(buffer);
  const lines = text.split(/\r?\n/);
  return lines.some((line) => /Company-Party wise Sale/i.test(line))
    ? parsePartyWiseReportLines(lines)
    : parseDelimitedText(text);
}

function parseDelimitedText(text) {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim()) || '';
  if (/[,;\t|]/.test(firstLine)) {
    const delimiter = detectDelimiter(text);
    return [{
      name: 'Data',
      rows: parseCsv(text, {
        bom: true,
        delimiter,
        relax_column_count: true,
        skip_empty_lines: true,
        trim: true
      })
    }];
  }

  const rows = text.split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => line.trim().split(/\s{2,}/).map((cell) => cell.trim()));
  if (rows.length >= 2 && rows.some((row) => row.length >= 2)) {
    return [{ name: 'Data', rows }];
  }
  throw new Error('No tables or supported party-wise sales report layout were found in this file.');
}

function normalizeHeader(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en')
    .replace(/[^a-z0-9]/g, '');
}

const NORMALIZED_FIELD_ALIASES = Object.fromEntries(
  FIELD_NAMES.map((field) => [field, FIELD_ALIASES[field].map(normalizeHeader)])
);
const EXACT_ALIAS_FIELDS = new Map();
for (const field of FIELD_NAMES) {
  for (const alias of NORMALIZED_FIELD_ALIASES[field]) {
    const fields = EXACT_ALIAS_FIELDS.get(alias) || [];
    if (!fields.includes(field)) fields.push(field);
    EXACT_ALIAS_FIELDS.set(alias, fields);
  }
}

function editDistance(left, right) {
  let previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = [leftIndex];
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      current[rightIndex] = Math.min(
        current[rightIndex - 1] + 1,
        previous[rightIndex] + 1,
        previous[rightIndex - 1] + (left[leftIndex - 1] === right[rightIndex - 1] ? 0 : 1)
      );
    }
    previous = current;
  }
  return previous[right.length];
}

function headerAliasScore(normalizedHeader, normalizedAlias) {
  if (!normalizedHeader || !normalizedAlias) return 0;
  if (normalizedHeader === normalizedAlias) return 1;
  if (normalizedHeader.length > 64 || normalizedAlias.length > 64) return 0;
  if (
    normalizedAlias.length >= 3 &&
    normalizedHeader.endsWith(normalizedAlias) &&
    normalizedHeader.length - normalizedAlias.length <= 16
  ) return 0.92;

  const maxLength = Math.max(normalizedHeader.length, normalizedAlias.length);
  if (maxLength < 5 || Math.abs(normalizedHeader.length - normalizedAlias.length) > Math.floor(maxLength * 0.25)) {
    return 0;
  }
  const score = 1 - editDistance(normalizedHeader, normalizedAlias) / maxLength;
  return score >= 0.72 ? score : 0;
}

function looksLikeHeaderRow(row) {
  const cells = row.filter((value) => value != null && cellText(value) !== '');
  if (cells.length < 2) return false;
  const textCount = cells.filter((value) => /[a-z]/i.test(cellText(value))).length;
  const measureCount = cells.filter((value) =>
    parseSpreadsheetNumber(value) !== null || parseSpreadsheetDate(value) !== null
  ).length;
  return textCount >= 2 && measureCount <= Math.max(1, Math.floor(cells.length * 0.15));
}

function headerName(value, index) {
  const text = String(value ?? '').trim();
  return text || `Column ${index + 1}`;
}

function suggestMapping(headers, allowFuzzy) {
  const mapping = Object.fromEntries(FIELD_NAMES.map((field) => [field, null]));
  const suggestions = Object.fromEntries(FIELD_NAMES.map((field) => [field, null]));
  const usedHeaders = new Set();
  const matches = [];
  headers.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    const exactFields = EXACT_ALIAS_FIELDS.get(normalized);
    if (exactFields) {
      for (const field of exactFields) matches.push({ field, index, header, score: 1 });
    } else if (allowFuzzy) {
      for (const field of FIELD_NAMES) {
        const score = Math.max(...NORMALIZED_FIELD_ALIASES[field].map((alias) =>
          headerAliasScore(normalized, alias)
        ));
        if (score > 0) matches.push({ field, index, header, score });
      }
    }
  });

  matches.sort((left, right) =>
    right.score - left.score ||
    left.index - right.index ||
    FIELD_NAMES.indexOf(left.field) - FIELD_NAMES.indexOf(right.field)
  );
  for (const field of FIELD_NAMES) {
    suggestions[field] = matches.find((match) => match.field === field) || null;
  }
  for (const match of matches) {
    if (match.score < AUTO_MAP_CONFIDENCE || mapping[match.field] !== null || usedHeaders.has(match.index)) continue;
    const competingMatch = matches.find((candidate) =>
      candidate.index === match.index &&
      candidate.field !== match.field &&
      candidate.score >= match.score - 0.05
    );
    if (competingMatch) continue;
    mapping[match.field] = match.index;
    usedHeaders.add(match.index);
  }
  return { mapping, suggestions };
}

function buildMappingOptions(sheets) {
  const sheetOptions = sheets.map((sheet) => {
    const candidates = [];
    const mergeRanges = (sheet.mergedRanges || []).map((merge) =>
      typeof merge === 'string' ? XLSX.utils.decode_range(merge) : merge
    );
    for (let rowIndex = 0; rowIndex < sheet.rows.length; rowIndex += 1) {
      const row = sheet.rows[rowIndex];
      if (!row || row.every((cell) => cell == null || String(cell).trim() === '')) continue;
      const headers = row.map((cell, index) => headerName(cell, index));
      const rowMerges = mergeRanges.length
        ? mergeRanges.filter((range) => range.s.r <= rowIndex && range.e.r >= rowIndex)
        : [];
      const nextRow = sheet.rows[rowIndex + 1] || [];
      const hasHeaderMerges = rowMerges.some((range) => range.s.r === rowIndex);
      const hasMergedSubheader = hasHeaderMerges && looksLikeHeaderRow(nextRow);
      const likelyHeader = looksLikeHeaderRow(row) || hasMergedSubheader;
      for (const range of rowMerges) {
        const mergedHeader = cellText(sheet.rows[range.s.r]?.[range.s.c]);
        if (!mergedHeader) continue;
        if (range.s.r === rowIndex) {
          for (let columnIndex = range.s.c + 1; columnIndex <= range.e.c; columnIndex += 1) {
            if (!cellText(row[columnIndex])) headers[columnIndex] = mergedHeader;
          }
        } else if (range.s.c === range.e.c && range.s.c < headers.length) {
          headers[range.s.c] = mergedHeader;
        }
      }

      let headerRowEndIndex = likelyHeader
        ? rowMerges.reduce((end, range) => Math.max(end, range.e.r), rowIndex)
        : rowIndex;
      if (likelyHeader && hasMergedSubheader) {
        const width = Math.max(headers.length, nextRow.length);
        for (let columnIndex = 0; columnIndex < width; columnIndex += 1) {
          const top = headers[columnIndex]?.startsWith('Column ') ? '' : headers[columnIndex] || '';
          const lower = cellText(nextRow[columnIndex]);
          headers[columnIndex] = [top, lower]
            .filter((value) => value && value !== top)
            .join(' ') || top || `Column ${columnIndex + 1}`;
        }
        headerRowEndIndex = Math.max(headerRowEndIndex, rowIndex + 1);
      }

      const detected = suggestMapping(headers, likelyHeader);
      const mapping = detected.mapping;
      // Some exports leave the product column without a heading. Accept it only when
      // exactly one unnamed column holds text on almost every row.
      if (likelyHeader && mapping.productName === null && mapping.customerName !== null &&
          mapping.quantity !== null && mapping.amount !== null) {
        const sample = sheet.rows.slice(headerRowEndIndex + 1)
          .filter((item) => cellText(item?.[mapping.quantity]) &&
            !/\btotal\b/i.test(item.map(cellText).join(' '))).slice(0, 100);
        const unnamed = headers.map((_, index) => index).filter((index) =>
          headers[index] === `Column ${index + 1}` && sample.length &&
          sample.filter((item) => /[a-z]{3}/i.test(cellText(item[index]))).length >= sample.length * 0.9);
        if (unnamed.length === 1) mapping.productName = unnamed[0];
      }
      const mappedCount = Object.values(mapping).filter((index) => index !== null).length;
      const suggestedCount = Object.values(detected.suggestions).filter(Boolean).length;
      if (mappedCount === 0 && suggestedCount === 0 && !likelyHeader) continue;
      const requiredMatched = mapping.customerName !== null && mapping.productName !== null;
      candidates.push({
        headerRowIndex: rowIndex,
        headerRowEndIndex,
        headers,
        mapping,
        mappingSuggestions: detected.suggestions,
        score: mappedCount * 2 + suggestedCount +
          (requiredMatched ? 4 : 0) + (mapping.voucherDate !== null ? 2 : 0)
      });
      candidates.sort((left, right) =>
        right.score - left.score || left.headerRowIndex - right.headerRowIndex
      );
      if (candidates.length > 20) candidates.pop();
    }
    return { name: sheet.name, candidates, metadata: sheet.metadata || null };
  });

  const best = sheetOptions
    .filter((sheet) => sheet.candidates.length)
    .sort((left, right) =>
      right.candidates[0].score - left.candidates[0].score ||
      sheets.findIndex((sheetData) => sheetData.name === left.name) -
        sheets.findIndex((sheetData) => sheetData.name === right.name)
    )[0];
  if (!best) throw new Error('No non-empty header rows were found in this file.');

  return {
    sheets: sheetOptions,
    selectedSheet: best.name,
    selectedHeaderRowIndex: best.candidates[0].headerRowIndex,
    headers: best.candidates[0].headers,
    mapping: best.candidates[0].mapping,
    mappingSuggestions: best.candidates[0].mappingSuggestions
  };
}

function cellText(value) {
  if (value == null || value === '') return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) return value.richText.map((item) => item.text || '').join('');
    if (value.text != null) return String(value.text);
    if (value.result != null) return cellText(value.result);
  }
  return String(value).trim();
}

function datasetColumnKey(value, index, usedKeys) {
  const base = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('en')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || `column_${index + 1}`;
  let key = /^[a-z]/.test(base) ? base : `field_${base}`;
  if (key === 'record_id' || key === 'source_row_number') key = `field_${key}`;
  const stem = key;
  let suffix = 2;
  while (usedKeys.has(key)) {
    const ending = `_${suffix}`;
    key = `${stem.slice(0, 48 - ending.length)}${ending}`;
    suffix += 1;
  }
  usedKeys.add(key);
  return key;
}

function datasetValue(value) {
  if (value == null || value === '') return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function buildDatasetFromSheet(sheets, options) {
  const sheet = sheets.find((item) => item.name === options.selectedSheet);
  if (!sheet) throw new Error('Selected worksheet was not found.');
  const headerRowIndex = Number(options.selectedHeaderRowIndex);
  const candidate = options.sheets
    .find((item) => item.name === sheet.name)
    ?.candidates.find((item) => item.headerRowIndex === headerRowIndex);
  if (!candidate) throw new Error('Selected header row was not found.');

  const dataStartRowIndex = candidate.headerRowEndIndex + 1;
  const isNonEmptyRow = (row) =>
    row?.some((value) => value != null && String(value).trim() !== '') || false;
  let columnCount = candidate.headers.length;
  let rowCount = 0;
  for (let rowIndex = dataStartRowIndex; rowIndex < sheet.rows.length; rowIndex += 1) {
    const row = sheet.rows[rowIndex] || [];
    if (!isNonEmptyRow(row)) continue;
    rowCount += 1;
    columnCount = Math.max(columnCount, row.length);
  }
  const headers = Array.from({ length: columnCount }, (_, index) =>
    candidate.headers[index] || `Column ${index + 1}`
  );
  const usedKeys = new Set();
  const columns = headers.map((label, index) => ({
    key: datasetColumnKey(label, index, usedKeys),
    label: String(label).trim() || `Column ${index + 1}`
  }));
  const rows = new Array(rowCount);
  let outputIndex = 0;
  for (let rowIndex = dataStartRowIndex; rowIndex < sheet.rows.length; rowIndex += 1) {
    const row = sheet.rows[rowIndex] || [];
    if (!isNonEmptyRow(row)) continue;
    rows[outputIndex] = {
      sourceRowNumber: rowIndex + 1,
      values: Object.fromEntries(columns.map((column, index) => [
        column.key,
        datasetValue(row[index])
      ]))
    };
    outputIndex += 1;
  }
  return { columns, rows, rowCount: rows.length };
}

function buildDatasetFromObjects(sourceRows) {
  const fields = [...new Set(sourceRows.flatMap((row) =>
    Object.keys(row).filter((key) => key !== 'sourceRowNumber' && key !== 'errors' && key !== 'warnings')
  ))];
  const usedKeys = new Set();
  const columns = fields.map((field, index) => ({
    key: datasetColumnKey(field, index, usedKeys),
    label: field.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^[a-z]/, (letter) => letter.toLocaleUpperCase('en'))
  }));
  const rows = sourceRows.map((row, index) => ({
    sourceRowNumber: row.sourceRowNumber ?? index + 1,
    values: Object.fromEntries(columns.map((column, columnIndex) => {
      const field = fields[columnIndex];
      return [column.key, datasetValue(row[field])];
    }))
  }));
  return { columns, rows, rowCount: rows.length };
}

function parseSpreadsheetDate(value, { date1904 = false } = {}) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const numericSerial = typeof value === 'number'
    ? value
    : /^\d{5}(?:\.\d+)?$/.test(cellText(value))
      ? Number(cellText(value))
      : null;
  if (numericSerial !== null && numericSerial >= (date1904 ? 0 : 1) && numericSerial <= 2958465) {
    const dateCode = XLSX.SSF.parse_date_code(numericSerial, { date1904 });
    if (dateCode) {
      return `${String(dateCode.y).padStart(4, '0')}-${String(dateCode.m).padStart(2, '0')}-${String(dateCode.d).padStart(2, '0')}`;
    }
  }

  const text = cellText(value).replace(/[T ]\d{1,2}:\d{2}(?::\d{2})?.*$/, '');
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  const local = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  const named = text.match(/^(\d{1,2})[-\s/]([a-z]{3,9})[-,\s/]+(\d{2,4})$/i);
  const namedMonthFirst = text.match(/^([a-z]{3,9})[-\s/]+(\d{1,2})[,\s/-]+(\d{2,4})$/i);
  let year;
  let month;
  let day;
  if (iso) {
    [, year, month, day] = iso;
  } else if (local) {
    const first = Number(local[1]);
    const second = Number(local[2]);
    [, , , year] = local;
    if (second > 12 && first <= 12) {
      month = String(first);
      day = String(second);
    } else {
      day = String(first);
      month = String(second);
    }
    if (year.length === 2) year = Number(year) < 50 ? `20${year}` : `19${year}`;
  } else if (named) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const monthIndex = months.indexOf(named[2].slice(0, 3).toLocaleLowerCase('en'));
    if (monthIndex < 0) return null;
    [, day, , year] = named;
    month = String(monthIndex + 1);
    if (year.length === 2) year = Number(year) < 50 ? `20${year}` : `19${year}`;
  } else if (namedMonthFirst) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const monthIndex = months.indexOf(namedMonthFirst[1].slice(0, 3).toLocaleLowerCase('en'));
    if (monthIndex < 0) return null;
    [, , day, year] = namedMonthFirst;
    month = String(monthIndex + 1);
    if (year.length === 2) year = Number(year) < 50 ? `20${year}` : `19${year}`;
  } else {
    return null;
  }

  const parsed = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (
    parsed.getUTCFullYear() !== Number(year) ||
    parsed.getUTCMonth() !== Number(month) - 1 ||
    parsed.getUTCDate() !== Number(day)
  ) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseSpreadsheetNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const text = cellText(value).replace(/[₹$£€%\s]/g, '').replace(/\u2212/g, '-');
  const parenthesized = /^\(.*\)$/.test(text);
  const unwrapped = parenthesized ? text.slice(1, -1) : text;
  const lastComma = unwrapped.lastIndexOf(',');
  const lastPeriod = unwrapped.lastIndexOf('.');
  let normalized = unwrapped;
  if (lastComma >= 0 && lastPeriod >= 0) {
    normalized = lastComma > lastPeriod
      ? unwrapped.replace(/\./g, '').replace(',', '.')
      : unwrapped.replace(/,/g, '');
  } else if (lastComma >= 0) {
    const groups = unwrapped.split(',');
    const westernThousands = groups.length > 1 &&
      groups[0].replace(/^[+-]/, '').length <= 3 &&
      groups.slice(1).every((group) => group.length === 3);
    const indianThousands = groups.length > 2 &&
      groups[0].replace(/^[+-]/, '').length <= 2 &&
      groups.slice(1, -1).every((group) => group.length === 2) &&
      groups[groups.length - 1].length === 3;
    normalized = westernThousands || indianThousands
      ? unwrapped.replace(/,/g, '')
      : unwrapped.replace(',', '.');
  }
  if (parenthesized) normalized = `-${normalized}`;
  if (!/^[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function normalizeMapping(mapping, headerCount) {
  const normalized = {};
  const mappedColumns = new Map();
  for (const field of FIELD_NAMES) {
    const index = mapping?.[field];
    if (index === null || index === undefined || index === '') {
      normalized[field] = null;
    } else if (Number.isInteger(Number(index)) && Number(index) >= 0 && Number(index) < headerCount) {
      normalized[field] = Number(index);
      if (mappedColumns.has(normalized[field])) {
        throw new Error(
          `Source column ${Number(index) + 1} is mapped to both ${mappedColumns.get(normalized[field])} and ${field}.`
        );
      }
      mappedColumns.set(normalized[field], field);
    } else {
      throw new Error(`Invalid column mapping for ${field}.`);
    }
  }
  return normalized;
}

function customerHeadingName(source) {
  for (const value of source) {
    const text = cellText(value);
    const heading = text.match(/^(?:customer|medical(?:\s+shop)?|party|account)\s*:\s*(.+)$/i);
    if (heading) {
      const name = heading[1].trim().replace(/^\[[^\]]+\]\s*/, '');
      if (name) return name;
    }
  }
  return null;
}

function extractTabularRows(sheets, options, fileSha256) {
  const sheet = sheets.find((item) => item.name === options.selectedSheet);
  if (!sheet) throw new Error('Selected worksheet was not found.');
  const headerRowIndex = Number(options.selectedHeaderRowIndex);
  const candidate = options.sheets
    .find((item) => item.name === sheet.name)
    ?.candidates.find((item) => item.headerRowIndex === headerRowIndex);
  if (!candidate) throw new Error('Selected header row was not found.');

  const mapping = normalizeMapping(options.mapping, candidate.headers.length);
  const rows = [];
  let currentCustomer = '';
  const selectedValue = (row, field) =>
    mapping[field] === null ? null : row[mapping[field]];

  for (let rowIndex = candidate.headerRowEndIndex + 1; rowIndex < sheet.rows.length; rowIndex += 1) {
    const source = sheet.rows[rowIndex] || [];
    if (source.every((cell) => cell == null || String(cell).trim() === '')) {
      continue;
    }
    const headingCustomerName = customerHeadingName(source);
    if (headingCustomerName) {
      currentCustomer = headingCustomerName;
      continue;
    }

    const customerValue = cellText(selectedValue(source, 'customerName'));
    if (customerValue) currentCustomer = customerValue;
    const productName = cellText(selectedValue(source, 'productName'));
    const rawFields = Object.fromEntries(FIELD_NAMES.map((field) => [field, selectedValue(source, field)]));
    const rowText = source.map(cellText).join(' ').toLocaleLowerCase('en');
    const customerHeading = customerValue && !productName &&
      [
      'company', 'companyCode', 'address', 'area', 'voucherDate', 'voucherNumber',
      'voucherType', 'pack', 'batchNumber', 'expiryDate', 'quantity', 'schemeQuantity',
      'schemeDiscount', 'taxPercent', 'discount', 'mrp', 'rate', 'amount'
      ]
        .every((field) => rawFields[field] == null || String(rawFields[field]).trim() === '');
    if (customerHeading) continue;
    const totalProduct = /^(grand\s+total|sub\s*total|total)$/i.test(productName);
    const totalCustomer = /^(grand\s+total|sub\s*total|total)$/i.test(customerValue);
    if (totalProduct || (totalCustomer && !productName) ||
        (!customerValue && !productName && /\b(grand\s+total|sub\s*total|total)\b/.test(rowText))) {
      currentCustomer = '';
      continue;
    }
    const isRepeatedHeader =
      mapping.customerName !== null &&
      mapping.productName !== null &&
      normalizeHeader(customerValue) === normalizeHeader(candidate.headers[mapping.customerName]) &&
      normalizeHeader(productName) === normalizeHeader(candidate.headers[mapping.productName]);
    if (isRepeatedHeader) {
      currentCustomer = '';
      continue;
    }

    const voucherDate = parseSpreadsheetDate(rawFields.voucherDate, { date1904: sheet.date1904 });
    const row = {
      sourceRowNumber: rowIndex + 1,
      sourcePage: sheet.sourcePages?.[rowIndex] ?? null,
      customerName: currentCustomer,
      productName,
      company: cellText(rawFields.company) || null,
      companyCode: cellText(rawFields.companyCode) || null,
      address: cellText(rawFields.address) || null,
      area: cellText(rawFields.area) || null,
      voucherDate,
      voucherNumber: cellText(rawFields.voucherNumber) || null,
      voucherType: cellText(rawFields.voucherType) || null,
      pack: cellText(rawFields.pack) || null,
      batchNumber: cellText(rawFields.batchNumber) || null,
      expiryDate: parseSpreadsheetDate(rawFields.expiryDate, { date1904: sheet.date1904 }),
      quantity: parseSpreadsheetNumber(rawFields.quantity),
      schemeQuantity: parseSpreadsheetNumber(rawFields.schemeQuantity),
      schemeDiscount: parseSpreadsheetNumber(rawFields.schemeDiscount),
      taxPercent: parseSpreadsheetNumber(rawFields.taxPercent),
      discount: parseSpreadsheetNumber(rawFields.discount),
      discountType: mapping.discount === null
        ? null
        : /%|percent/i.test(candidate.headers[mapping.discount] || '')
          ? 'percent'
          : /amount|amt/i.test(candidate.headers[mapping.discount] || '')
            ? 'amount'
            : 'unspecified',
      mrp: parseSpreadsheetNumber(rawFields.mrp),
      rate: parseSpreadsheetNumber(rawFields.rate),
      amount: parseSpreadsheetNumber(rawFields.amount),
      discountPercent: /%|percent/i.test(candidate.headers[mapping.discount] || '')
        ? parseSpreadsheetNumber(rawFields.discount)
        : null,
      rawSourceLine: `${sheet.name}: ${JSON.stringify(source.map((value) => value instanceof Date ? value.toISOString() : value))}`.slice(0, 1000),
      errors: [],
      warnings: []
    };

    // A dash in the free-quantity column means none.
    if (cellText(rawFields.schemeQuantity) === '-') row.schemeQuantity = 0;
    if (row.rate === null && row.quantity && row.amount !== null) {
      row.rate = Number((row.amount / row.quantity).toFixed(2));
      row.warnings.push('Rate was calculated as amount divided by quantity.');
    }
    if (!row.customerName) row.errors.push('Medical shop/customer is missing.');
    if (!row.productName) row.errors.push('Product name is missing.');
    if (!voucherDate) row.errors.push('Voucher date is missing or invalid.');
    if (mapping.voucherNumber !== null && !row.voucherNumber) row.warnings.push('Voucher number is missing.');
    if (mapping.voucherType !== null && !row.voucherType) row.warnings.push('Voucher type is missing.');
    if (mapping.pack !== null && !row.pack) row.warnings.push('Pack is missing.');
    if (mapping.batchNumber !== null && !row.batchNumber) row.warnings.push('Batch number is missing.');
    if (mapping.address !== null && !row.address) row.warnings.push('Address is missing.');
    if (mapping.area !== null && !row.area) row.warnings.push('Area is missing.');
    if (mapping.companyCode !== null && !row.companyCode) row.warnings.push('Company code is missing.');
    if (mapping.company !== null && !row.company) row.warnings.push('Company is missing.');
    if (mapping.expiryDate !== null && !row.expiryDate) row.warnings.push('Expiry date is missing or invalid.');
    if (row.quantity === null) row.errors.push('Quantity is missing or invalid.');
    if (row.amount === null) row.errors.push('Amount is missing or invalid.');
    if (mapping.rate !== null && row.rate === null) row.warnings.push('Rate is missing or invalid.');
    if (mapping.schemeQuantity !== null && row.schemeQuantity === null) {
      row.warnings.push('Free quantity is missing or invalid.');
    }
    if (mapping.taxPercent !== null && row.taxPercent === null) row.warnings.push('Tax percent is missing or invalid.');
    if (mapping.discount !== null && row.discount === null) row.warnings.push('Discount is missing or invalid.');
    if (mapping.mrp !== null && row.mrp === null) row.warnings.push('MRP is missing or invalid.');
    if (row.quantity !== null && row.amount !== null &&
        ((row.quantity < 0 && row.amount > 0) || (row.quantity > 0 && row.amount < 0))) {
      row.errors.push('Quantity and amount have different signs.');
    }
    rows.push(row);
  }

  const validRowCount = rows.filter((row) => row.errors.length === 0).length;
  const dates = rows.map((row) => row.voucherDate).filter(Boolean).sort();
  const parsedAmountTotal = Number(
    rows.reduce((sum, row) => sum + (row.amount === null ? 0 : row.amount), 0).toFixed(2)
  );
  const printedReportTotal = sheet.printedReportTotal ?? null;

  return {
    reportPeriodStart: sheet.reportPeriodStart ?? dates[0] ?? null,
    reportPeriodEnd: sheet.reportPeriodEnd ?? dates.at(-1) ?? null,
    printedReportTotal,
    parsedAmountTotal,
    reconciliationDifference: printedReportTotal === null
      ? null
      : Number((parsedAmountTotal - printedReportTotal).toFixed(2)),
    rows,
    parsedRowCount: rows.length,
    validRowCount,
    invalidRowCount: rows.length - validRowCount,
    fileSha256
  };
}

module.exports = {
  buildDatasetFromObjects,
  buildDatasetFromSheet,
  buildMappingOptions,
  buildPartyWiseReportSheet,
  extractTabularRows,
  parseWordFile,
  parseTextReportFile,
  parseTabularFile
};
