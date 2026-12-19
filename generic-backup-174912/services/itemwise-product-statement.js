// "Itemwise-Billwise" statements printed product by product (Matoshree Enterprises, Mar 2026):
// product heading -> bill lines (bill, date, customer+place, batch, qty, free, value) -> "Total for" line.
// Every line becomes a sale, a stock adjustment, a printed total, or an error. Nothing is guessed.
// Matoshree Enterprises "Itemwise-Billwise" layout (product-wise, bill lines under each product).
// Input: lines of text from the PDF reader. Wrapped rows are re-joined here.
// Nothing is guessed: every line ends up as a row, an adjustment, a total, or an error.

const NUM = '(?:-|\\d[\\d,]*(?:\\.\\d+)?)';
const TAIL = new RegExp(`^(.*?)\\s+(${NUM})\\s+(${NUM})\\s+(${NUM})\\s*$`);
const BILL = /^([A-Z]{1,3}-\d{3,})\s+(\d{2})\/(\d{2})\s+(.*)$/;
const PERIOD = /(\d{2})\/(\d{2})\/(\d{4})\s+To\s+(\d{2})\/(\d{2})\/(\d{4})/i;
const BATCH_SHAPE = /(CUM\d{2}[A-Z]{3}|[A-Z]{2}-\d{6}[A-Z]?|FGP\d{5}|FTB\d{5,6}|PZ\d{2}[A-Z]{2}\d{2})$/;
const ADJUST = /^STOCK ADJUSTMENT\b/i;
const TOL = 0.005; // printed PDF totals are exact sums of 2-decimal values

const n = (s) => (s === '-' ? 0 : Number(String(s).replace(/,/g, '')));
const r2 = (x) => Math.round(x * 100) / 100;

function splitBatch(text) {
  // Batch can sit at the end, glued to the place ("LATURCUM02ADA"), or in the middle
  // when the place wraps ("D.TILAK NAGARCD-250532C LATUR"). Exactly one match is required.
  const re = new RegExp(BATCH_SHAPE.source.replace('$', ''), 'g');
  const hits = [...text.matchAll(re)];
  if (hits.length === 1) {
    const h = hits[0];
    const party = (text.slice(0, h.index) + ' ' + text.slice(h.index + h[0].length)).replace(/\s+/g, ' ').trim();
    return { party, batch: h[0] };
  }
  if (hits.length === 0) {
    const m = text.match(/^(.*\s)(\S+)$/);
    if (m && m[2].length <= 10 && /\d/.test(m[2]) && /^[A-Z0-9-]+$/.test(m[2]))
      return { party: m[1].trim(), batch: m[2], unknownShape: true };
  }
  return null;
}

