const express = require('express');
const pool = require('../config/database');
const { httpError, parseInteger } = require('../utils/http');
const { validateSponsorshipInput } = require('../utils/sponsorships');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT s.sponsorship_id, s.customer_id, c.display_name AS medical_name,
              s.campaign_name,
              DATE_FORMAT(s.start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(s.end_date, '%Y-%m-%d') AS end_date,
              s.spend,
              COALESCE(SUM(st.amount), 0) AS attributed_net_sales,
              COUNT(st.transaction_id) AS sales_transaction_count,
              CASE
                WHEN CURRENT_DATE() < s.start_date
                  OR (CURRENT_DATE() <= s.end_date AND COUNT(st.transaction_id) = 0)
                  THEN NULL
                ELSE ROUND(
                  ((COALESCE(SUM(st.amount), 0) - s.spend) / s.spend) * 100,
                  2
                )
              END AS roi_percent,
              CASE
                WHEN CURRENT_DATE() < s.start_date THEN 'scheduled'
                WHEN CURRENT_DATE() <= s.end_date THEN 'ongoing'
                ELSE 'completed'
              END AS campaign_status
       FROM sponsorships s
       JOIN customers c ON c.customer_id = s.customer_id
       LEFT JOIN sales_transactions st
         ON st.customer_id = s.customer_id
        AND st.voucher_date >= s.start_date
        AND st.voucher_date <= s.end_date
       GROUP BY s.sponsorship_id, s.customer_id, c.display_name,
                s.campaign_name, s.start_date, s.end_date, s.spend
       ORDER BY s.start_date DESC, s.sponsorship_id DESC`
    );
    res.json({ data: rows, roiBasis: 'medical-shop net sales minus sponsorship spend' });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  let connection;
  let transactionStarted = false;
  try {
    const sponsorship = validateSponsorshipInput(req.body);
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const [[customer]] = await connection.execute(
      'SELECT customer_id FROM customers WHERE customer_id = ? FOR UPDATE',
      [sponsorship.customerId]
    );
    if (!customer) throw httpError(404, 'Medical shop not found.');

    const [overlaps] = await connection.execute(
      `SELECT sponsorship_id
       FROM sponsorships
       WHERE customer_id = ?
         AND start_date <= ?
         AND end_date >= ?
       LIMIT 1 FOR UPDATE`,
      [sponsorship.customerId, sponsorship.endDate, sponsorship.startDate]
    );
    if (overlaps.length) {
      throw httpError(409, 'Sponsorship periods for the same medical shop cannot overlap.');
    }

    const [result] = await connection.execute(
      `INSERT INTO sponsorships
         (customer_id, campaign_name, start_date, end_date, spend)
       VALUES (?, ?, ?, ?, ?)`,
      [
        sponsorship.customerId,
        sponsorship.campaignName,
        sponsorship.startDate,
        sponsorship.endDate,
        sponsorship.spend
      ]
    );
    await connection.commit();
    transactionStarted = false;
    res.status(201).json({ sponsorshipId: result.insertId });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

router.get('/:id/sales', async (req, res, next) => {
  try {
    const sponsorshipId = parseInteger(req.params.id, 'sponsorship id');
    const page = parseInteger(req.query.page, 'page', { fallback: 1 });
    const limit = parseInteger(req.query.limit, 'limit', { min: 1, max: 100, fallback: 25 });
    const offset = (page - 1) * limit;
    if (!Number.isSafeInteger(offset)) throw httpError(400, 'page is too large.');

    const [[sponsorship]] = await pool.execute(
      `SELECT sponsorship_id, customer_id,
              DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
              DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date
       FROM sponsorships
       WHERE sponsorship_id = ?`,
      [sponsorshipId]
    );
    if (!sponsorship) throw httpError(404, 'Sponsorship not found.');

    const [[count]] = await pool.execute(
      `SELECT COUNT(*) AS total
       FROM sales_transactions st
       WHERE st.customer_id = ?
         AND st.voucher_date >= ?
         AND st.voucher_date <= ?`,
      [sponsorship.customer_id, sponsorship.start_date, sponsorship.end_date]
    );
    const [rows] = await pool.execute(
      `SELECT st.transaction_id, st.import_batch_id, st.source_row_number,
              DATE_FORMAT(st.voucher_date, '%Y-%m-%d') AS voucher_date,
              st.voucher_number, p.display_name AS product_name,
              st.quantity, st.amount, ib.original_filename
       FROM sales_transactions st
       JOIN products p ON p.product_id = st.product_id
       JOIN import_batches ib ON ib.import_batch_id = st.import_batch_id
       WHERE st.customer_id = ?
         AND st.voucher_date >= ?
         AND st.voucher_date <= ?
       ORDER BY st.voucher_date, st.transaction_id
       LIMIT ? OFFSET ?`,
      [sponsorship.customer_id, sponsorship.start_date, sponsorship.end_date, limit, offset]
    );
    res.json({
      data: rows,
      pagination: { page, limit, total: count.total, pages: Math.ceil(count.total / limit) }
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
