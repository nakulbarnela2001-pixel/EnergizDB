const test = require('node:test');
const assert = require('node:assert/strict');
const { validateEffectivePeriod } = require('../src/utils/doctor-mappings');

test('effective mapping periods require valid ordered dates', () => {
  assert.deepEqual(
    validateEffectivePeriod('2026-04-01', ''),
    { effectiveFrom: '2026-04-01', effectiveTo: null }
  );
  assert.throws(
    () => validateEffectivePeriod('2026-04-31', null),
    { statusCode: 400 }
  );
  assert.throws(
    () => validateEffectivePeriod('2026-04-02', '2026-04-01'),
    { statusCode: 400 }
  );
});
