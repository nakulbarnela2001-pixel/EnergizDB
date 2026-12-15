const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSponsorshipInput } = require('../src/utils/sponsorships');

test('validates a medical-shop sponsorship and preserves decimal spend', () => {
  assert.deepEqual(validateSponsorshipInput({
    customerId: 7,
    campaignName: '  Winter   campaign ',
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    spend: '1250.50',
  }), {
    customerId: 7,
    campaignName: 'Winter campaign',
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    spend: '1250.50',
  });
});

test('rejects invalid sponsorship periods and non-positive or over-precision spend', () => {
  const base = {
    customerId: 7,
    campaignName: 'Campaign',
    startDate: '2026-01-01',
    endDate: '2026-01-31',
    spend: '100',
  };
  assert.throws(
    () => validateSponsorshipInput({ ...base, endDate: '2025-12-31' }),
    { statusCode: 400 }
  );
  assert.throws(
    () => validateSponsorshipInput({ ...base, spend: '0' }),
    { statusCode: 400 }
  );
  assert.throws(
    () => validateSponsorshipInput({ ...base, spend: '100.005' }),
    { statusCode: 400 }
  );
});
