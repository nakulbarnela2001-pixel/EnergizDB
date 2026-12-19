function buildMonthlySalesWindow(rows, currentMonth) {
  const currentYear = Number(currentMonth.year);
  const currentMonthNumber = Number(currentMonth.month);
  const byMonth = new Map(rows.map((row) => [`${row.year}-${row.month}`, row]));

  return Array.from({ length: 12 }, (_, index) => {
    const date = new Date(Date.UTC(currentYear, currentMonthNumber - 1 - 11 + index, 1));
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    return byMonth.get(`${year}-${month}`) || {
      year,
      month,
      net_sales: '0.00',
      returns_amount: '0.00'
    };
  });
}

module.exports = { buildMonthlySalesWindow };
