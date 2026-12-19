// "Itemwise-Billwise" statements (e.g. Matoshree Enterprises): area -> customer -> bill lines.
// Every line must be read as a bill line, a header, or a printed total; anything else is reported.
const money = (text) => (text === '-' ? 0 : Math.round(Number(String(text).replace(/,/g, '')) * 100));
const AMOUNT = '[\\d,]+\\.\\d\\d';
const ROW = new RegExp(`^([A-Z]{1,3})-(\\d+)\\s+(\\d\\d)\\/(\\d\\d)\\s+(.+?)\\s+(\\S+)\\s+(${AMOUNT})\\s+(${AMOUNT})\\s+(\\d+)(?:\\s+(\\d+))?\\s+(${AMOUNT}|-)$`);
// Layout with columns "Batch Qty Free Rate Value" (no MRP); Free can be blank; bill numbers like RMM03060.
const ROW_QTY_FIRST = new RegExp(`^([A-Z]{1,6}-?\\d+)\\s+(\\d\\d)\\/(\\d\\d)\\s+(.+?)\\s+(\\S+)\\s+(\\d+)(?:\\s+(\\d+))?(?:\\s+(${AMOUNT})\\s+(${AMOUNT}|-)|\\s+-)$`);
const close = (a, b) => Math.abs(a - b) <= 5;

// "BONULTRA TAB - 10T" -> product + pack; "COLLESTA SACHET 12G" likewise; otherwise no pack.
function splitPack(description, hasPackingColumn) {
  const m = description.match(/^(.+?)\s+-\s+(\d+[A-Z]*)$/i) || description.match(/^(.+?)\s+(\d+(?:\.\d+)?G)$/i) ||
    (hasPackingColumn && description.match(/^(.+?\S)\s+(\d+\s?[A-Z]{1,3})$/i));
  return m ? [m[1].trim(), m[2].replace(/\s+/g, '')] : [description, null];
}

const { parseProductWise } = require('./itemwise-product-statement');

