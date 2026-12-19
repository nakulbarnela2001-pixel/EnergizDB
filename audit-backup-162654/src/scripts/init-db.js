require('dotenv').config();

const fs = require('node:fs/promises');
const path = require('node:path');
const mysql = require('mysql2/promise');

const salesTransactionColumns = [
  ['voucher_type', 'VARCHAR(32) NULL'],
  ['pack', 'VARCHAR(64) NULL'],
  ['batch_number', 'VARCHAR(128) NULL'],
  ['company_code', 'VARCHAR(100) NULL'],
  ['customer_address', 'TEXT NULL'],
  ['area', 'VARCHAR(255) NULL'],
  ['expiry_date', 'DATE NULL'],
  ['tax_percent', 'DECIMAL(7,4) NULL'],
  ['discount_value', 'DECIMAL(14,4) NULL'],
  ['discount_type', 'VARCHAR(16) NULL'],
  ['mrp', 'DECIMAL(14,2) NULL'],
  ['rate', 'DECIMAL(14,2) NULL'],
  ['discount_percent', 'DECIMAL(7,4) NULL']
];

const importBatchColumns = [
  ['stockist_name', 'VARCHAR(255) NULL'],
  ['headquarters', 'VARCHAR(500) NULL']
];

const legacyDatasetColumns = [
  ['customer_name', 'Normalized customer', 'c.display_name'],
  ['product_name', 'Normalized product', 'p.display_name'],
  ['company', 'Company', 'st.company'],
  ['company_code', 'Company code', 'st.company_code'],
  ['customer_address', 'Address', 'st.customer_address'],
  ['area', 'Area', 'st.area'],
  ['voucher_date', 'Voucher date', 'st.voucher_date'],
  ['voucher_number', 'Voucher number', 'st.voucher_number'],
  ['voucher_type', 'Voucher type', 'st.voucher_type'],
  ['pack', 'Pack', 'st.pack'],
  ['batch_number', 'Batch number', 'st.batch_number'],
  ['expiry_date', 'Expiry date', 'st.expiry_date'],
  ['quantity', 'Quantity', 'st.quantity'],
  ['scheme_quantity', 'Scheme quantity', 'st.scheme_quantity'],
  ['scheme_discount', 'Scheme discount', 'st.scheme_discount'],
  ['tax_percent', 'Tax percent', 'st.tax_percent'],
  ['discount_value', 'Discount', 'st.discount_value'],
  ['discount_type', 'Discount type', 'st.discount_type'],
  ['mrp', 'MRP', 'st.mrp'],
  ['rate', 'Rate', 'st.rate'],
  ['amount', 'Amount', 'st.amount'],
  ['discount_percent', 'Discount percent', 'st.discount_percent'],
  ['source_page', 'Source page', 'st.source_page'],
  ['raw_source_line', 'Source text', 'st.raw_source_line']
];

function quoteIdentifier(value) {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(value)) {
    throw new Error('Invalid generated dataset table identifier.');
  }
  return `\`${value}\``;
}

async function backfillLegacySalesDatasets(connection) {
  const [batches] = await connection.query(
    `SELECT DISTINCT ib.import_batch_id
     FROM import_batches ib
     JOIN sales_transactions st ON st.import_batch_id = ib.import_batch_id
     LEFT JOIN import_datasets dataset ON dataset.import_batch_id = ib.import_batch_id
     WHERE ib.status = 'committed' AND dataset.import_batch_id IS NULL
     ORDER BY ib.import_batch_id`
  );
  const columns = legacyDatasetColumns.map(([key, label]) => ({ key, label }));
  const columnDefinitions = columns.map(({ key }) =>
    `${quoteIdentifier(key)} LONGTEXT NULL`
  );
  const selectedFields = legacyDatasetColumns.map(([, , expression]) => expression);

  for (const { import_batch_id: batchId } of batches) {
    const tableName = `import_data_legacy_${batchId}`;
    const table = quoteIdentifier(tableName);
    await connection.query(`DROP TABLE IF EXISTS ${table}`);
    await connection.query(
      `CREATE TABLE ${table} (
         record_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
         source_row_number INT UNSIGNED NOT NULL,
         ${columnDefinitions.join(',\n         ')},
         PRIMARY KEY (record_id),
         KEY idx_source_row_number (source_row_number)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`
    );
    try {
      const [result] = await connection.execute(
        `INSERT INTO ${table} (source_row_number, ${columns.map(({ key }) => quoteIdentifier(key)).join(', ')})
         SELECT st.source_row_number, ${selectedFields.join(', ')}
         FROM sales_transactions st
         JOIN customers c ON c.customer_id = st.customer_id
         JOIN products p ON p.product_id = st.product_id
         WHERE st.import_batch_id = ?
         ORDER BY st.source_row_number`,
        [batchId]
      );
      await connection.execute(
        `INSERT INTO import_datasets (import_batch_id, table_name, columns_json, row_count)
         VALUES (?, ?, ?, ?)`,
        [batchId, tableName, JSON.stringify(columns), result.affectedRows]
      );
      console.log(`Created a filterable table for legacy import batch ${batchId}.`);
    } catch (error) {
      await connection.query(`DROP TABLE IF EXISTS ${table}`);
      throw error;
    }
  }
}

async function initializeDatabase() {
  const schemaPath = path.join(__dirname, '..', '..', 'database', 'schema.sql');
  const schema = await fs.readFile(schemaPath, 'utf8');
  const statements = schema
    .split(';')
    .map((statement) => statement.trim())
    .filter(Boolean);

  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || ''
  });

  try {
    for (const statement of statements) {
      await connection.query(statement);
    }
    const [existingColumns] = await connection.query('SHOW COLUMNS FROM sales_transactions');
    const existingColumnNames = new Set(existingColumns.map((column) => column.Field));
    for (const [columnName, definition] of salesTransactionColumns) {
      if (!existingColumnNames.has(columnName)) {
        await connection.query(
          `ALTER TABLE sales_transactions ADD COLUMN ${columnName} ${definition}`
        );
      }
    }
    const [existingImportBatchColumns] = await connection.query('SHOW COLUMNS FROM import_batches');
    const existingImportBatchColumnNames = new Set(existingImportBatchColumns.map((column) => column.Field));
    for (const [columnName, definition] of importBatchColumns) {
      if (!existingImportBatchColumnNames.has(columnName)) {
        await connection.query(
          `ALTER TABLE import_batches ADD COLUMN ${columnName} ${definition}`
        );
      }
    }
    await backfillLegacySalesDatasets(connection);
    console.log('Database schema initialized successfully.');
  } finally {
    await connection.end();
  }
}

initializeDatabase().catch((error) => {
  console.error('Database initialization failed:', error.message);
  process.exitCode = 1;
});
const pool = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  allowPublicKeyRetrieval: true
});
