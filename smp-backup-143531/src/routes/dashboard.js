const express = require('express');
const pool = require('../config/database');
const { buildMonthlySalesWindow } = require('../utils/monthly-sales');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const [
      [totals],
      [monthlySales],
      [currentMonthRows],
      [topSellingProducts],
      [topMedicalShops],
      [returns]
    ] = await Promise.all([
      pool.query(
        `SELECT COALESCE(SUM(amount), 0) AS total_sales,
                COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS gross_sales,
                COUNT(DISTINCT customer_id) AS medical_shops,
                COUNT(DISTINCT product_id) AS products
         FROM sales_transactions`
      ),
      pool.query(
        `SELECT YEAR(voucher_date) AS year, MONTH(voucher_date) AS month,
                COALESCE(SUM(amount), 0) AS net_sales,
                COALESCE(SUM(CASE WHEN amount < 0 THEN amount ELSE 0 END), 0) AS returns_amount
         FROM sales_transactions
         WHERE voucher_date >= DATE_FORMAT(
           DATE_SUB(CURDATE(), INTERVAL 11 MONTH), '%Y-%m-01'
         )
           AND voucher_date < DATE_FORMAT(
             DATE_ADD(CURDATE(), INTERVAL 1 MONTH), '%Y-%m-01'
           )
         GROUP BY YEAR(voucher_date), MONTH(voucher_date)
         ORDER BY year, month`
      ),
      pool.query(
        'SELECT YEAR(CURDATE()) AS year, MONTH(CURDATE()) AS month'
      ),
      pool.query(
        `SELECT p.product_id, p.display_name AS product_name,
                COALESCE(SUM(st.quantity), 0) AS quantity_sold,
                COALESCE(SUM(st.amount), 0) AS net_sales
         FROM sales_transactions st JOIN products p ON p.product_id = st.product_id
         GROUP BY p.product_id, p.display_name
         ORDER BY net_sales DESC, p.display_name LIMIT 5`
      ),
      pool.query(
        `SELECT c.customer_id, c.display_name AS medical_name,
                COALESCE(SUM(st.amount), 0) AS net_sales,
                COUNT(st.transaction_id) AS transaction_count
         FROM sales_transactions st JOIN customers c ON c.customer_id = st.customer_id
         GROUP BY c.customer_id, c.display_name
         ORDER BY net_sales DESC, c.display_name LIMIT 5`
      ),
      pool.query(
        `SELECT COUNT(*) AS return_count,
                COALESCE(SUM(CASE WHEN amount < 0 THEN amount ELSE 0 END), 0) AS return_amount
         FROM sales_transactions
         WHERE quantity < 0 OR amount < 0`
      )
    ]);

    res.json({
      totals: totals[0],
      monthlySales: buildMonthlySalesWindow(monthlySales, currentMonthRows[0]),
      topSellingProducts,
      topMedicalShops,
      returns: returns[0]
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
