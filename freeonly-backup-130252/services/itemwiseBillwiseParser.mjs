// itemwiseBillwiseParser.js
// Parser for the "Itemwise-Billwise" stockist statement layout, e.g.
//   MANOJ MEDICAL & GEN STORES ... Itemwise-Billwise : ENERGIZE PHARMACEUTICLAS PVT L : 01/01/2026 To 31/01/2026
//
// Layout of the body (one line each):
//   LATUR                                   <- headquarters heading (appears once, before the first customer)
//   AROGYA AMRUT MEDICAL & GEN.STORES       <- customer heading
//   RMM20018 22/01 FLAMIZ-ACE 10 S CUM01AGA 10 2 107.14 1071.40   <- bill row
//   Total for AROGYA AMRUT MEDICAL & GEN.STORES 4,545.45          <- customer total
//   ...
//   LATUR 126344.72                         <- headquarters total
//   Grand Total 126,344.72
//
// Key rules:
//  * A customer stays "open" across page breaks until its "Total for ..." line, so a
//    customer heading on page 1 and its total on page 2 is fine.
//  * Qty and Free are optional: "... BATCH 10 2 rate value" or "... BATCH 9 rate value".
//    The split is decided by checking qty * rate == value.
//  * Every customer, the HQ and the grand total are reconciled against the printed totals.

// ---------- 1. Optional helper: pdf.js text items -> lines ----------
// If your app already turns the PDF into text lines, skip this and call parseItemwiseBillwise(lines).
export function groupItemsIntoLines(items, yTolerance = 2) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) <= yTolerance);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({ x, str: it.str });
  }
  rows.sort((a, b) => b.y - a.y); // top to bottom
  return rows.map((r) =>
    r.parts
      .sort((a, b) => a.x - b.x)
      .map((p) => p.str)
      .join(' ')
  );
}

// pagesOfLines: string[][]  (one array of lines per page)  or a flat string[]
export function normalizeLines(input) {
  const flat = Array.isArray(input[0]) ? input.flat() : input;
  return flat.map((l) => String(l).replace(/\s+/g, ' ').trim()).filter(Boolean);
}

// ---------- 2. Layout detection ----------
export function isItemwiseBillwise(input) {
  return normalizeLines(input).some((l) => /^Itemwise-Billwise\s*:/i.test(l));
}

// ---------- 3. Helpers ----------
const MONEY = /^\d{1,3}(?:,\d{3})*\.\d{2}$|^\d+\.\d{2}$/;
const toNum = (s) => Number(String(s).replace(/,/g, ''));
const round2 = (n) => Math.round(n * 100) / 100;
const close = (a, b, tol = 0.06) => Math.abs(a - b) <= tol;
const normName = (s) => s.replace(/\s+/g, ' ').trim().toUpperCase();

const RE_ITEMWISE =
  /^Itemwise-Billwise\s*:\s*(.+?)\s*:\s*(\d{2})\/(\d{2})\/(\d{4})\s*To\s*(\d{2})\/(\d{2})\/(\d{4})(?:\s*Page\s*:\s*(\d+))?/i;
const RE_ROW = /^([A-Z]{2,6}\d{3,})\s+(\d{2})\/(\d{2})\s+(.+)$/;
const RE_TOTAL_FOR = /^Total for\s+(.+?)\s+(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})$/i;
const RE_GRAND = /^Grand Total\s+(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})$/i;
const RE_HQ_TOTAL = /^(.+?)\s+(\d{1,3}(?:,\d{3})*\.\d{2}|\d+\.\d{2})$/;
const RE_HEADER_START = /^Bill No\./i;
const RE_HEADER_END = /Product Name\s+Packing/i;
const RE_NOISE = /^(Date|Bill|Bill Date)$/i;

function isoDate(dd, mm, period) {
  // pick the year that puts the date inside the statement period (handles Dec -> Jan statements)
  for (const y of [period.start.y, period.end.y]) {
    const d = new Date(Date.UTC(y, Number(mm) - 1, Number(dd)));
    const t = d.getTime();
    if (t >= period.start.t && t <= period.end.t) return d.toISOString().slice(0, 10);
  }
  return `${period.end.y}-${mm}-${dd}`;
}

