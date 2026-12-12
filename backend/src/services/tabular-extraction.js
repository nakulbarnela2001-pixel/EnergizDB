const XLSX = require('@e965/xlsx');
const { parse: parseCsv } = require('csv-parse/sync');

const FIELD_ALIASES = {
  customerName: [
    'customer', 'customer name', 'customer/medical name', 'medical', 'medical name',
    'medical shop', 'medical shop name', 'medical store name', 'shop', 'shop name',
    'party', 'party name', 'party ledger', 'account name', 'client name', 'buyer name',
    'customer ledger', 'ledger name', 'retailer', 'chemist'
  ],
  productName: [
    'product', 'product name', 'product description', 'product details', 'item',
    'item name', 'item description', 'item details', 'medicine', 'medicine name',
    'drug', 'drug name', 'stock item', 'stock item name', 'particular', 'particulars',
    'description', 'article name'
  ],
  company: ['company', 'company name', 'company code', 'co', 'co name', 'manufacturer', 'division'],
  voucherDate: [
    'date', 'voucher date', 'vch date', 'bill date', 'bill dt', 'invoice date',
    'transaction date', 'document date'
  ],
  voucherNumber: [
    'voucher no', 'voucher number', 'vch no', 'bill no', 'bill number', 'invoice no',
    'invoice number', 'document no', 'reference no', 'ref no'
  ],
  quantity: [
    'qty', 'quantity', 'sales qty', 'sale qty', 'sales quantity', 'sale quantity',
    'sold qty', 'bill qty', 'billed quantity', 'trade qty', 'qty nos', 'quantity nos'
  ],
  schemeQuantity: [
    'scheme qty', 'scheme quantity', 'scm qty', 'free qty', 'free quantity',
    'bonus qty', 'bonus quantity'
  ],
  schemeDiscount: ['scheme discount', 'scheme disc', 'scm disc', 'scheme discount amount'],
  amount: [
    'amount', 'amount rs', 'amount inr', 'net amount', 'net amount rs', 'sale amount',
    'sales amount', 'sales value', 'sale value', 'net sales', 'total amount', 'net value', 'value'
  ]
};

const FIELD_NAMES = Object.keys(FIELD_ALIASES);
const MAX_SHEET_ROWS = 50000;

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
  if (extension === '.csv' || extension === '.tsv') {
    const text = decodeText(buffer);
    const delimiter = extension === '.tsv' ? '\t' : detectDelimiter(text);
    sheets = [{
      name: 'Data',
      rows: parseCsv(text, {
        bom: true,
        delimiter,
        relax_column_count: true,
        skip_empty_lines: true,
        trim: true
      })
    }];
  } else {
    const workbook = XLSX.read(buffer, {
      type: 'buffer',
      cellDates: true,
      dense: false
    });
    sheets = workbook.SheetNames.map((name) => ({
      name,
      rows: XLSX.utils.sheet_to_json(workbook.Sheets[name], {
        header: 1,
        raw: true,
        defval: null,
        blankrows: false
      })
    }));
  }

  if (!sheets.length) throw new Error('No worksheets or rows were found in this file.');
  if (sheets.some((sheet) => sheet.rows.length > MAX_SHEET_ROWS)) {
    throw new Error(`A worksheet exceeds the ${MAX_SHEET_ROWS.toLocaleString()}-row processing limit.`);
  }
  return sheets;
}

function normalizeHeader(value) {
  return String(value ?? '').toLocaleLowerCase('en').replace(/[^a-z0-9]/g, '');
}

function headerName(value, index) {
  const text = String(value ?? '').trim();
  return text || `Column ${index + 1}`;
}

function suggestMapping(headers) {
  const mapping = Object.fromEntries(FIELD_NAMES.map((field) => [field, null]));
  const normalizedAliases = Object.fromEntries(
    FIELD_NAMES.map((field) => [field, FIELD_ALIASES[field].map(normalizeHeader)])
  );
  headers.forEach((header, index) => {
    const normalized = normalizeHeader(header);
    if (!normalized) return;
    for (const field of FIELD_NAMES) {
      if (mapping[field] === null && normalizedAliases[field].includes(normalized)) {
        mapping[field] = index;
      }
    }
  });
  return mapping;
}

