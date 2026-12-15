function normalizeName(value) {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('en');
}

module.exports = normalizeName;
