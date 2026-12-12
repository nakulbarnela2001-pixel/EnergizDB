const crypto = require('node:crypto');

const DATE_PATTERN = /^\d{2}-\d{2}-\d{2,4}$/;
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
  if (!voucherDate) warnings.push(dateText ? `Invalid voucher date "${dateText}".` : 'Voucher date is missing.');
  if (!voucherNumber) warnings.push('Voucher number is missing.');
  if (!company) warnings.push('Company code is missing.');
  if (values.quantity === null) warnings.push('Quantity is missing.');
  if (values.amount === null) warnings.push('Amount is missing.');

  if (values.quantity !== null && values.amount !== null) {
    if (values.quantity < 0 && values.amount > 0) {
      warnings.push('Negative quantity has a positive amount; verify the source row.');
    } else if (values.quantity > 0 && values.amount < 0) {
      warnings.push('Positive quantity has a negative amount; verify the source row.');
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
      item.text === 'Totals:'
    );
}

async function extractPdf(buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(buffer), disableWorker: true });
  const document = await task.promise;

  try {
    if (document.numPages > 100) {
      throw new Error('The PDF exceeds the 100-page import limit.');
    }

    const pages = [];
    const allText = [];
    let printedReportTotal = null;
    let customerName = '';
    let sourceRowNumber = 0;

    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      const content = await page.getTextContent();
      const rows = groupItemsIntoRows(content.items);
      let tableHeaderSeen = false;

      for (const row of rows) {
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
