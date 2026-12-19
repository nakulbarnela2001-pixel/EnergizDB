const express = require('express');
const pool = require('../config/database');
const { parseInteger } = require('../utils/http');

const router = express.Router();

router.get('/monthly', async (req, res, next) => {
  try {
    const year = parseInteger(req.query.year, 'year', {
      min: 1900,
      max: 9999,
      fallback: new Date().getFullYear()
    });
    const month = req.query.month === undefined
      ? null
      : parseInteger(req.query.month, 'month', { min: 1, max: 12 });
    const parameters = month ? [year, month] : [year];
    const monthFilter = month ? 'AND MONTH(st.voucher_date) = ?' : '';
    const [rows] = await pool.execute(
      `SELECT MONTH(st.voucher_date) AS month,
              COUNT(*) AS transaction_count,
              COALESCE(SUM(CASE WHEN st.amount > 0 THEN st.amount ELSE 0 END), 0) AS gross_sales,
              COALESCE(SUM(CASE WHEN st.amount < 0 THEN st.amount ELSE 0 END), 0) AS returns_amount,
              COALESCE(SUM(st.amount), 0) AS net_sales
       FROM sales_transactions st
       WHERE YEAR(st.voucher_date) = ? ${monthFilter}
       GROUP BY MONTH(st.voucher_date)
       ORDER BY month`,
      parameters
    );
    res.json({ year, month, data: rows });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