function parseItemwise(text) {
  // Product-wise layout (no MRP/rate columns) has its own reader.
  if (/Bill No\.? ?Date Name of Customer Place Batch Qty Free Value/i.test(text.replace(/\s+/g, ' '))) return parseProductWise(text);
  const out = { rows: [], issues: [], warnings: [], warningKeys: [], status: 'needs_review', grandTotal: null };
  const lines = text.split('\n').map((line) => line.replace(/\s+/g, ' ').trim());
  const head = lines.findIndex((line) => /^Itemwise-Billwise/i.test(line));
  const period = lines[head]?.match(/^Itemwise-Billwise(?:\s+Details)?\s*:\s*(.+?)\s*:\s*(\d\d)\/(\d\d)\/(\d{4})\s+To\s+(\d\d)\/(\d\d)\/(\d{4})/i);
  if (head < 2 || !period) { out.issues.push('Statement header (name, address, period) was not found.'); return out; }
  const [, agencyName, d1, m1, y1, d2, m2, y2] = period;
  const stockistName = lines[head - 2];
  const address = lines[head - 1];
  // "ALL_ITEMS" is a report filter, not a company name: leave the company empty instead of storing it.
  out.agencyName = /^ALL[_ ]ITEMS$/i.test(agencyName) ? null : agencyName;
  out.stockist = `${stockistName}, ${address.split(',').pop().trim()}`;
  out.periodFrom = `${y1}-${m1}-${d1}`;
  out.periodTo = `${y2}-${m2}-${d2}`;

  const isoDate = (day, month) => {
    for (let year = +y1; year <= +y2; year += 1) {
      const iso = `${year}-${month}-${day}`;
      const real = new Date(`${iso}T00:00:00Z`);
      if (real.getUTCMonth() + 1 === +month && real.getUTCDate() === +day && iso >= out.periodFrom && iso <= out.periodTo) return iso;
    }
    return null;
  };

  const qtyFirst = lines.some((l) => /\bBatch Qty Free Rate Value$/i.test(l));
  const hasPackingColumn = lines.some((l) => /\bProduct Name Packing\b/i.test(l));
  const readRow = (line) => {
    if (!qtyFirst) {
      const r = line.match(ROW);
      if (!r) return null;
      const [, prefix, number, day, month, description, batch, mrp, rate, qty, free, value] = r;
      return { prefix, bill: `${prefix}-${number}`, day, month, description, batch, mrp, rate, qty, free, value };
    }
    const r = line.match(ROW_QTY_FIRST);
    if (!r) return null;
    const [, bill, day, month, description, batch, qty, free, rate, value] = r;
    return { prefix: bill.match(/^[A-Z]+/)[0], bill, day, month, description, batch, mrp: null, rate: rate ?? null, qty, free, value: value ?? '-' };
  };

  let area = null, pending = null, customer = null;
  const customerRows = new Map(), areaRows = new Map();
  const customerTotals = [], areaTotals = [];
  const sum = (rows) => rows.reduce((total, row) => total + Math.round(row.value * 100), 0);

  lines.forEach((line, index) => {
    if (!line || index === head || line === stockistName || line === address) return;
    if (/^(Bill No\. Bill|Date$|Batch (Rate|Qty)|Product Name|Itemwise-Billwise)/i.test(line)) return;
    let m;
    const parsed = readRow(line);
    if (parsed) {
      const { prefix, bill, day, month, description, batch, mrp, rate, qty, free, value } = parsed;
      const date = isoDate(day, month);
      const name = pending || customer;
      if (!name || !date) { out.issues.push(`Line ${index + 1} not understood: ${line}`); return; }
      customer = name; pending = null;
      const [product, pack] = splitPack(description, hasPackingColumn);
      const row = {
        line: index + 1, customerCode: customer, customerName: customer, area, product, pack,
        docType: prefix, docNo: bill, date, batch, mrp: mrp == null ? null : money(mrp) / 100,
        qty: +qty, freeQty: free ? +free : 0, rate: rate == null ? null : money(rate) / 100, value: money(value) / 100, discount: 0, source: line,
      };
      if (rate != null && Math.abs(row.qty * money(rate) - money(value)) > Math.max(5, row.qty / 2)) {
        out.issues.push(`Line ${index + 1}: quantity x rate does not equal value: ${line}`);
      }
      out.rows.push(row);
      if (!customerRows.has(customer)) customerRows.set(customer, []);
      customerRows.get(customer).push(row);
      const key = `${area}`;
      if (!areaRows.has(key)) areaRows.set(key, []);
      areaRows.get(key).push(row);
    } else if ((m = line.match(new RegExp(`^Total for (.+?)\\s+(${AMOUNT})$`))) && m[1] === area) {
      areaTotals.push({ name: m[1], value: money(m[2]) });
      area = null; pending = null; customer = null;
    } else if ((m = line.match(new RegExp(`^Total for (.+?)\\s+(${AMOUNT})$`)))) {
      customerTotals.push({ name: m[1], value: money(m[2]) });
      customer = null; pending = null;
    } else if ((m = line.match(new RegExp(`^Grand Total\\s+(${AMOUNT})$`)))) {
      out.grandTotal = money(m[1]) / 100;
    } else if ((m = line.match(new RegExp(`^(.+?)\\s+(${AMOUNT})$`))) && m[1] === area) {
      areaTotals.push({ name: m[1], value: money(m[2]) });
      area = null; pending = null; customer = null;
    } else if (/^[A-Z]{1,6}-?\d+\s+\d{1,2}\/\d{1,2}\b/.test(line)) {
      // Looks like a bill line but did not match any known row layout: report it, never treat it as a name.
      out.issues.push(`Line ${index + 1} not understood: ${line}`);
    } else if (/^[^\d]*$/.test(line) || /^[A-Z0-9][^]*$/.test(line) && !/\s\d+\.\d\d$/.test(line)) {
      // A text line followed by another text line is an area; the last one before bills is the customer.
      if (pending) area = pending;
      pending = line;
    } else {
      out.issues.push(`Line ${index + 1} not understood: ${line}`);
    }
  });

  const problems = [];
  const check = (label, rows, printed, key) => {
    const got = sum(rows);
    if (!close(got, printed)) problems.push({ message: `${label} value: rows ${got / 100}, printed ${printed / 100}`, key });
  };
  for (const total of customerTotals) check(`Customer ${total.name}`, customerRows.get(total.name) || [], total.value, total.name);
  for (const total of areaTotals) check(`Area ${total.name}`, areaRows.get(total.name) || [], total.value, null);
  const grandMatches = out.grandTotal !== null && close(sum(out.rows), Math.round(out.grandTotal * 100));
  if (out.grandTotal === null) out.issues.push('Grand total not found');
  else if (!grandMatches) problems.push({ message: `Grand total value: rows ${sum(out.rows) / 100}, printed ${out.grandTotal}`, key: null });

  const readIssues = out.issues.length;
  for (const problem of problems) {
    if (grandMatches) { out.warnings.push(problem.message); out.warningKeys.push(problem.key); } else out.issues.push(problem.message);
  }
  out.status = !out.rows.length || readIssues ? 'needs_review' : out.issues.length ? 'total_mismatch' : 'verified';
  return out;
}

module.exports = { parseItemwise };
