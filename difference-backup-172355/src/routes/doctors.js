const express = require('express');
const pool = require('../config/database');
const { httpError, parseDateParameter, parseInteger } = require('../utils/http');
const normalizeName = require('../utils/normalize-name');
const { validateEffectivePeriod } = require('../utils/doctor-mappings');

const router = express.Router();

function doctorDisplayName(value) {
  if (typeof value !== 'string') throw httpError(400, 'displayName must be text.');
  const displayName = value.trim().replace(/\s+/g, ' ');
  if (!displayName) throw httpError(400, 'displayName is required.');
  if (displayName.length > 255) throw httpError(400, 'displayName must be 255 characters or fewer.');
  return displayName;
}

router.get('/', async (req, res, next) => {
  try {
    const [doctors] = await pool.execute(
      `SELECT doctor_id, display_name
       FROM doctors
       ORDER BY display_name`
    );
    const [mappings] = await pool.execute(
      `SELECT m.mapping_id, m.doctor_id, m.customer_id,
              DATE_FORMAT(m.effective_from, '%Y-%m-%d') AS effective_from,
              DATE_FORMAT(m.effective_to, '%Y-%m-%d') AS effective_to,
              d.display_name AS doctor_name, c.display_name AS chemist_name
       FROM doctor_chemist_mappings m
       JOIN doctors d ON d.doctor_id = m.doctor_id
       JOIN customers c ON c.customer_id = m.customer_id
       ORDER BY d.display_name, m.effective_from DESC, c.display_name`
    );
    res.json({ doctors, mappings });
  } catch (error) {
    next(error);
  }
});

router.get('/:doctorId/analysis', async (req, res, next) => {
  try {
    const doctorId = parseInteger(req.params.doctorId, 'doctor id');
    const startDate = parseDateParameter(req.query.startDate, 'startDate');
    const endDate = parseDateParameter(req.query.endDate, 'endDate');
    if (startDate && endDate && startDate > endDate) {
      throw httpError(400, 'startDate must be on or before endDate.');
    }
    const page = parseInteger(req.query.page, 'page', { fallback: 1 });
    const limit = parseInteger(req.query.limit, 'limit', { min: 1, max: 100, fallback: 25 });
    const offset = (page - 1) * limit;
    if (!Number.isSafeInteger(offset)) throw httpError(400, 'page is too large.');

    const [[doctor]] = await pool.execute(
      'SELECT doctor_id, display_name FROM doctors WHERE doctor_id = ?',
      [doctorId]
    );
    if (!doctor) throw httpError(404, 'Doctor not found.');

    const conditions = [
      'm.doctor_id = ?',
      'st.voucher_date >= m.effective_from',
      '(m.effective_to IS NULL OR st.voucher_date <= m.effective_to)'
    ];
    const parameters = [doctorId];
    if (startDate) {
      conditions.push('st.voucher_date >= ?');
      parameters.push(startDate);
    }
    if (endDate) {
      conditions.push('st.voucher_date <= ?');
      parameters.push(endDate);
    }
    const where = `WHERE ${conditions.join(' AND ')}`;
    const from = `FROM doctor_chemist_mappings m
                  JOIN sales_transactions st ON st.customer_id = m.customer_id
                  JOIN customers c ON c.customer_id = st.customer_id
                  JOIN products p ON p.product_id = st.product_id`;
    const [summaryRows] = await pool.execute(
      `SELECT COUNT(DISTINCT st.transaction_id) AS transaction_count,
              COALESCE(SUM(st.amount), 0) AS net_sales,
              COUNT(DISTINCT c.customer_id) AS chemist_count,
              COUNT(DISTINCT p.product_id) AS product_count
       ${from}
       ${where}`,
      parameters
    );
    const [chemists] = await pool.execute(
      `SELECT c.customer_id, c.display_name AS medical_name,
              COUNT(DISTINCT st.transaction_id) AS transaction_count,
              COALESCE(SUM(st.amount), 0) AS net_sales
       ${from}
       ${where}
       GROUP BY c.customer_id, c.display_name
       ORDER BY net_sales DESC, c.display_name`,
      parameters
    );
    const [products] = await pool.execute(
      `SELECT p.product_id, p.display_name AS product_name,
              COALESCE(SUM(st.quantity), 0) AS net_quantity,
              COUNT(DISTINCT st.transaction_id) AS transaction_count,
              COALESCE(SUM(st.amount), 0) AS net_sales
       ${from}
       ${where}
       GROUP BY p.product_id, p.display_name
       ORDER BY net_sales DESC, p.display_name`,
      parameters
    );
    const [monthlySales] = await pool.execute(
      `SELECT YEAR(st.voucher_date) AS year, MONTH(st.voucher_date) AS month,
              COUNT(DISTINCT st.transaction_id) AS transaction_count,
              COALESCE(SUM(st.amount), 0) AS net_sales
       ${from}
       ${where}
       GROUP BY YEAR(st.voucher_date), MONTH(st.voucher_date)
       ORDER BY year DESC, month DESC`,
      parameters
    );
    const [[count]] = await pool.execute(
      `SELECT COUNT(DISTINCT st.transaction_id) AS total
       ${from}
       ${where}`,
      parameters
    );
    const [salesTransactions] = await pool.execute(
      `SELECT st.transaction_id, st.import_batch_id, st.source_row_number,
              m.mapping_id,
              DATE_FORMAT(st.voucher_date, '%Y-%m-%d') AS voucher_date,
              st.voucher_number, c.display_name AS medical_name,
              p.display_name AS product_name, st.quantity, st.amount,
              ib.original_filename
       ${from}
       JOIN import_batches ib ON ib.import_batch_id = st.import_batch_id
       ${where}
       ORDER BY st.voucher_date DESC, st.transaction_id DESC
       LIMIT ? OFFSET ?`,
      [...parameters, limit, offset]
    );
    res.json({
      doctor,
      summary: summaryRows[0],
      chemists,
      products,
      monthlySales,
      salesTransactions,
      pagination: { page, limit, total: count.total, pages: Math.ceil(count.total / limit) },
      attribution: 'Sales are included when the chemist mapping is effective on the voucher date.'
    });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const displayName = doctorDisplayName(req.body?.displayName);
    const [result] = await pool.execute(
      `INSERT INTO doctors (display_name, name_key) VALUES (?, ?)`,
      [displayName, normalizeName(displayName)]
    );
    res.status(201).json({ doctor: { doctor_id: result.insertId, display_name: displayName } });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return next(httpError(409, 'A doctor with this name already exists.'));
    }
    next(error);
  }
});

