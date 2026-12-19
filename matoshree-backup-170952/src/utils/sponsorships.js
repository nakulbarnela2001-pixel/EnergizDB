const { httpError, parseDateParameter, parseInteger } = require('./http');

function validateSponsorshipInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(400, 'Sponsorship details are required.');
  }
  if (typeof input.campaignName !== 'string') {
    throw httpError(400, 'campaignName must be text.');
  }
  const campaignName = input.campaignName.trim().replace(/\s+/g, ' ');
  if (!campaignName) throw httpError(400, 'campaignName is required.');
  if (campaignName.length > 255) {
    throw httpError(400, 'campaignName must be 255 characters or fewer.');
  }

  const customerId = parseInteger(input.customerId, 'customerId');
  if (typeof input.startDate !== 'string' || typeof input.endDate !== 'string') {
    throw httpError(400, 'startDate and endDate are required and must use YYYY-MM-DD format.');
  }
  const startDate = parseDateParameter(input.startDate, 'startDate');
  const endDate = parseDateParameter(input.endDate, 'endDate');
  if (startDate > endDate) {
    throw httpError(400, 'startDate must be on or before endDate.');
  }

  const spend = typeof input.spend === 'number' || typeof input.spend === 'string'
    ? String(input.spend).trim()
    : '';
  if (!/^\d{1,12}(?:\.\d{1,2})?$/.test(spend) || Number(spend) <= 0) {
    throw httpError(400, 'spend must be a positive amount with up to 2 decimal places.');
  }

  return { customerId, campaignName, startDate, endDate, spend };
}

module.exports = { validateSponsorshipInput };