function buildMappingOptions(sheets) {
  const sheetOptions = sheets.map((sheet) => {
    const candidates = [];
    for (let rowIndex = 0; rowIndex < Math.min(sheet.rows.length, 40); rowIndex += 1) {
      const row = sheet.rows[rowIndex];
      if (!row || row.every((cell) => cell == null || String(cell).trim() === '')) continue;
      const headers = row.map((cell, index) => headerName(cell, index));
      const mapping = suggestMapping(headers);
      const mappedCount = Object.values(mapping).filter((index) => index !== null).length;
      const requiredMatched = mapping.customerName !== null && mapping.productName !== null;
      candidates.push({
        headerRowIndex: rowIndex,
        headers,
        mapping,
        score: mappedCount + (requiredMatched ? 4 : 0)
      });
    }
    candidates.sort((left, right) =>
      right.score - left.score || left.headerRowIndex - right.headerRowIndex
    );
    return { name: sheet.name, candidates: candidates.slice(0, 20) };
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
    mapping: best.candidates[0].mapping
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

function parseSpreadsheetDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  if (typeof value === 'number' && value >= 1 && value <= 2958465) {
    const dateCode = XLSX.SSF.parse_date_code(value);
    if (dateCode) {
      return `${String(dateCode.y).padStart(4, '0')}-${String(dateCode.m).padStart(2, '0')}-${String(dateCode.d).padStart(2, '0')}`;
    }
  }

  const text = cellText(value).replace(/[T ]\d{1,2}:\d{2}(?::\d{2})?.*$/, '');
  const iso = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  const local = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  const named = text.match(/^(\d{1,2})[-\s/]([a-z]{3,9})[-,\s/]+(\d{2,4})$/i);
  let year;
  let month;
  let day;
  if (iso) {
    [, year, month, day] = iso;
  } else if (local) {
    [, day, month, year] = local;
    if (year.length === 2) year = `20${year}`;
  } else if (named) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const monthIndex = months.indexOf(named[2].slice(0, 3).toLocaleLowerCase('en'));
    if (monthIndex < 0) return null;
    [, day, , year] = named;
    month = String(monthIndex + 1);
    if (year.length === 2) year = `20${year}`;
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
  const text = cellText(value).replace(/[₹$£€,\s]/g, '');
  const parenthesized = /^\(.*\)$/.test(text);
  const normalized = parenthesized ? `-${text.slice(1, -1)}` : text;
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(normalized)) return null;
  const number = Number(normalized);
  return Number.isFinite(number) ? number : null;
}

function normalizeMapping(mapping, headerCount) {
  const normalized = {};
  for (const field of FIELD_NAMES) {
    const index = mapping?.[field];
    if (index === null || index === undefined || index === '') {
      normalized[field] = null;
    } else if (Number.isInteger(Number(index)) && Number(index) >= 0 && Number(index) < headerCount) {
      normalized[field] = Number(index);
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

  for (let rowIndex = headerRowIndex + 1; rowIndex < sheet.rows.length; rowIndex += 1) {
    const source = sheet.rows[rowIndex] || [];
    if (source.every((cell) => cell == null || String(cell).trim() === '')) {
      currentCustomer = '';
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
      ['voucherDate', 'voucherNumber', 'quantity', 'schemeQuantity', 'schemeDiscount', 'amount']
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

    const voucherDate = parseSpreadsheetDate(rawFields.voucherDate);
    const row = {
      sourceRowNumber: rowIndex + 1,
      sourcePage: null,
      customerName: currentCustomer,
      productName,
      company: cellText(rawFields.company) || null,
      voucherDate,
      voucherNumber: cellText(rawFields.voucherNumber) || null,
      quantity: parseSpreadsheetNumber(rawFields.quantity),
      schemeQuantity: parseSpreadsheetNumber(rawFields.schemeQuantity),
      schemeDiscount: parseSpreadsheetNumber(rawFields.schemeDiscount),
      amount: parseSpreadsheetNumber(rawFields.amount),
      rawSourceLine: `${sheet.name}: ${JSON.stringify(source.map((value) => value instanceof Date ? value.toISOString() : value))}`.slice(0, 1000),
      errors: [],
      warnings: []
    };

    if (!row.customerName) row.errors.push('Medical shop/customer is missing.');
    if (!row.productName) row.errors.push('Product name is missing.');
    if (mapping.voucherDate !== null && !voucherDate) {
      row.warnings.push('Voucher date could not be parsed.');
    }
    if (mapping.voucherNumber !== null && !row.voucherNumber) row.warnings.push('Voucher number is missing.');
    if (mapping.company !== null && !row.company) row.warnings.push('Company is missing.');
    if (mapping.quantity !== null && row.quantity === null) row.warnings.push('Quantity is missing or invalid.');
    if (mapping.amount !== null && row.amount === null) row.warnings.push('Amount is missing or invalid.');
    if (row.quantity !== null && row.amount !== null &&
        ((row.quantity < 0 && row.amount > 0) || (row.quantity > 0 && row.amount < 0))) {
      row.warnings.push('Quantity and amount have different signs; verify this row.');
    }
    rows.push(row);
  }

  const validRowCount = rows.filter((row) => row.errors.length === 0).length;
  const dates = rows.map((row) => row.voucherDate).filter(Boolean).sort();
  const parsedAmountTotal = Number(
    rows.reduce((sum, row) => sum + (row.amount === null ? 0 : row.amount), 0).toFixed(2)
  );

  return {
    reportPeriodStart: dates[0] || null,
    reportPeriodEnd: dates.at(-1) || null,
    printedReportTotal: null,
    parsedAmountTotal,
    reconciliationDifference: null,
    rows,
    parsedRowCount: rows.length,
    validRowCount,
    invalidRowCount: rows.length - validRowCount,
    fileSha256
  };
}

module.exports = {
  buildMappingOptions,
  extractTabularRows,
  parseTabularFile
};