function parse(lines) {
  const out = { stockist: null, headquarters: null, period: null, rows: [], adjustments: [],
    productTotals: [], grandTotal: null, errors: [], warnings: [] };
  let product = null, pack = null, pending = null;
  const clean = lines.map((l) => l.replace(/\s+/g, ' ').trim());
  const head = clean.findIndex((l) => /^Itemwise-Billwise/i.test(l));
  const headerLines = new Set();
  const before = head > 0 ? clean.slice(0, head).filter(Boolean) : [];
  if (before.length >= 2) {
    out.stockist = before[before.length - 2];
    const address = before[before.length - 1];
    out.headquarters = address.split(',').pop().trim();
    headerLines.add(out.stockist); headerLines.add(address);
    out.agencyName = (clean[head].match(/^Itemwise-Billwise\s*:\s*(.+?)\s*:\s*\d\d\//i) || [])[1] || null;
  }

  const finishRecord = (rec) => {
    const t = rec.text.match(TAIL);
    if (!t) return out.errors.push(`Line ${rec.no}: row not understood: ${rec.bill} ${rec.text}`);
    const sb = splitBatch(t[1]);
    if (!sb) return out.errors.push(`Line ${rec.no}: batch not found: ${rec.bill} ${t[1]}`);
    if (sb.unknownShape) out.warnings.push(`Line ${rec.no}: unusual batch "${sb.batch}" kept as printed`);
    if (!product) return out.errors.push(`Line ${rec.no}: bill line before any product heading`);
    if (!out.period) return out.errors.push(`Line ${rec.no}: report period not found, cannot give the date a year`);
    const { start, end } = out.period;
    const iso = `${start.slice(0, 4)}-${rec.mm}-${rec.dd}`;
    let date = iso;
    // period may cross a year end: choose the year that falls inside the period
    const cands = [start.slice(0, 4), end.slice(0, 4)].map((y) => `${y}-${rec.mm}-${rec.dd}`);
    date = cands.find((d) => d >= start && d <= end);
    if (!date) return out.errors.push(`Line ${rec.no}: date ${rec.dd}/${rec.mm} is outside the period ${start} to ${end}`);
    const row = { sourceLine: rec.no, billNo: rec.bill, date, customer: sb.party, batch: sb.batch,
      product, pack, quantity: n(t[2]), freeQuantity: n(t[3]), amount: n(t[4]) };
    if (row.quantity === 0 && row.freeQuantity === 0) out.warnings.push(`Line ${rec.no}: zero quantity and zero free`);
    if (ADJUST.test(sb.party)) { row.kind = 'stock-adjustment'; out.adjustments.push(row); }
    else out.rows.push(row);
  };

  for (let i = 0; i < clean.length; i++) {
    const line = clean[i];
    if (!line) continue;
    if (pending && (BILL.test(line) || /^(Total for|Grand Total)/i.test(line) || pending.parts >= 3)) {
      // a bill line never runs into the next bill/total: report it, do not swallow what follows
      out.errors.push(`Line ${pending.no}: row not understood: ${pending.bill} ${pending.text}`);
      pending = null;
    }
    if (pending) {                       // continuation of a wrapped record
      pending.parts++;
      pending.text += ' ' + line;
      if (TAIL.test(pending.text)) { finishRecord(pending); pending = null; }
      continue;
    }
    if (/^Bill No\. Date/i.test(line)) continue;
    const per = line.match(PERIOD);
    if (per) {
      out.period = { start: `${per[3]}-${per[2]}-${per[1]}`, end: `${per[6]}-${per[5]}-${per[4]}` };
      continue;
    }
    if (headerLines.has(line)) continue; // repeated page header
    if (/^Itemwise/i.test(line)) continue;
    const g = line.match(/^Grand Total\s+(\S+)$/i);
    if (g) { out.grandTotal = n(g[1]); continue; }
    const tot = line.match(/^Total for (.*?)\s+(\d[\d.,]*|-)\s+(\d[\d.,]*|-)\s+(\d[\d.,]*|-)$/i);
    if (tot) {
      out.productTotals.push({ product: tot[1].trim(), quantity: n(tot[2]), freeQuantity: n(tot[3]), amount: n(tot[4]) });
      product = null; continue;
    }
    const b = line.match(BILL);
    if (b) {
      pending = { no: i + 1, bill: b[1], dd: b[2], mm: b[3], text: b[4], parts: 0 };
      if (TAIL.test(pending.text)) { finishRecord(pending); pending = null; }
      continue;
    }
    // product heading: "NAME ... PACK" (pack is the last token)
    if (!product && /^[A-Z0-9][A-Z0-9 .&\-+/()]*\s\S+$/.test(line) && !/\d{2}\/\d{2}/.test(line)) {
      const parts = line.split(' ');
      pack = parts.pop();
      product = parts.join(' ');
      continue;
    }
    out.errors.push(`Line ${i + 1}: not understood: ${line}`);
  }
  if (pending) out.errors.push(`Line ${pending.no}: record never ended: ${pending.bill} ${pending.text}`);
  if (!out.stockist) out.errors.push('Statement header (name, address, period) was not found');
  if (!out.period) out.errors.push('Report period (From … To …) not found');
  if (out.grandTotal === null) out.errors.push('Grand total not found');
  validate(out);
  return out;
}

function validate(out) {
  const all = [...out.rows, ...out.adjustments];
  // per-product totals
  const byProduct = {};
  for (const r of all) (byProduct[r.product + '|' + r.pack] ||= []).push(r);
  for (const pt of out.productTotals) {
    const key = Object.keys(byProduct).find((k) => k.split('|')[0] === pt.product.replace(/\s+\S+$/, '') || k.startsWith(pt.product.slice(0, pt.product.lastIndexOf(' ')) + '|'));
    const rows = key ? byProduct[key] : [];
    const q = r2(rows.reduce((s, r) => s + r.quantity, 0));
    const f = r2(rows.reduce((s, r) => s + r.freeQuantity, 0));
    const a = r2(rows.reduce((s, r) => s + r.amount, 0));
    if (Math.abs(q - pt.quantity) > 0.001 || Math.abs(f - pt.freeQuantity) > 0.001 || Math.abs(a - pt.amount) > TOL)
      out.errors.push(`Product ${pt.product}: rows ${q}/${f}/${a}, printed ${pt.quantity}/${pt.freeQuantity}/${pt.amount}`);
  }
  const productsSeen = new Set(all.map((r) => r.product + '|' + r.pack));
  if (productsSeen.size !== out.productTotals.length)
    out.errors.push(`Product count: ${productsSeen.size} headings with rows, ${out.productTotals.length} printed totals`);
  const total = r2(all.reduce((s, r) => s + r.amount, 0));
  out.rowsTotal = total;
  if (out.grandTotal !== null && Math.abs(total - out.grandTotal) > TOL)
    out.errors.push(`Grand total: rows ${total}, printed ${out.grandTotal}`);
  const dup = {};
  for (const r of all) { const k = [r.billNo, r.customer, r.product, r.batch, r.quantity, r.freeQuantity, r.amount].join('|'); (dup[k] ||= []).push(r.sourceLine); }
  for (const [k, v] of Object.entries(dup)) if (v.length > 1) out.warnings.push(`Repeated line (kept): ${k.replace(/\|/g, ' ')} at lines ${v.join(', ')}`);
  if (out.adjustments.length)
    out.warnings.push(`Printed Grand Total ₹${out.grandTotal} = customer sales ₹${r2(out.rows.reduce((s, r) => s + r.amount, 0))} + ${out.adjustments.length} STOCK ADJUSTMENT line(s) ₹${r2(out.adjustments.reduce((s, r) => s + r.amount, 0))}. Adjustments are not saved as sales.`);
  out.ok = out.errors.length === 0;
}


// Same result shape as parseItemwise, so the existing save/preview flow is unchanged.
function parseProductWise(text) {
  const p = parse(text.split(/\r?\n/));
  const out = {
    rows: [], issues: p.errors.slice(), warnings: [], warningKeys: [], statementNotes: p.warnings.slice(),
    status: 'needs_review', grandTotal: p.grandTotal, agencyName: p.agencyName,
    stockist: p.stockist ? `${p.stockist}, ${p.headquarters}` : null,
    periodFrom: p.period?.start ?? null, periodTo: p.period?.end ?? null,
  };
  out.rows = p.rows.map((r) => ({
    line: r.sourceLine, customerCode: r.customer, customerName: r.customer, area: null,
    product: r.product, pack: r.pack, docType: r.billNo.split('-')[0], docNo: r.billNo, date: r.date,
    batch: r.batch, mrp: null,
    // The statement prints no rate: rate = value / quantity (empty when only free goods were issued).
    qty: r.quantity, freeQty: r.freeQuantity, rate: r.quantity > 0 ? Number((r.amount / r.quantity).toFixed(4)) : null,
    value: r.amount, discount: 0,
    source: `${r.billNo} ${r.date} ${r.customer} ${r.batch} ${r.quantity} ${r.freeQuantity} ${r.amount}`,
  }));
  out.status = p.ok && out.rows.length ? 'verified' : 'needs_review';
  return out;
}

module.exports = { parseProductWise, parseProductWiseLines: parse };
