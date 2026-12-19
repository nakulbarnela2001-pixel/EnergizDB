function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function parseInteger(value, name, { min = 1, max = Number.MAX_SAFE_INTEGER, fallback } = {}) {
  if ((value === undefined || value === '') && fallback !== undefined) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw httpError(400, `${name} must be an integer between ${min} and ${max}.`);
  }
  return number;
}

function parseDateParameter(value, name) {
  if (value === undefined || value === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw httpError(400, `${name} must use YYYY-MM-DD format.`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw httpError(400, `${name} is not a valid date.`);
  }
  return value;
}

module.exports = { httpError, parseDateParameter, parseInteger };
