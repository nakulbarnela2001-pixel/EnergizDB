const XLSX = require('@e965/xlsx');

const salesExportColumns = [
  'transaction_id',
  'import_batch_id',
  'customer_id',
  'medical_name',
  'product_id',
  'product_name',
  'company',
  'company_code',
  'customer_address',
  'area',
  'voucher_date',
  'voucher_number',
  'voucher_type',
  'pack',
  'batch_number',
  'expiry_date',
  'quantity',
  'scheme_quantity',
  'scheme_discount',
  'tax_percent',
  'discount_value',
  'discount_type',
  'mrp',
  'rate',
  'amount',
  'discount_percent',
  'source_page',
  'source_row_number',
  'stockist_name',
  'headquarters'
];

const maxDataRowsPerSheet = 1048575;
const salesTextColumns = new Set([
  'medical_name',
  'product_name',
  'company',
  'company_code',
  'customer_address',
  'area',
  'voucher_number',
  'voucher_type',
  'pack',
  'batch_number',
  'discount_type',
  'stockist_name',
  'headquarters'
]);

function csvCell(value, column) {
  let text = value == null ? '' : String(value);
  if (salesTextColumns.has(column) && /^[\u0000-\u0020]*[=+\-@]/.test(text)) {
    text = `'${text}`;
  }
  return `"${text.replace(/"/g, '""')}"`;
}

function createSalesCsv(rows) {
  const records = [
    salesExportColumns.map((column) => csvCell(column, column)).join(','),
    ...rows.map((row) => salesExportColumns.map((column) => csvCell(row[column], column)).join(','))
  ];
  return Buffer.from(`\uFEFF${records.join('\r\n')}\r\n`, 'utf8');
}

function createSalesWorkbook(rows) {
  const workbook = XLSX.utils.book_new();
  const sheetCount = Math.max(1, Math.ceil(rows.length / maxDataRowsPerSheet));

  for (let sheetIndex = 0; sheetIndex < sheetCount; sheetIndex += 1) {
    const start = sheetIndex * maxDataRowsPerSheet;
    const worksheet = XLSX.utils.aoa_to_sheet([salesExportColumns]);
    XLSX.utils.sheet_add_json(
      worksheet,
      rows.slice(start, start + maxDataRowsPerSheet),
      { header: salesExportColumns, skipHeader: true, origin: 'A2' }
    );
    const sheetName = sheetIndex === 0 ? 'Sales Records' : `Sales Records ${sheetIndex + 1}`;
    XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
  }

  return XLSX.write(workbook, { bookType: 'xlsx', type: 'buffer' });
}

module.exports = { createSalesCsv, createSalesWorkbook, salesExportColumns };
