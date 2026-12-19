const crypto = require('node:crypto');
const path = require('node:path');
const {
  buildMappingOptions,
  buildPartyWiseReportSheet,
  extractTabularRows
} = require('./tabular-extraction');

const standardFontDataUrl = `${path.join(
  path.dirname(require.resolve('pdfjs-dist/legacy/build/pdf.mjs')),
  '..',
  '..',
  'standard_fonts'
)}${path.sep}`;
const DATE_PATTERN = /^\d{2}-\d{2}-\d{2,4}$/;
const SLASH_DATE_PATTERN = /^\d{2}\/\d{2}\/\d{4}$/;
const NUMBER_PATTERN = /^-?\d+(?:\.\d{1,3})?$/;

function groupItemsIntoRows(items) {
  const rows = [];

  for (const item of items) {
    const text = item.str.trim();
    if (!text) continue;

    const x = item.transform[4];
    const y = item.transform[5];
    let row = rows.find((candidate) => Math.abs(candidate.y - y) <= 1.5);
    if (!row) {
      row = { y, items: [] };
      rows.push(row);
    }
    row.items.push({ x, text });
  }

  return rows
    .map((row) => ({
      y: row.y,
      items: row.items.sort((left, right) => left.x - right.x)
    }))
    .sort((left, right) => right.y - left.y);
}

function parseDate(value) {
  if (!DATE_PATTERN.test(value)) return null;
  const [day, month, shortYear] = value.split('-').map(Number);
  const year = shortYear < 100 ? 2000 + shortYear : shortYear;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function parseSlashDate(value) {
  const [day, month, year] = value.split('/').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) return null;
  return date.toISOString().slice(0, 10);
}

