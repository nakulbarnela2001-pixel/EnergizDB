const crypto = require('node:crypto');
const path = require('node:path');
const express = require('express');
const multer = require('multer');
const pool = require('../config/database');
const { extractPdf } = require('../services/pdf-extraction');
const {
  buildMappingOptions,
  extractTabularRows,
  parseTabularFile
} = require('../services/tabular-extraction');
const { httpError, parseInteger } = require('../utils/http');

const router = express.Router();
const previews = new Map();
const previewLifetimeMs = 30 * 60 * 1000;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 1 }
});
const supportedExtensions = new Set([
  '.pdf', '.csv', '.tsv', '.xls', '.xlsx', '.xlsm', '.ods'
]);

function cleanExpiredPreviews() {
  const now = Date.now();
  for (const [token, preview] of previews) {
    if (preview.expiresAt <= now) previews.delete(token);
  }
}

function normalizeName(value) {
  return value.trim().replace(/\s+/g, ' ').toLocaleUpperCase('en');
}

function safeFilename(value) {
  return path.basename(value).replace(/[\\/]/g, '_').slice(0, 255) || 'sales-report';
}

function previewResponse(preview, token) {
  return {
    previewToken: token,
    filename: preview.filename,
    format: preview.format,
    ...preview.extraction,
    ...(preview.tabularOptions ? { tabular: preview.tabularOptions } : {})
  };
}

router.post('/preview', upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'pdf', maxCount: 1 }
]), async (req, res, next) => {
  try {
    cleanExpiredPreviews();
    const file = req.files?.file?.[0] || req.files?.pdf?.[0];
    if (!file) throw httpError(400, 'Choose a PDF, CSV, TSV, XLS, or XLSX file to import.');
    const extension = path.extname(file.originalname).toLowerCase();
    if (!supportedExtensions.has(extension)) {
      throw httpError(415, 'Supported formats are PDF, CSV, TSV, XLS, XLSX, XLSM, and ODS.');
    }

    if (extension === '.pdf' &&
        !file.buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
      throw httpError(400, 'The uploaded file is not a valid PDF.');
    }

    const fileSha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const [existing] = await pool.execute(
      `SELECT import_batch_id, original_filename, created_at
       FROM import_batches WHERE file_sha256 = ? LIMIT 1`,
      [fileSha256]
    );
    if (existing.length) {
      return res.status(409).json({
        error: 'This exact file has already been imported.',
        existingImport: existing[0]
      });
    }

    let extraction;
    let tabularData = null;
    let tabularOptions = null;
    try {
      if (extension === '.pdf') {
        extraction = await extractPdf(file.buffer);
      } else {
        tabularData = parseTabularFile(file.buffer, extension);
        tabularOptions = buildMappingOptions(tabularData);
        extraction = extractTabularRows(tabularData, tabularOptions, fileSha256);
      }
    } catch (error) {
      throw httpError(422, `Could not extract this file: ${error.message}`);
    }
    if (extraction.parsedRowCount === 0) {
      throw httpError(422, 'No transaction rows were found in this file. Check the selected worksheet and header row.');
    }

    const previewToken = crypto.randomUUID();
    const preview = {
      fileSha256,
      filename: safeFilename(file.originalname),
      format: extension.slice(1).toUpperCase(),
      extraction,
      tabularData,
      tabularOptions,
      expiresAt: Date.now() + previewLifetimeMs,
      committing: false
    };
    previews.set(previewToken, preview);

    res.json(previewResponse(preview, previewToken));
  } catch (error) {
    next(error);
  }
});

router.post('/:token/mapping', express.json({ limit: '32kb' }), (req, res, next) => {
  try {
    const preview = previews.get(req.params.token);
    if (!preview || preview.expiresAt <= Date.now()) {
      previews.delete(req.params.token);
      throw httpError(404, 'Preview expired. Upload the file again to create a new preview.');
    }
    if (!preview.tabularData || !preview.tabularOptions) {
      throw httpError(400, 'Column mapping is only available for CSV and spreadsheet imports.');
    }
    if (preview.committing) throw httpError(409, 'This import is already being saved.');

    const tabularOptions = {
      ...preview.tabularOptions,
      selectedSheet: req.body.sheetName,
      selectedHeaderRowIndex: req.body.headerRowIndex,
      mapping: req.body.mapping
    };
    let extraction;
    try {
      extraction = extractTabularRows(preview.tabularData, tabularOptions, preview.fileSha256);
    } catch (error) {
      throw httpError(400, error.message);
    }
    if (extraction.parsedRowCount === 0) {
      throw httpError(422, 'No transaction rows were found after this header row.');
    }

    preview.tabularOptions = tabularOptions;
    preview.extraction = extraction;
    res.json(previewResponse(preview, req.params.token));
  } catch (error) {
    next(error);
  }
});

