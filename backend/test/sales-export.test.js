const test = require('node:test');
const assert = require('node:assert/strict');
const XLSX = require('@e965/xlsx');
const { createSalesCsv, createSalesWorkbook, salesExportColumns } = require('../src/services/sales-export');

test('exports every Sales record column and value, including exact decimal strings and empty fields', () => {
  const rows = [
    {
      transaction_id: 208,
      import_batch_id: 1,
      customer_id: 65,
      medical_name: 'DRUG PHARMA. (DELIVERY ) VIMANNAGAR.',
      product_id: 4,
      product_name: 'COLLESTA-PRO CAP(ENERG',
      company: 'ENE',
      company_code: 'ENE',
      customer_address: '12 Main Road',
      area: 'Pune',
      voucher_date: '2026-04-30',
      voucher_number: '59570',
      voucher_type: 'CRB',
      pack: '10CAP',
      batch_number: 'CF-250569',
      expiry_date: '2028-11-30',
      quantity: '6.000',
      scheme_quantity: '0.000',
      scheme_discount: null,
      tax_percent: '5.0000',
      discount_value: '2.5000',
      discount_type: 'percent',
      mrp: '120.00',
      rate: '618.67',
      amount: '3712.02',
      discount_percent: '0.0000',
      source_page: null,
      source_row_number: 209
    },
    {
      transaction_id: 209,
      import_batch_id: 1,
      customer_id: 65,
      medical_name: 'DRUG PHARMA. (DELIVERY ) VIMANNAGAR.',
      product_id: 4,
      product_name: 'COLLESTA-PRO CAP(ENERG',
      company: 'ENE',
      company_code: null,
      customer_address: null,
      area: null,
      voucher_date: '2026-04-30',
      voucher_number: '59571',
      voucher_type: 'CRB',
      pack: '10CAP',
      batch_number: 'CF-250569',
      expiry_date: null,
      quantity: '-1.000',
      scheme_quantity: '0.000',
      scheme_discount: null,
      tax_percent: null,
      discount_value: null,
      discount_type: null,
      mrp: null,
      rate: '618.67',
      amount: '-618.67',
      discount_percent: '0.0000',
      source_page: null,
      source_row_number: 210
    }
  ];

  const workbook = XLSX.read(createSalesWorkbook(rows), { type: 'buffer' });
  const worksheet = workbook.Sheets['Sales Records'];
  const exportedRows = XLSX.utils.sheet_to_json(worksheet, { header: 1, raw: true, defval: null });

  assert.deepEqual(exportedRows[0], salesExportColumns);
  assert.deepEqual(exportedRows.slice(1), rows.map((row) =>
    salesExportColumns.map((column) => row[column] === undefined ? null : row[column])
  ));
});

test('exports headers when no records match the filters', () => {
  const workbook = XLSX.read(createSalesWorkbook([]), { type: 'buffer' });
  const exportedRows = XLSX.utils.sheet_to_json(workbook.Sheets['Sales Records'], {
    header: 1,
    raw: true,
    defval: null
  });
  assert.deepEqual(exportedRows, [salesExportColumns]);
});

test('CSV export preserves columns and exact values while escaping spreadsheet formulas', () => {
  const row = Object.fromEntries(salesExportColumns.map((column) => [column, '']));
  row.transaction_id = 42;
  row.medical_name = '=HYPERLINK("https://example.invalid")';
  row.product_name = 'ALPHA, "10 TAB"';
  row.voucher_date = '2026-04-03';
  row.amount = '-125.50';
  row.customer_address = 'Line one\nLine two';

  const { parse } = require('csv-parse/sync');
  const records = parse(createSalesCsv([row]), { bom: true, skip_empty_lines: true });

  assert.deepEqual(records[0], salesExportColumns);
  assert.equal(records[1][salesExportColumns.indexOf('transaction_id')], '42');
  assert.equal(records[1][salesExportColumns.indexOf('medical_name')], '\'=HYPERLINK("https://example.invalid")');
  assert.equal(records[1][salesExportColumns.indexOf('product_name')], 'ALPHA, "10 TAB"');
  assert.equal(records[1][salesExportColumns.indexOf('voucher_date')], '2026-04-03');
  assert.equal(records[1][salesExportColumns.indexOf('amount')], '-125.50');
  assert.equal(records[1][salesExportColumns.indexOf('customer_address')], 'Line one\nLine two');
});