// "FLAMIZ-ACE 10 S CUM01AGA 10 2 107.14 1071.40"  ->  { product, batch, qty, free, rate, value }
function parseRowBody(body) {
  const t = body.split(' ');
  if (t.length < 4) return null;
  const valueTok = t.pop();
  const rateTok = t.pop();
  if (!MONEY.test(valueTok) || !MONEY.test(rateTok)) return null;
  const value = toNum(valueTok);
  const rate = toNum(rateTok);

  // up to two trailing integers: [qty, free] or [qty]
  const ints = [];
  while (ints.length < 2 && t.length > 2 && /^\d+$/.test(t[t.length - 1])) ints.unshift(t.pop());
  if (!ints.length) return null;

  const candidates = [];
  if (ints.length === 2) {
    candidates.push({ qty: Number(ints[0]), free: Number(ints[1]), restBack: [] });
    candidates.push({ qty: Number(ints[1]), free: 0, restBack: [ints[0]] }); // first int was part of the batch
  } else {
    candidates.push({ qty: Number(ints[0]), free: 0, restBack: [] });
  }
  let pick = candidates.find((c) => close(c.qty * rate, value));
  let valid = !!pick;
  if (!pick) pick = candidates[0];

  const rest = t.concat(pick.restBack);
  if (rest.length < 2) return null;
  const batch = rest.pop();
  const product = rest.join(' ');
  return { product, batch, qty: pick.qty, free: pick.free, rate, value, qtyRateOk: valid };
}