function parseNumber(value) {
  if (!NUMBER_PATTERN.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function displayText(items) {
  return items
    .sort((left, right) => left.x - right.x)
    .map((item) => item.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseDetailRow(row, page, customerName, sourceRowNumber) {
  const items = row.items;
  const productName = displayText(items.filter((item) => item.x < 166));
  const dateText = items.find((item) => item.x >= 185 && item.x < 255 && DATE_PATTERN.test(item.text))?.text;
  const voucherNumber = items.find((item) => item.x >= 255 && item.x < 350)?.text || null;
  const company = items.find((item) => item.x >= 166 && item.x < 190)?.text || null;
  const numeric = items.filter((item) => item.x >= 350);
  const values = {
    quantity: null,
    schemeQuantity: null,
    schemeDiscount: null,
    amount: null
  };
  const warnings = [];
  const errors = [];

  if (!customerName) errors.push('No customer heading was found for this row.');
  if (!productName) errors.push('Product name is missing.');

  for (const item of numeric) {
    const value = parseNumber(item.text);
    if (value === null) {
      warnings.push(`Could not parse numeric value "${item.text}".`);
      continue;
    }
    if (item.x < 390) values.quantity = value;
    else if (item.x < 448) values.schemeQuantity = value;
    else if (item.x < 500) values.schemeDiscount = value;
    else values.amount = value;
  }

  const voucherDate = dateText ? parseDate(dateText) : null;
  if (!voucherDate) errors.push(dateText ? `Invalid voucher date "${dateText}".` : 'Voucher date is missing.');
  if (!voucherNumber) warnings.push('Voucher number is missing.');
  if (!company) warnings.push('Company code is missing.');
  if (values.quantity === null) errors.push('Quantity is missing.');
  if (values.amount === null) errors.push('Amount is missing.');

  if (values.quantity !== null && values.amount !== null) {
    if (values.quantity < 0 && values.amount > 0) {
      errors.push('Quantity and amount have different signs.');
    } else if (values.quantity > 0 && values.amount < 0) {
      errors.push('Quantity and amount have different signs.');
    }
  }

  return {
    sourceRowNumber,
    sourcePage: page,
    customerName: customerName || '',
    productName,
    company,
    voucherDate,
    voucherNumber,
    ...values,
    rawSourceLine: displayText(items).slice(0, 1000),
    errors,
    warnings
  };
}

function looksLikeCustomerHeading(row) {
  return row.items.some((item) => item.x >= 20 && item.x < 100) &&
    !row.items.some((item) =>
      (item.x >= 166 && item.x < 350) ||
      DATE_PATTERN.test(item.text) ||
      SLASH_DATE_PATTERN.test(item.text) ||
      item.text === 'Totals:'
    );
}

function partyWisePdfReport(rows, buffer) {
  const rowText = (row) => displayText(row.items);
  const reportHeaderIndex = rows.findIndex((row) => /Company-Party wise Sale for/i.test(rowText(row)));
  if (reportHeaderIndex < 0) return null;

  const header = rows.find((row) =>
    rowText(row).includes('Vou.No.') &&
    rowText(row).includes('Batch No.') &&
    rowText(row).includes('Disc%')
  );
  if (!header) throw new Error('The party-wise PDF report is missing its column headings.');

  const reportInfo = rowText(rows[reportHeaderIndex]).match(
    /Company-Party wise Sale for\s+(.+?)\s+from\s+(\d{2}\/\d{2}\/\d{4})\s+to\s+(\d{2}\/\d{2}\/\d{4})/i
  );
  if (!reportInfo) throw new Error('Could not read the company and date range from the PDF report header.');

  const records = [];
  const sourcePages = [null];
  let currentCustomer = '';
  let skipThrough = reportHeaderIndex;

  for (let index = reportHeaderIndex + 1; index < rows.length; index += 1) {
    if (index <= skipThrough) continue;
    const row = rows[index];
    const text = rowText(row);
    const firstItem = row.items.find((item) => item.x < 100);
    const detail = firstItem?.text.match(
      /^(\d+)\s+([A-Z0-9/-]+)\s+(\d{2}\/\d{2}\/\d{4})\s+(.+)$/i
    );

    if (detail) {
      if (!currentCustomer) throw new Error(`Could not find a customer heading before PDF row ${records.length + 1}.`);
      const numericItems = row.items
        .filter((item) => item.x >= 400 && item.x < 500 && /^-?[\d,.]+$/.test(item.text))
        .sort((left, right) => left.x - right.x);
      if (numericItems.length < 2 || numericItems.length > 3) {
        throw new Error(`Could not parse quantity and rate on PDF row ${records.length + 1}.`);
      }

      let amount = null;
      let rate = null;
      let discountPercent = null;
      let amountLineIndex = -1;
      let discountLineIndex = -1;
      const mainValues = numericItems.map((item) => Number(item.text.replace(/,/g, '')));
      const quantity = mainValues[0];
      const schemeQuantity = mainValues[1];
      if (mainValues.length === 3) rate = mainValues[2];

      for (let nextIndex = index + 1; nextIndex < rows.length; nextIndex += 1) {
        const nextRow = rows[nextIndex];
        const nextText = rowText(nextRow);
        const nextFirstItem = nextRow.items.find((item) => item.x < 100);
        if (nextFirstItem && /^\d+\s+[A-Z0-9/-]+\s+\d{2}\/\d{2}\/\d{4}\s/i.test(nextFirstItem.text)) break;
        if (/^\s*Total\b/i.test(nextText)) break;

        const leftNumbers = nextRow.items
          .filter((item) => item.x < 200 && /^-?[\d,.]+$/.test(item.text))
          .sort((left, right) => left.x - right.x);
        if (rate === null && leftNumbers.length >= 2) {
          rate = Number(leftNumbers[0].text.replace(/,/g, ''));
          amount = Number(leftNumbers[leftNumbers.length - 1].text.replace(/,/g, ''));
          amountLineIndex = nextIndex;
        } else if (rate === null && leftNumbers.length === 1) {
          rate = Number(leftNumbers[0].text.replace(/,/g, ''));
        } else if (rate !== null && leftNumbers.length && amount === null) {
          amount = Number(leftNumbers[leftNumbers.length - 1].text.replace(/,/g, ''));
          amountLineIndex = nextIndex;
        }

        for (const item of nextRow.items) {
          if (!/^-?[\d,.]+$/.test(item.text)) continue;
          if (item.x >= 200 && item.x < 410 && discountPercent === null) {
            discountPercent = Number(item.text.replace(/,/g, ''));
            discountLineIndex = nextIndex;
          }
        }
        if (rate !== null && amount !== null && discountPercent !== null) break;
      }
      if (rate === null || amount === null || discountPercent === null) {
        throw new Error(`Could not read rate, amount, and discount on PDF row ${records.length + 1}.`);
      }

      const fragments = row.items
        .filter((item) => item.x >= 200 && item.x < 410)
        .map((item) => item.text);
      const description = [detail[4], ...fragments].join(' ').replace(/\s+/g, ' ').trim();
      const packAndBatch = description.match(
        /^(.*?)\s+(\d+\s*(?:TAB|CAP|SACH|SAC))\s+([A-Z0-9][A-Z0-9-]*)\s*$/i
      );
      const parts = description.split(/\s+/);
      const batchNumber = packAndBatch ? packAndBatch[3] : parts.pop();
      const productName = (packAndBatch ? packAndBatch[1] : parts.join(' ')).trim();
      const pack = packAndBatch ? packAndBatch[2].replace(/\s+/g, '') : null;
      const voucherDate = parseSlashDate(detail[3]);

      if (!productName || !batchNumber || !voucherDate ||
          !Number.isFinite(amount) || !Number.isFinite(discountPercent)) {
        throw new Error(`Could not parse product fields on PDF row ${records.length + 1}.`);
      }
      records.push([
        currentCustomer,
        productName,
        reportInfo[1].trim(),
        voucherDate,
        detail[1],
        detail[2],
        pack,
        batchNumber,
        quantity,
        schemeQuantity,
        rate,
        amount,
        discountPercent
      ]);
      sourcePages.push(row.pageNumber);
      skipThrough = Math.max(amountLineIndex, discountLineIndex);
      continue;
    }

    if (
      /Company-Party wise Sale|Vou\.No\.|^Page\b|^\s*-{3,}|^\s*(?:Grand\s+)?Total\b/i.test(text) ||
      /\b\d{2}\/\d{2}\/\d{4}\b/.test(text) ||
      row.items.every((item) => /^-?[\d,.]+$/.test(item.text))
    ) continue;
    if (firstItem) currentCustomer = text.replace(/\s+/g, ' ');
  }

  if (!records.length) return null;
  const grandTotalRow = rows.find((row) => /^\s*Grand Total\b/i.test(rowText(row)));
  const totalMatch = grandTotalRow && rowText(grandTotalRow).match(/Grand Total\s+([\d,.]+)/i);
  const sheets = buildPartyWiseReportSheet(records, {
    reportPeriodStart: parseSlashDate(reportInfo[2]),
    reportPeriodEnd: parseSlashDate(reportInfo[3]),
    printedReportTotal: totalMatch ? Number(totalMatch[1].replace(/,/g, '')) : null,
    sourcePages
  });
  return extractTabularRows(
    sheets,
    buildMappingOptions(sheets),
    crypto.createHash('sha256').update(buffer).digest('hex')
  );
}

function itemwiseBillwisePdfReport(rows, buffer) {
  const rowText = (row) => displayText(row.items);
  const reportHeaderIndex = rows.findIndex((row) => /Itemwise-Billwise/i.test(rowText(row)));
  if (reportHeaderIndex < 0) return null;

  const reportInfo = rowText(rows[reportHeaderIndex]).match(
    /Itemwise-Billwise\s*:\s*(.+?)\s*:\s*(\d{2}\/\d{2}\/\d{4})\s+To\s+(\d{2}\/\d{2}\/\d{4})/i
  );
  if (!reportInfo) {
    throw new Error('Could not read the company and date range from the Itemwise-Billwise header.');
  }
  const companyName = reportInfo[1].replace(/\s+/g, ' ').trim();
  const periodStart = parseSlashDate(reportInfo[2]);
  const periodEnd = parseSlashDate(reportInfo[3]);

  // Column anchors come from the printed heading row; fallbacks match the usual layout.
  const headerRow = rows.find((row) => {
    const texts = row.items.map((item) => item.text);
    return texts.includes('Qty') && texts.includes('Free') && texts.includes('Rate') && texts.includes('Value');
  });
  const anchor = (name, fallback) => headerRow?.items.find((item) => item.text === name)?.x ?? fallback;
  const productX = anchor('Product', 116);
  const packingX = anchor('Packing', 278);
  const batchX = anchor('Batch', 326);
  const qtyX = anchor('Qty', 405);
  const freeX = anchor('Free', 430);
  const rateX = anchor('Rate', 484);
  const valueX = anchor('Value', 562);
  const dateX = headerRow
    ? rows.find((row) => row.pageNumber === headerRow.pageNumber && row.items.some((i) => i.text === 'Bill' ))
        ?.items.find((i) => i.text === 'Bill')?.x ?? 74
    : 74;
  // Numbers are right-aligned, so classify by their centre, not their left edge.
  const centre = (item) => item.x + (item.text.length * 5.56) / 2;
  const qtyFreeSplit = (qtyX + freeX) / 2 + 10;
  const freeRateSplit = (freeX + rateX) / 2 + 10;
  const rateValueSplit = (rateX + valueX) / 2 + 10;
  const numberPattern = /^-?[\d,]+(?:\.\d+)?-?$/;
  const toNumber = (text) => {
    const negative = text.startsWith('-') || text.endsWith('-');
    const value = Number(text.replace(/[,-]/g, ''));
    return Number.isFinite(value) ? (negative ? -value : value) : null;
  };
  const money = (value) => Math.round(value * 100) / 100;

  const resolveDate = (text) => {
    const match = text.match(/^(\d{2})\/(\d{2})(?:\/(\d{2,4}))?$/);
    if (!match) return null;
    const day = Number(match[1]);
    const month = Number(match[2]);
    const explicit = match[3] ? Number(match[3]) : null;
    const candidates = explicit !== null
      ? [explicit < 100 ? 2000 + explicit : explicit]
      : [Number(periodStart.slice(0, 4)), Number(periodEnd.slice(0, 4))];
    for (const year of candidates) {
      const date = new Date(Date.UTC(year, month - 1, day));
      if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) continue;
      const iso = date.toISOString().slice(0, 10);
      if (explicit !== null || (iso >= periodStart && iso <= periodEnd)) return iso;
    }
    return null;
  };

  const records = [];
  const sourcePages = [null];
  let currentCustomer = '';
  let currentHeadquarters = '';
  let customerSum = 0;
  let headquartersSum = 0;
  let grandSum = 0;
  let printedReportTotal = null;
  let tableHeaderSeen = false;
  let lastPage = null;
  const normalizeKey = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
  const lastNumber = (row) => {
    const item = [...row.items].reverse().find((candidate) => numberPattern.test(candidate.text));
    return item ? toNumber(item.text) : null;
  };

  for (let index = reportHeaderIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.pageNumber !== lastPage) {
      lastPage = row.pageNumber;
      tableHeaderSeen = false;
    }
    const text = rowText(row);
    if (row === headerRow || (!tableHeaderSeen && /^(Bill|Date|Product|Name|Packing)\b/.test(text) && /\bQty\b/.test(text))) {
      tableHeaderSeen = true;
      continue;
    }
    if (/Itemwise-Billwise/i.test(text)) continue;
    if (!tableHeaderSeen) continue;
    if (/^Date$/i.test(text)) continue;

    const totalMatch = text.match(/^Total for\s+(.+?)\s+-?[\d,]+(?:\.\d+)?$/i);
    if (totalMatch || /^Total for\b/i.test(text)) {
      const name = totalMatch ? totalMatch[1] : text.replace(/^Total for\s+/i, '');
      const printed = lastNumber(row);
      if (normalizeKey(name) === normalizeKey(currentCustomer) && currentCustomer) {
        if (printed !== null && Math.abs(money(customerSum) - printed) > 0.01) {
          throw new Error(
            `Customer ${currentCustomer}: parsed ${money(customerSum)} but the report prints ${printed}.`
          );
        }
        customerSum = 0;
        currentCustomer = '';
      } else if (normalizeKey(name) === normalizeKey(currentHeadquarters)) {
        if (printed !== null && Math.abs(money(headquartersSum) - printed) > 0.01) {
          throw new Error(
            `Headquarters ${currentHeadquarters}: parsed ${money(headquartersSum)} but the report prints ${printed}.`
          );
        }
        headquartersSum = 0;
        currentHeadquarters = '';
      }
      continue;
    }
    if (/^Grand Total\b/i.test(text)) {
      printedReportTotal = lastNumber(row);
      continue;
    }
    if (/^(Continued|Generated at|Page\b)/i.test(text)) continue;

    const dateItem = row.items.find((item) =>
      item.x > 20 && item.x < productX - 5 && /^\d{2}\/\d{2}(?:\/\d{2,4})?$/.test(item.text)
    );
    if (!dateItem) {
      const leftmost = Math.min(...row.items.map((item) => item.x));
      const heading = displayText(row.items.filter((item) => item.x < batchX - 20));
      if (!heading) continue;
      if (leftmost < 32) {
        currentHeadquarters = heading;
        headquartersSum = 0;
      } else {
        currentCustomer = heading;
        customerSum = 0;
      }
      continue;
    }

    const rowLabel = `PDF row ${records.length + 1} (${text.slice(0, 80)})`;
    if (!currentCustomer) throw new Error(`No customer heading found before ${rowLabel}.`);
    const billNumber = displayText(row.items.filter((item) => item.x < dateItem.x - 5)) || null;
    const productName = displayText(row.items.filter((item) => item.x >= productX - 5 && item.x < packingX - 5));
    const pack = displayText(row.items.filter((item) => item.x >= packingX - 5 && item.x < batchX - 5)) || null;
    const batchNumber = displayText(row.items.filter((item) => item.x >= batchX - 5 && item.x < qtyX - 12)) || null;
    const numeric = row.items.filter((item) => item.x >= qtyX - 12 && numberPattern.test(item.text));
    let quantity = null;
    let schemeQuantity = null;
    let rate = null;
    let amount = null;
    for (const item of numeric) {
      const value = toNumber(item.text);
      const middle = centre(item);
      if (middle < qtyFreeSplit) quantity = value;
      else if (middle < freeRateSplit) schemeQuantity = value;
      else if (middle < rateValueSplit) rate = value;
      else amount = value;
    }
    const voucherDate = resolveDate(dateItem.text);
    if (!productName || !voucherDate || quantity === null || amount === null) {
      throw new Error(`Could not read product, date, quantity or value on ${rowLabel}.`);
    }
    records.push([
      currentCustomer, productName, companyName, voucherDate, billNumber, null, pack, batchNumber,
      quantity, schemeQuantity ?? 0, rate, amount, null
    ]);
    sourcePages.push(row.pageNumber);
    customerSum += amount;
    headquartersSum += amount;
    grandSum += amount;
  }

  if (!records.length) {
    throw new Error('The Itemwise-Billwise report has no readable bill rows.');
  }
  if (printedReportTotal !== null && Math.abs(money(grandSum) - printedReportTotal) > 0.01) {
    throw new Error(`Parsed total ${money(grandSum)} does not match the printed Grand Total ${printedReportTotal}.`);
  }
  const sheets = buildPartyWiseReportSheet(records, {
    reportPeriodStart: periodStart,
    reportPeriodEnd: periodEnd,
    printedReportTotal,
    sourcePages
  });
  return extractTabularRows(
    sheets,
    buildMappingOptions(sheets),
    crypto.createHash('sha256').update(buffer).digest('hex')
  );
}

function productCustomerWisePdfReport(rows, buffer) {
  const rowText = (row) => displayText(row.items);
  if (!rows.some((row) => /Product-wise,\s*customer-wise sale\/DC details/i.test(rowText(row)))) {
    return null;
  }

  const allText = rows.map(rowText).join('\n');
  const periodMatch = allText.match(/(\d{2}-\d{2}-\d{2,4})\s+to\s+(\d{2}-\d{2}-\d{2,4})/i);
  const records = [];
  const sourcePages = [null];
  let currentProduct = '';
  let currentCompany = null;
  let printedReportTotal = null;

  for (const row of rows) {
    const text = rowText(row);
    if (row.items.some((item) => item.text === 'Totals:')) {
      const amountItem = [...row.items].reverse().find((item) => item.x >= 500);
      if (amountItem) printedReportTotal = parseNumber(amountItem.text.replace(/,/g, ''));
      continue;
    }

    const dateItem = row.items.find((item) =>
      item.x >= 185 && item.x < 255 && DATE_PATTERN.test(item.text)
    );
    const voucherItem = row.items.find((item) => item.x >= 255 && item.x < 350);
    if (!dateItem || !voucherItem) {
      const companyItem = row.items.find((item) =>
        item.x >= 166 && item.x < 190 && /^[A-Z]{2,6}$/i.test(item.text)
      );
      if (companyItem) {
        currentProduct = displayText(row.items.filter((item) => item.x < 166));
        currentCompany = companyItem.text;
      }
      continue;
    }

    const valueAt = (start, end = Infinity) => {
      const item = row.items.find((candidate) =>
        candidate.x >= start && candidate.x < end && /^-?[\d,.]+$/.test(candidate.text)
      );
      if (!item) return null;
      return parseNumber(item.text.replace(/,/g, ''));
    };
    const customerName = displayText(row.items.filter((item) => item.x < 166));
    const quantity = valueAt(350, 390);
    const schemeQuantity = valueAt(390, 448);
    const amount = valueAt(520);
    const voucherDate = parseDate(dateItem.text);
    records.push([
      customerName,
      currentProduct,
      currentCompany,
      voucherDate,
      voucherItem.text,
      null,
      null,
      null,
      quantity,
      schemeQuantity,
      null,
      amount,
      null
    ]);
    sourcePages.push(row.pageNumber);
  }

  if (!records.length) {
    throw new Error('The product-wise customer report uses an unsupported or incomplete column layout.');
  }
  const sheets = buildPartyWiseReportSheet(records, {
    reportPeriodStart: periodMatch ? parseDate(periodMatch[1]) : null,
    reportPeriodEnd: periodMatch ? parseDate(periodMatch[2]) : null,
    printedReportTotal,
    sourcePages
  });
  return extractTabularRows(
    sheets,
    buildMappingOptions(sheets),
    crypto.createHash('sha256').update(buffer).digest('hex')
  );
}

function wrappedCustomerProductPdfReport(rows, buffer, tableHeaderIndex) {
  const headerRows = rows.slice(Math.max(0, tableHeaderIndex - 3), tableHeaderIndex + 4);
  const headerItems = headerRows.flatMap((row) => row.items);
  const findHeaderX = (pattern) => headerItems.find((item) => pattern.test(item.text))?.x;
  const particularsX = findHeaderX(/^Particulars$/i);
  const companyX = findHeaderX(/^Com(?:pany)?$/i);
  const dateX = findHeaderX(/^Vch\s+dat/i) ??
    headerItems.find((item) => item.text === 'Vch' && item.x < (findHeaderX(/^Vch\s+no/i) ?? Infinity))?.x;
  const voucherX = findHeaderX(/^Vch\s+no/i);
  const quantityX = findHeaderX(/^Qty$/i);
  const schemeColumns = headerItems
    .filter((item) => /^Scm(?:\s|$)/i.test(item.text))
    .map((item) => item.x)
    .sort((left, right) => left - right);
  const amountX = findHeaderX(/^Amount$/i);
  const rateX = headerItems
    .filter((item) => /^(?:Sale(?:\s+rate)?|rate)$/i.test(item.text) && item.x < amountX)
    .map((item) => item.x)
    .sort((left, right) => left - right)[0];

  if ([particularsX, companyX, dateX, voucherX, quantityX, schemeColumns[0], amountX, rateX]
    .some((value) => value === undefined)) {
    throw new Error('The customer-wise product report has incomplete column headings.');
  }

  const nextColumn = (position, columns) =>
    columns.filter((column) => column > position).sort((left, right) => left - right)[0] ?? Infinity;
  const columnStarts = [
    companyX, dateX, voucherX, quantityX, ...schemeColumns, rateX, amountX
  ].sort((left, right) => left - right);
  const cellTextAt = (row, start, end) => row
    ? displayText(row.items.filter((item) => item.x >= start && item.x < end))
    : '';
  const numberAt = (row, start, end) => {
    if (!row) return null;
    const item = row.items.find((candidate) =>
      candidate.x >= start && candidate.x < end && /^-?[\d,.]+$/.test(candidate.text)
    );
    return item ? parseNumber(item.text.replace(/,/g, '')) : null;
  };
  const records = [];
  const sourcePages = [null];
  const particularsSplit = (particularsX + companyX) / 2;
  const periodMatch = rows.map((row) => displayText(row.items)).join('\n')
    .match(/(\d{2}-\d{2}-\d{2,4})\s+to\s+(\d{2}-\d{2}-\d{2,4})/i);
  let currentCustomerParts = [];
  let inCustomerDetails = false;
  let printedReportTotal = null;

  for (let index = tableHeaderIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row.items.some((item) => item.text === 'Totals:')) {
      const amountItem = [...row.items].reverse().find((item) => item.x >= amountX - 10);
      if (amountItem) printedReportTotal = parseNumber(amountItem.text.replace(/,/g, ''));
      continue;
    }

    const company = cellTextAt(row, companyX, dateX);
    const productItems = row.items.filter((item) =>
      item.x >= particularsX && item.x < companyX && !/^-?[\d,.]+$/.test(item.text)
    );
    const previous = rows[index - 1]?.pageNumber === row.pageNumber ? rows[index - 1] : null;
    const next = rows[index + 1]?.pageNumber === row.pageNumber ? rows[index + 1] : null;
    const directDate = cellTextAt(row, dateX, voucherX);
    const dateText = directDate || [
      cellTextAt(previous, dateX, voucherX),
      cellTextAt(next, dateX, voucherX)
    ].join('');
    const directVoucher = cellTextAt(row, voucherX, quantityX);
    const voucherNumber = directVoucher || [
      cellTextAt(previous, voucherX, quantityX),
      cellTextAt(next, voucherX, quantityX)
    ].join('');
    const quantity = numberAt(row, quantityX - 5, nextColumn(quantityX, columnStarts));
    const amount = numberAt(row, amountX - 10, Infinity);
    const hasVoucherContext = Boolean(dateText && voucherNumber);
    const isDetailRow = Boolean(
      company && productItems.length && (quantity !== null || amount !== null || hasVoucherContext)
    );

    if (!isDetailRow) {
      const customerText = displayText(row.items.filter((item) =>
        item.x >= particularsX && item.x < particularsSplit &&
        !/^-?[\d,.]+$/.test(item.text)
      ));
      if (customerText && !/^(?:Page\s+No\.?|Grand\s+Total|Total)$/i.test(customerText)) {
        if (inCustomerDetails) currentCustomerParts = [];
        currentCustomerParts.push(customerText);
        inCustomerDetails = false;
      }
      continue;
    }

    const productName = displayText(productItems.filter((item) => item.x < particularsSplit));
    const pack = displayText(productItems.filter((item) => item.x >= particularsSplit)) || null;
    const schemeQuantityX = schemeColumns[0];
    const schemeDiscountX = schemeColumns[1];
    const voucherDate = parseDate(dateText.replace(/\s+/g, ''));
    records.push([
      currentCustomerParts.join(' ').trim(),
      productName,
      company,
      voucherDate,
      voucherNumber.replace(/\s+/g, '') || null,
      null,
      pack,
      null,
      quantity,
      numberAt(row, schemeQuantityX - 5, nextColumn(schemeQuantityX, columnStarts)),
      numberAt(row, rateX - 15, amountX - 10),
      amount,
      null
    ]);
    sourcePages.push(row.pageNumber);
    inCustomerDetails = true;
  }

  if (!records.length) {
    throw new Error('The customer-wise product report uses an unsupported or incomplete column layout.');
  }
  const sheets = buildPartyWiseReportSheet(records, {
    reportPeriodStart: periodMatch ? parseDate(periodMatch[1]) : null,
    reportPeriodEnd: periodMatch ? parseDate(periodMatch[2]) : null,
    printedReportTotal,
    sourcePages
  });
  return extractTabularRows(
    sheets,
    buildMappingOptions(sheets),
    crypto.createHash('sha256').update(buffer).digest('hex')
  );
}

function customerProductPdfReport(rows, buffer) {
  const rowText = (row) => displayText(row.items);
  if (!rows.some((row) => /Customer-wise,\s*product-wise sale\/DC details/i.test(rowText(row)))) {
    return null;
  }

  const tableHeaderIndex = rows.findIndex((row) => rowText(row).includes('Particulars'));
  if (tableHeaderIndex < 0) {
    throw new Error('The customer-wise product report has no column headings.');
  }
  const headerRows = rows.slice(Math.max(0, tableHeaderIndex - 3), tableHeaderIndex + 4);
  const companyX = headerRows
    .flatMap((row) => row.items)
    .find((item) => /^Com(?:pany)?$/i.test(item.text))?.x;
  if (companyX !== undefined && companyX >= 250) {
    return wrappedCustomerProductPdfReport(rows, buffer, tableHeaderIndex);
  }

  const allText = rows.map(rowText).join('\n');
  const periodMatch = allText.match(/(\d{2}-\d{2}-\d{2,4})\s+to\s+(\d{2}-\d{2}-\d{2,4})/i);
  const records = [];
  const sourcePages = [null];
  let currentCustomer = '';
  let printedReportTotal = null;

  for (let index = tableHeaderIndex; index < rows.length; index += 1) {
    const row = rows[index];
    const text = rowText(row);
    if (text.includes('Particulars')) {
      continue;
    }
    if (row.items.some((item) => item.text === 'Totals:')) {
      const amountItem = [...row.items].reverse().find((item) => item.x >= 700);
      if (amountItem) printedReportTotal = parseNumber(amountItem.text.replace(/,/g, ''));
      continue;
    }

    const dateItem = row.items.find((item) =>
      item.x >= 185 && item.x < 235 && DATE_PATTERN.test(item.text)
    );
    const voucherItem = row.items.find((item) => item.x >= 230 && item.x < 304);
    const leftText = displayText(row.items.filter((item) => item.x < 166));
    if (!dateItem || !voucherItem) {
      if (leftText && !/^(?:Page\s+No\.?|Grand\s+Total|Total)$/i.test(leftText)) {
        currentCustomer = leftText;
      }
      continue;
    }

    const valueAt = (start, end = Infinity) => {
      const item = row.items.find((candidate) =>
        candidate.x >= start && candidate.x < end && /^-?[\d,.]+$/.test(candidate.text)
      );
      if (!item) return null;
      return parseNumber(item.text.replace(/,/g, ''));
    };
    const productName = displayText(row.items.filter((item) => item.x < 130));
    const pack = displayText(row.items.filter((item) => item.x >= 130 && item.x < 163)) || null;
    const company = row.items.find((item) => item.x >= 163 && item.x < 185)?.text || null;
    const voucherDate = parseDate(dateItem.text);
    records.push([
      currentCustomer,
      productName,
      company,
      voucherDate,
      voucherItem.text,
      null,
      pack,
      row.items.find((item) => item.x >= 426 && item.x < 499)?.text || null,
      valueAt(300, 350),
      valueAt(350, 410),
      valueAt(670, 740),
      valueAt(740),
      valueAt(638, 676)
    ]);
    sourcePages.push(row.pageNumber);
  }

  if (!records.length) {
    throw new Error('The customer-wise product report uses an unsupported or incomplete column layout.');
  }
  const sheets = buildPartyWiseReportSheet(records, {
    reportPeriodStart: periodMatch ? parseDate(periodMatch[1]) : null,
    reportPeriodEnd: periodMatch ? parseDate(periodMatch[2]) : null,
    printedReportTotal,
    sourcePages
  });
  return extractTabularRows(
    sheets,
    buildMappingOptions(sheets),
    crypto.createHash('sha256').update(buffer).digest('hex')
  );
}

async function extractPdf(buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({
    data: new Uint8Array(buffer),
    disableWorker: true,
    standardFontDataUrl
  });
  const document = await task.promise;

  try {
    const pages = [];
    const allText = [];
    const positionedRows = [];
    let printedReportTotal = null;
    let customerName = '';
    let sourceRowNumber = 0;

    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const rows = groupItemsIntoRows(content.items);
      let tableHeaderSeen = false;

      for (const row of rows) {
        positionedRows.push({ pageNumber, ...row });
        const rowText = displayText(row.items);
        allText.push(rowText);

        if (row.items.some((item) => item.text === 'Totals:')) {
          const amountItem = [...row.items].reverse().find((item) => item.x >= 500);
          if (amountItem) printedReportTotal = parseNumber(amountItem.text);
          continue;
        }
        if (row.items.some((item) => item.text === 'Particulars')) {
          tableHeaderSeen = true;
          continue;
        }
        if (!tableHeaderSeen || /^(Continued|Generated at)/i.test(rowText)) continue;

        const dateItem = row.items.find((item) => item.x >= 185 && item.x < 255 && DATE_PATTERN.test(item.text));
        const voucherItem = row.items.find((item) =>
          item.x >= 255 && item.x < 350 && /^(SO|SCN\/)/i.test(item.text)
        );
        const companyItem = row.items.find((item) =>
          item.x >= 166 && item.x < 190 && /^[A-Z]{2,6}$/i.test(item.text)
        );
        const hasProductText = row.items.some((item) => item.x >= 20 && item.x < 166);
        if (dateItem || voucherItem || (companyItem && hasProductText)) {
          sourceRowNumber += 1;
          pages.push(parseDetailRow(row, pageNumber, customerName, sourceRowNumber));
          continue;
        }

        if (looksLikeCustomerHeading(row)) {
          customerName = displayText(row.items.filter((item) => item.x < 166));
        }
      }
    }

    const reportExtraction = partyWisePdfReport(positionedRows, buffer) ||
      itemwiseBillwisePdfReport(positionedRows, buffer) ||
      productCustomerWisePdfReport(positionedRows, buffer) ||
      customerProductPdfReport(positionedRows, buffer);
    if (reportExtraction) {
      return { ...reportExtraction, pageCount: document.numPages, fileSha256: crypto.createHash('sha256').update(buffer).digest('hex') };
    }

    const allTextJoined = allText.join('\n');
    const periodMatch = allTextJoined.match(/(\d{2}-\d{2}-\d{2,4})\s+to\s+(\d{2}-\d{2}-\d{2,4})/i);
    const periodStart = periodMatch ? parseDate(periodMatch[1]) : null;
    const periodEnd = periodMatch ? parseDate(periodMatch[2]) : null;
    const validRowCount = pages.filter((row) => row.errors.length === 0).length;
    const parsedAmountTotal = Number(
      pages.reduce((sum, row) => sum + (row.amount === null ? 0 : row.amount), 0).toFixed(2)
    );

    return {
      pageCount: document.numPages,
      reportPeriodStart: periodStart,
      reportPeriodEnd: periodEnd,
      printedReportTotal,
      parsedAmountTotal,
      reconciliationDifference: printedReportTotal === null
        ? null
        : Number((parsedAmountTotal - printedReportTotal).toFixed(2)),
      rows: pages,
      parsedRowCount: pages.length,
      validRowCount,
      invalidRowCount: pages.length - validRowCount,
      fileSha256: crypto.createHash('sha256').update(buffer).digest('hex')
    };
  } finally {
    await document.destroy();
  }
}

module.exports = { extractPdf };