router.post('/:token/confirm', async (req, res, next) => {
  const preview = previews.get(req.params.token);
  if (!preview || preview.expiresAt <= Date.now()) {
    previews.delete(req.params.token);
    return next(httpError(404, 'Preview expired. Upload the file again to create a new preview.'));
  }
  if (preview.committing) return next(httpError(409, 'This import is already being saved.'));
  if (preview.extraction.invalidRowCount > 0) {
    return next(httpError(422, 'The preview has rows with extraction errors. Correct them before importing.'));
  }

  preview.committing = true;
  let connection;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();

    const [duplicateRows] = await connection.execute(
      `SELECT import_batch_id FROM import_batches WHERE file_sha256 = ? LIMIT 1`,
      [preview.fileSha256]
    );
    if (duplicateRows.length) {
      await connection.rollback();
      previews.delete(req.params.token);
      throw httpError(409, 'This exact file has already been imported.');
    }

    const extraction = preview.extraction;
    const [batchResult] = await connection.execute(
      `INSERT INTO import_batches
       (original_filename, file_sha256, report_period_start, report_period_end,
        status, parsed_row_count, valid_row_count, invalid_row_count, printed_report_total, completed_at)
       VALUES (?, ?, ?, ?, 'committed', ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      [
        preview.filename,
        preview.fileSha256,
        extraction.reportPeriodStart,
        extraction.reportPeriodEnd,
        extraction.parsedRowCount,
        extraction.validRowCount,
        extraction.invalidRowCount,
        extraction.printedReportTotal
      ]
    );
    const batchId = batchResult.insertId;
    const customerIds = new Map();
    const productIds = new Map();

    async function resolveEntity(table, cache, displayName) {
      const nameKey = normalizeName(displayName);
      if (cache.has(nameKey)) return cache.get(nameKey);
      await connection.execute(
        `INSERT INTO ${table} (display_name, name_key) VALUES (?, ?)
         ON DUPLICATE KEY UPDATE display_name = VALUES(display_name)`,
        [displayName, nameKey]
      );
      const idColumn = table === 'customers' ? 'customer_id' : 'product_id';
      const [[entity]] = await connection.execute(
        `SELECT ${idColumn} AS id FROM ${table} WHERE name_key = ?`,
        [nameKey]
      );
      if (!entity) throw new Error(`Could not resolve ${table} record.`);
      cache.set(nameKey, entity.id);
      return entity.id;
    }

    for (const row of extraction.rows) {
      const customerId = await resolveEntity('customers', customerIds, row.customerName);
      const productId = await resolveEntity('products', productIds, row.productName);
      await connection.execute(
        `INSERT INTO sales_transactions
         (import_batch_id, customer_id, product_id, company, voucher_date, voucher_number,
          quantity, scheme_quantity, scheme_discount, amount, source_page, source_row_number, raw_source_line)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          batchId, customerId, productId, row.company, row.voucherDate, row.voucherNumber,
          row.quantity, row.schemeQuantity, row.schemeDiscount, row.amount,
          row.sourcePage, row.sourceRowNumber, row.rawSourceLine
        ]
      );
    }

    await connection.commit();
    previews.delete(req.params.token);
    res.status(201).json({
      message: 'Import saved successfully.',
      importBatchId: batchId,
      importedRows: extraction.validRowCount,
      printedReportTotal: extraction.printedReportTotal,
      parsedAmountTotal: extraction.parsedAmountTotal,
      reconciliationDifference: extraction.reconciliationDifference
    });
  } catch (error) {
    if (connection) await connection.rollback();
    preview.committing = false;
    next(error);
  } finally {
    if (connection) connection.release();
  }
});

router.get('/', async (req, res, next) => {
  try {
    const limit = parseInteger(req.query.limit, 'limit', { min: 1, max: 100, fallback: 25 });
    const offset = parseInteger(req.query.offset, 'offset', { min: 0, fallback: 0 });
    const [rows] = await pool.execute(
      `SELECT ib.import_batch_id, ib.original_filename, ib.report_period_start,
              ib.report_period_end, ib.status, ib.parsed_row_count, ib.valid_row_count,
              ib.invalid_row_count, ib.printed_report_total, ib.created_at, ib.completed_at,
              COALESCE(SUM(st.amount), 0) AS imported_amount_total
       FROM import_batches ib
       LEFT JOIN sales_transactions st ON st.import_batch_id = ib.import_batch_id
       GROUP BY ib.import_batch_id
       ORDER BY ib.created_at DESC
       LIMIT ? OFFSET ?`,
      [limit, offset]
    );
    res.json({ data: rows });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