router.post('/:doctorId/chemists', async (req, res, next) => {
  let connection;
  let transactionStarted = false;
  try {
    const doctorId = parseInteger(req.params.doctorId, 'doctor id');
    const customerId = parseInteger(req.body?.customerId, 'customerId');
    const { effectiveFrom, effectiveTo } = validateEffectivePeriod(
      req.body?.effectiveFrom,
      req.body?.effectiveTo
    );
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const [[doctor]] = await connection.execute(
      'SELECT doctor_id FROM doctors WHERE doctor_id = ? FOR UPDATE',
      [doctorId]
    );
    if (!doctor) throw httpError(404, 'Doctor not found.');
    const [[customer]] = await connection.execute(
      'SELECT customer_id FROM customers WHERE customer_id = ? FOR UPDATE',
      [customerId]
    );
    if (!customer) throw httpError(404, 'Medical shop not found.');

    const overlapCondition = effectiveTo
      ? 'effective_from <= ? AND (effective_to IS NULL OR effective_to >= ?)'
      : '(effective_to IS NULL OR effective_to >= ?)';
    const overlapParameters = effectiveTo
      ? [doctorId, customerId, effectiveTo, effectiveFrom]
      : [doctorId, customerId, effectiveFrom];
    const [overlaps] = await connection.execute(
      `SELECT mapping_id
       FROM doctor_chemist_mappings
       WHERE doctor_id = ? AND customer_id = ? AND ${overlapCondition}
       LIMIT 1 FOR UPDATE`,
      overlapParameters
    );
    if (overlaps.length) {
      throw httpError(409, 'This doctor and medical shop already have an overlapping effective-date mapping.');
    }

    const [result] = await connection.execute(
      `INSERT INTO doctor_chemist_mappings
         (doctor_id, customer_id, effective_from, effective_to)
       VALUES (?, ?, ?, ?)`,
      [doctorId, customerId, effectiveFrom, effectiveTo]
    );
    await connection.commit();
    transactionStarted = false;
    res.status(201).json({ mappingId: result.insertId });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    if (error.code === 'ER_DUP_ENTRY') {
      return next(httpError(409, 'This doctor and medical shop already have a mapping for that start date.'));
    }
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

router.patch('/:doctorId/chemists/:mappingId', async (req, res, next) => {
  let connection;
  let transactionStarted = false;
  try {
    const doctorId = parseInteger(req.params.doctorId, 'doctor id');
    const mappingId = parseInteger(req.params.mappingId, 'mapping id');
    const effectiveTo = parseDateParameter(req.body?.effectiveTo, 'effectiveTo');
    if (!effectiveTo) throw httpError(400, 'effectiveTo is required and must use YYYY-MM-DD format.');

    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;
    const [[doctor]] = await connection.execute(
      'SELECT doctor_id FROM doctors WHERE doctor_id = ? FOR UPDATE',
      [doctorId]
    );
    if (!doctor) throw httpError(404, 'Doctor not found.');
    const [[mapping]] = await connection.execute(
      `SELECT mapping_id,
              DATE_FORMAT(effective_from, '%Y-%m-%d') AS effective_from,
              effective_to
       FROM doctor_chemist_mappings
       WHERE mapping_id = ? AND doctor_id = ?
       FOR UPDATE`,
      [mappingId, doctorId]
    );
    if (!mapping) throw httpError(404, 'Doctor–chemist mapping not found.');
    if (mapping.effective_to) throw httpError(409, 'This mapping already has an end date.');
    if (effectiveTo < mapping.effective_from) {
      throw httpError(400, 'effectiveTo must be on or after effectiveFrom.');
    }

    await connection.execute(
      `UPDATE doctor_chemist_mappings
       SET effective_to = ?
       WHERE mapping_id = ? AND effective_to IS NULL`,
      [effectiveTo, mappingId]
    );
    await connection.commit();
    transactionStarted = false;
    res.json({ mappingId, effectiveTo });
  } catch (error) {
    if (transactionStarted) await connection.rollback();
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

module.exports = router;
