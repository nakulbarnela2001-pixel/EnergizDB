const express = require('express');
const pool = require('../config/database');
const { httpError, parseDateParameter, parseInteger } = require('../utils/http');

const router = express.Router();

function buildSalesFilters(query) {
  const conditions = [];
  const parameters = [];

  for (const [parameter, column] of [
    ['medicalName', 'c.display_name'],
    ['productName', 'p.display_name'],
    ['voucherNumber', 'st.voucher_number'],
    ['company', 'st.company']
  ]) {
    if (query[parameter] !== undefined && String(query[parameter]).trim()) {
      conditions.push(`${column} LIKE ?`);
      parameters.push(`%${String(query[parameter]).trim()}%`);
    }
  }

  const month = query.month === undefined ? null : parseInteger(query.month, 'month', { min: 1, max: 12 });
  const year = query.year === undefined ? null : parseInteger(query.year, 'year', { min: 1900, max: 9999 });
  if (month && year) {
    const start = `${year}-${String(month).padStart(2, '0')}-01`;
    const endDate = new Date(Date.UTC(year, month, 1));
    const end = endDate.toISOString().slice(0, 10);
    conditions.push('st.voucher_date >= ? AND st.voucher_date < ?');
    parameters.push(start, end);
  } else if (year) {
    conditions.push('st.voucher_date >= ? AND st.voucher_date < ?');
    parameters.push(`${year}-01-01`, `${year + 1}-01-01`);
  } else if (month) {
    conditions.push('MONTH(st.voucher_date) = ?');
    parameters.push(month);
  }

  const startDate = parseDateParameter(query.startDate || query.fromDate, 'startDate');
  const endDate = parseDateParameter(query.endDate || query.toDate, 'endDate');
  if (startDate && endDate && startDate > endDate) {
    throw httpError(400, 'startDate must be on or before endDate.');
  }
  if (startDate) {
    conditions.push('st.voucher_date >= ?');
    parameters.push(startDate);
  }
  if (endDate) {
    conditions.push('st.voucher_date <= ?');
    parameters.push(endDate);
  }

  const type = query.type || query.transactionType;
  if (type !== undefined) {
    if (type !== 'sale' && type !== 'return') {
      throw httpError(400, 'type must be either "sale" or "return".');
    }
    conditions.push(type === 'return'
      ? '(COALESCE(st.quantity, 0) < 0 OR COALESCE(st.amount, 0) < 0)'
      : '(COALESCE(st.quantity, 0) >= 0 AND COALESCE(st.amount, 0) >= 0)');
  }

  return {
    sql: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '',
    parameters
  };
}

router.get('/', async (req, res, next) => {
  try {
    const page = parseInteger(req.query.page, 'page', { fallback: 1 });
    const limit = parseInteger(req.query.limit, 'limit', { min: 1, max: 100, fallback: 25 });
    const offset = (page - 1) * limit;
    if (!Number.isSafeInteger(offset)) throw httpError(400, 'page is too large.');
    const filters = buildSalesFilters(req.query);
    const [countRows] = await pool.execute(
      `SELECT COUNT(*) AS total FROM sales_transactions st
       JOIN customers c ON c.customer_id = st.customer_id
       JOIN products p ON p.product_id = st.product_id
       ${filters.sql}`,
      filters.parameters
    );
    const [rows] = await pool.execute(
      `SELECT st.transaction_id, st.import_batch_id, c.customer_id, c.display_name AS medical_name,
              p.product_id, p.display_name AS product_name, st.company, st.voucher_date,
              st.voucher_number, st.quantity, st.scheme_quantity, st.scheme_discount, st.amount,
              st.source_page, st.source_row_number
       FROM sales_transactions st
       JOIN customers c ON c.customer_id = st.customer_id
       JOIN products p ON p.product_id = st.product_id
       ${filters.sql}
       ORDER BY st.voucher_date DESC, st.transaction_id DESC
       LIMIT ? OFFSET ?`,
      [...filters.parameters, limit, offset]
    );
    res.json({
      data: rows,
      pagination: { page, limit, total: countRows[0].total, pages: Math.ceil(countRows[0].total / limit) }
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
