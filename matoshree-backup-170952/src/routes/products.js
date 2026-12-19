const express = require('express');
const pool = require('../config/database');
const { httpError, parseInteger } = require('../utils/http');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const limit = parseInteger(req.query.limit, 'limit', { min: 1, max: 100, fallback: 50 });
    const offset = parseInteger(req.query.offset, 'offset', { min: 0, fallback: 0 });
    const search = String(req.query.search || '').trim();
    const where = search ? 'WHERE p.display_name LIKE ?' : '';
    const parameters = search ? [`%${search}%`] : [];
    const [rows] = await pool.execute(
      `SELECT p.product_id, p.display_name,
              COALESCE(SUM(st.quantity), 0) AS quantity_sold,
              COALESCE(SUM(st.amount), 0) AS net_sales,
              COUNT(st.transaction_id) AS transaction_count
       FROM products p
       LEFT JOIN sales_transactions st ON st.product_id = p.product_id
       ${where}
       GROUP BY p.product_id, p.display_name
       ORDER BY p.display_name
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
    const productId = parseInteger(req.params.id, 'product id');
    const [[product]] = await pool.execute(
      `SELECT product_id, display_name FROM products WHERE product_id = ?`,
      [productId]
    );
    if (!product) throw httpError(404, 'Product not found.');

    const [[summary]] = await pool.execute(
      `SELECT COUNT(*) AS transaction_count, COALESCE(SUM(quantity), 0) AS net_quantity,
              COALESCE(SUM(amount), 0) AS net_sales,
              COALESCE(SUM(CASE WHEN amount < 0 THEN amount ELSE 0 END), 0) AS returns_amount
       FROM sales_transactions WHERE product_id = ?`,
      [productId]
    );
    const [medicalPurchases] = await pool.execute(
      `SELECT c.customer_id, c.display_name AS medical_name,
              COALESCE(SUM(st.quantity), 0) AS quantity,
              COALESCE(SUM(st.amount), 0) AS net_sales
       FROM sales_transactions st JOIN customers c ON c.customer_id = st.customer_id
       WHERE st.product_id = ?
       GROUP BY c.customer_id, c.display_name
       ORDER BY net_sales DESC, c.display_name LIMIT 100`,
      [productId]
    );
    const [monthlyPerformance] = await pool.execute(
      `SELECT YEAR(voucher_date) AS year, MONTH(voucher_date) AS month,
              COALESCE(SUM(quantity), 0) AS quantity,
              COALESCE(SUM(amount), 0) AS net_sales
       FROM sales_transactions WHERE product_id = ? AND voucher_date IS NOT NULL
       GROUP BY YEAR(voucher_date), MONTH(voucher_date)
       ORDER BY year DESC, month DESC LIMIT 24`,
      [productId]
    );
    res.json({ product, summary, medicalPurchases, monthlyPerformance });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
