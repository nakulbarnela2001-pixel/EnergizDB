const test = require('node:test');
const assert = require('node:assert/strict');
const { extractPdf } = require('../src/services/pdf-extraction');

function createPdf(content) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`
  ];
  const chunks = [Buffer.from('%PDF-1.4\n', 'ascii')];
  const offsets = [0];
  let length = chunks[0].length;

  objects.forEach((object, index) => {
    offsets.push(length);
    const chunk = Buffer.from(`${index + 1} 0 obj\n${object}\nendobj\n`, 'ascii');
    chunks.push(chunk);
    length += chunk.length;
  });

  const xrefOffset = length;
  const xref = [
    'xref',
    `0 ${objects.length + 1}`,
    '0000000000 65535 f ',
    ...offsets.slice(1).map((offset) => `${String(offset).padStart(10, '0')} 00000 n `),
    'trailer',
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    'startxref',
    String(xrefOffset),
    '%%EOF'
  ].join('\n');
  chunks.push(Buffer.from(xref, 'ascii'));
  return Buffer.concat(chunks);
}

test('extracts positioned PDF sales rows with customer and source-page context', async () => {
  const lines = [
    [20, 700, 'Particulars'],
    [20, 680, 'MEDICAL SHOP A'],
    [20, 660, 'PRODUCT A'],
    [170, 660, 'ENE'],
    [200, 660, '01-04-26'],
    [260, 660, 'SO-1'],
    [360, 660, '2'],
    [400, 660, '0'],
    [460, 660, '0'],
    [520, 660, '100.00']
  ];
  const content = [
    'BT',
    '/F1 10 Tf',
    ...lines.map(([x, y, text]) => `1 0 0 1 ${x} ${y} Tm (${text}) Tj`),
    'ET'
  ].join('\n');

  const result = await extractPdf(createPdf(content));

  assert.equal(result.pageCount, 1);
  assert.equal(result.parsedRowCount, 1);
  assert.equal(result.validRowCount, 1);
  assert.equal(result.rows[0].customerName, 'MEDICAL SHOP A');
  assert.equal(result.rows[0].productName, 'PRODUCT A');
  assert.equal(result.rows[0].voucherDate, '2026-04-01');
  assert.equal(result.rows[0].voucherNumber, 'SO-1');
  assert.equal(result.rows[0].quantity, 2);
  assert.equal(result.rows[0].amount, 100);
  assert.equal(result.rows[0].sourcePage, 1);
});
