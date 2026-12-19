const { httpError, parseDateParameter } = require('./http');

function validateEffectivePeriod(effectiveFromValue, effectiveToValue) {
  if (typeof effectiveFromValue !== 'string') {
    throw httpError(400, 'effectiveFrom is required and must use YYYY-MM-DD format.');
  }
  const effectiveFrom = parseDateParameter(effectiveFromValue, 'effectiveFrom');
  if (!effectiveFrom) {
    throw httpError(400, 'effectiveFrom is required and must use YYYY-MM-DD format.');
  }

  if (effectiveToValue != null && typeof effectiveToValue !== 'string') {
    throw httpError(400, 'effectiveTo must use YYYY-MM-DD format.');
  }
  const effectiveTo = effectiveToValue == null || effectiveToValue === ''
    ? null
    : parseDateParameter(effectiveToValue, 'effectiveTo');
  if (effectiveTo && effectiveTo < effectiveFrom) {
    throw httpError(400, 'effectiveTo must be on or after effectiveFrom.');
  }
  return { effectiveFrom, effectiveTo };
}

module.exports = { validateEffectivePeriod };