// ---------- 4. Main parser ----------
export function parseItemwiseBillwise(input) {
  const lines = normalizeLines(input);
  const warnings = [];
  const errors = [];

  // --- header info + which lines belong to page headers ---
  const skip = new Set();
  let supplier = null;
  let stockist = null;
  let stockistAddress = null;
  let period = null;
  let pageCount = 0;

  lines.forEach((l, i) => {
    const m = l.match(RE_ITEMWISE);
    if (!m) return;
    pageCount += 1;
    skip.add(i);
    skip.add(i - 1); // address line
    skip.add(i - 2); // stockist name line
    if (!period) {
      supplier = m[1].trim();
      stockist = lines[i - 2] || null;
      stockistAddress = lines[i - 1] || null;
      const start = { y: +m[4], t: Date.UTC(+m[4], +m[3] - 1, +m[2]) };
      const end = { y: +m[7], t: Date.UTC(+m[7], +m[6] - 1, +m[5]) };
      period = { start, end };
    }
  });

  if (!period) {
    return {
      ok: false,
      errors: ['This is not an "Itemwise-Billwise" statement: header line with the period was not found.'],
      warnings,
      rows: [],
      customers: [],
    };
  }

  // --- body ---
  const rows = [];
  const customers = []; // { name, rows:[], statedTotal, computedTotal, totalOk }
  const pending = []; // heading lines seen while no customer is open
  let current = null;
  let headquarters = null;
  let hqTotal = null;
  let grandTotal = null;
  let inHeader = false;
  let page = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (RE_ITEMWISE.test(line)) {
      const pm = line.match(RE_ITEMWISE);
      if (pm[8]) page = Number(pm[8]);
    }
    if (skip.has(i)) continue;

    // page header block
    if (RE_HEADER_START.test(line)) {
      inHeader = !RE_HEADER_END.test(line);
      continue;
    }
    if (inHeader) {
      if (RE_HEADER_END.test(line)) inHeader = false;
      continue;
    }
    if (RE_HEADER_END.test(line) || RE_NOISE.test(line)) continue;

    // grand total
    let m = line.match(RE_GRAND);
    if (m) {
      grandTotal = toNum(m[1]);
      continue;
    }

    // customer total
    m = line.match(RE_TOTAL_FOR);
    if (m) {
      const name = m[1];
      const stated = toNum(m[2]);
      if (!current) {
        warnings.push(`"Total for ${name}" found but no open customer (line ${i + 1}).`);
        continue;
      }
      if (normName(name) !== normName(current.name)) {
        warnings.push(`Customer heading "${current.name}" does not match total line "${name}".`);
      }
      current.statedTotal = stated;
      current.computedTotal = round2(current.rows.reduce((s, r) => s + r.value, 0));
      current.totalOk = close(current.statedTotal, current.computedTotal);
      if (!current.totalOk) {
        errors.push(
          `Total mismatch for ${current.name}: printed ${stated}, rows add up to ${current.computedTotal}. A row may be missing or mis-read.`
        );
      }
      current = null;
      continue;
    }

    // bill row
    m = line.match(RE_ROW);
    if (m) {
      if (!current) {
        const heading = pending.pop();
        if (!heading) {
          errors.push(
            `No customer heading found before row ${rows.length + 1} (${line}). Page ${page}.`
          );
          continue;
        }
        if (pending.length && !headquarters) headquarters = pending[0];
        pending.length = 0;
        current = { name: heading, rows: [], statedTotal: null, computedTotal: null, totalOk: null };
        customers.push(current);
      }
      const parsed = parseRowBody(m[4]);
      if (!parsed) {
        errors.push(`Could not read row: ${line}`);
        continue;
      }
      if (!parsed.qtyRateOk) warnings.push(`qty x rate does not equal value on: ${line}`);
      if (!/\d/.test(parsed.batch)) warnings.push(`Batch looks wrong ("${parsed.batch}") on: ${line}`);
      const row = {
        stockist,
        supplier,
        headquarters: null, // filled after the loop
        customer: current.name,
        billNo: m[1],
        billDate: isoDate(m[2], m[3], period),
        product: parsed.product,
        batch: parsed.batch,
        qty: parsed.qty,
        free: parsed.free,
        rate: parsed.rate,
        value: parsed.value,
        page,
      };
      current.rows.push(row);
      rows.push(row);
      continue;
    }

    // headquarters total line:  "LATUR 126344.72"
    m = line.match(RE_HQ_TOTAL);
    if (m && !current && pending.length === 0) {
      headquarters = m[1].trim();
      hqTotal = toNum(m[2]);
      continue;
    }

    // otherwise it is a heading (headquarters or customer)
    if (current) {
      warnings.push(`Unrecognised line inside ${current.name}: "${line}"`);
    } else {
      pending.push(line);
    }
  }

  if (current) errors.push(`Customer "${current.name}" has no "Total for" line. The file may be cut off.`);

  // --- reconciliation ---
  const rowsTotal = round2(rows.reduce((s, r) => s + r.value, 0));
  const hqOk = hqTotal == null ? null : close(hqTotal, rowsTotal);
  const grandOk = grandTotal == null ? null : close(grandTotal, rowsTotal);
  if (hqOk === false) errors.push(`Headquarters total ${hqTotal} does not match rows total ${rowsTotal}.`);
  if (grandOk === false) errors.push(`Grand total ${grandTotal} does not match rows total ${rowsTotal}.`);
  if (grandTotal == null) warnings.push('Grand Total line not found. The last page may be missing.');

  for (const r of rows) r.headquarters = headquarters;

  return {
    ok: errors.length === 0 && rows.length > 0,
    meta: {
      stockist,
      stockistAddress,
      supplier,
      headquarters,
      periodStart: new Date(period.start.t).toISOString().slice(0, 10),
      periodEnd: new Date(period.end.t).toISOString().slice(0, 10),
      pages: pageCount,
    },
    rows,
    customers: customers.map((c) => ({
      name: c.name,
      rowCount: c.rows.length,
      statedTotal: c.statedTotal,
      computedTotal: c.computedTotal,
      totalOk: c.totalOk,
    })),
    checks: { rowsTotal, hqTotal, hqOk, grandTotal, grandOk },
    errors,
    warnings,
  };
}
