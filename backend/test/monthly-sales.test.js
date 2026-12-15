const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMonthlySalesWindow } = require('../src/utils/monthly-sales');

test('builds all 12 months across a year boundary and fills inactive months', () => {
  const result = buildMonthlySalesWindow([
    { year: 2025, month: 12, net_sales: '-10.00', returns_amount: '-10.00' },
    { year: 2026, month: 3, net_sales: '25.00', returns_amount: '0.00' }
  ], { year: 2026, month: 3 });

  assert.equal(result.length, 12);
  assert.deepEqual(
    result.map(({ year, month }) => [year, month]),
    [
      [2025, 4], [2025, 5], [2025, 6], [2025, 7], [2025, 8], [2025, 9],
      [2025, 10], [2025, 11], [2025, 12], [2026, 1], [2026, 2], [2026, 3]
    ]
  );
  assert.equal(result[8].net_sales, '-10.00');
  assert.equal(result[9].net_sales, '0.00');
  assert.equal(result[11].net_sales, '25.00');
});
