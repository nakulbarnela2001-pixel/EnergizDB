// Parser for "Customer-Wise Product-Wise Sales" statements (Sachin Enterprises layout).
// Money is handled in paise (integers) to avoid rounding errors.
const paise = s => Math.round(Number(s.replace(/,/g, '')) * 100);
const iso = s => { const [d, m, y] = s.split('/'); return `${y.length === 2 ? '20' + y : y}-${m}-${d}`; };

const ROW = /^(\d{8})\s+(.+?)\s+(INV|DM)\s+(\S+)\s+(\d\d\/\d\d\/\d\d)\s+(\S+)\s+(\d+)(?:\s+(\d+))?\s+([\d,]+\.\d\d)\s+([\d,]+\.\d\d)\s+([\d,]+\.\d\d)$/;
const PACK = /^(.*?)\s+(\d+\s?[xX*]\s?\d+\s?[A-Z']*|\d+(?:\.\d+)?\s?(?:T|TAB|TABS|C|CAP|CAPS|S|'S|G|GM|GMS|MG|KG|ML|L|LTR|PCS|PC|VIAL|AMP|SAC|SACH|UNIT|DOSE|MD))$/i;

function parseStatement(text) {
  const out = { stockist: null, periodFrom: null, periodTo: null, rows: [], issues: [] };
  const subtotals = [];
  let customer = null, grand = null;

  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim().replace(/\s+/g, ' ');
    let m;
    if (!line || /^[-=]+$/.test(line)) return;
    if ((m = line.match(/^(.*?) Printed On:/))) { out.stockist = m[1]; return; }
    if ((m = line.match(/From : (\S+) To : (\S+)/))) { out.periodFrom = iso(m[1]); out.periodTo = iso(m[2]); return; }
    if (/^(Agency :|Product Name )/.test(line)) return;
    if ((m = line.match(/^Customer: \[(\w+)\] (.+)$/))) { customer = { code: m[1], name: m[2] }; return; }
    if ((m = line.match(/^Total Value : ([\d,.]+) ([\d,.]+)/))) { grand = { value: paise(m[1]), discount: paise(m[2]) }; return; }
    if ((m = line.match(/^Total: ([\d,.]+) ([\d,.]+)/))) { subtotals.push({ code: customer?.code, value: paise(m[1]), discount: paise(m[2]) }); return; }
    if (customer && (m = line.match(ROW))) {
      const [, productCode, desc, docType, docNo, date, batch, qty, free, rate, value, disc] = m;
      const p = desc.match(PACK);
      const row = {
        line: i + 1, customerCode: customer.code, customerName: customer.name,
        productCode, product: p ? p[1] : desc, pack: p ? p[2] : null,
        docType, docNo, date: iso(date), batch, qty: +qty, freeQty: +(free || 0),
        rate: paise(rate) / 100, value: paise(value) / 100, discount: paise(disc) / 100, source: raw.trim(),
      };
      if (Math.abs(row.qty * paise(rate) - paise(value)) > 1) out.issues.push(`Line ${row.line}: qty x rate does not match value`);
      out.rows.push(row);
      return;
    }
    out.issues.push(`Line ${i + 1} not understood: ${line}`);
  });

  const sum = (list, key) => list.reduce((t, r) => t + Math.round(r[key] * 100), 0);
  const check = (label, list, total) => {
    for (const key of ['value', 'discount'])
      if (sum(list, key) !== total[key]) out.issues.push(`${label} ${key}: rows ${sum(list, key) / 100}, printed ${total[key] / 100}`);
  };
  subtotals.forEach(s => check(`Customer ${s.code}`, out.rows.filter(r => r.customerCode === s.code), s));
  if (grand) check('Grand total', out.rows, grand); else out.issues.push('Grand total not found');
  if (!out.stockist || !out.periodFrom) out.issues.push('Stockist or period missing');
  out.status = out.rows.length && !out.issues.length ? 'verified' : 'needs_review';
  return out;
}
module.exports = { parseStatement };
