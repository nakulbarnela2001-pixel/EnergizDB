const express = require('express');
const pool = require('../config/database');
const { httpError, parseInteger } = require('../utils/http');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const limit = parseInteger(req.query.limit, 'limit', { min: 1, max: 100, fallback: 50 });
    const offset = parseInteger(req.query.offset, 'offset', { min: 0, fallback: 0 });
    const search = String(req.query.search || '').trim();
    const where = search ? 'WHERE c.display_name LIKE ?' : '';
    const parameters = search ? [`%${search}%`] : [];
    const [rows] = await pool.execute(
      `SELECT c.customer_id, c.display_name, COUNT(st.transaction_id) AS transaction_count,
              COALESCE(SUM(st.amount), 0) AS net_sales
       FROM customers c
       LEFT JOIN sales_transactions st ON st.customer_id = c.customer_id
       ${where}
       GROUP BY c.customer_id, c.display_name
       ORDER BY c.display_name
       LIMIT ? OFFSET ?`,
      [...parameters, limit, offset]
    );
    res.json({ data: rows });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const customerId = parseInteger(req.params.id, 'customer id');
    const [[customer]] = await pool.execute(
      `SELECT customer_id, display_name FROM customers WHERE customer_id = ?`,
      [customerId]
    );
    if (!customer) throw httpError(404, 'Medical shop not found.');

    const [[summary]] = await pool.execute(
      `SELECT COUNT(*) AS transaction_count, COALESCE(SUM(st.amount), 0) AS net_sales,
              COALESCE(SUM(CASE WHEN st.amount < 0 THEN st.amount ELSE 0 END), 0) AS returns_amount
       FROM sales_transactions st WHERE st.customer_id = ?`,
      [customerId]
    );
    const [monthlySales] = await pool.execute(
      `SELECT YEAR(voucher_date) AS year, MONTH(voucher_date) AS month,
              COALESCE(SUM(amount), 0) AS net_sales
       FROM sales_transactions WHERE customer_id = ? AND voucher_date IS NOT NULL
       GROUP BY YEAR(voucher_date), MONTH(voucher_date)
       ORDER BY year DESC, month DESC LIMIT 24`,
      [customerId]
    );
    const [productPurchases] = await pool.execute(
      `SELECT p.product_id, p.display_name AS product_name,
              COALESCE(SUM(st.quantity), 0) AS quantity,
              COALESCE(SUM(st.amount), 0) AS net_sales
       FROM sales_transactions st JOIN products p ON p.product_id = st.product_id
       WHERE st.customer_id = ? GROUP BY p.product_id, p.display_name
       ORDER BY net_sales DESC, p.display_name LIMIT 50`,
      [customerId]
    );
    const [purchaseHistory] = await pool.execute(
      `SELECT st.transaction_id, st.voucher_date, st.voucher_number,
              p.display_name AS product_name, st.quantity, st.scheme_quantity,
              st.scheme_discount, st.amount, st.company
       FROM sales_transactions st JOIN products p ON p.product_id = st.product_id
       WHERE st.customer_id = ?
       ORDER BY st.voucher_date DESC, st.transaction_id DESC LIMIT 100`,
      [customerId]
    );
    res.json({ customer, summary, monthlySales, productPurchases, purchaseHistory });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
