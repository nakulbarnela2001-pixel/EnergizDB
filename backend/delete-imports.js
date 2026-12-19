require('dotenv').config();
const pool = require('./src/config/database');
const files = ['Sachin Enterprises Akola Mar 26.xlsx', 'New Amar Nov26.xlsx'];

(async () => {
  const db = await pool.getConnection();
  try {
    const [batches] = await db.query(
      `SELECT b.import_batch_id AS id, b.original_filename AS file, d.table_name AS tbl, d.row_count AS row_total
       FROM import_batches b LEFT JOIN import_datasets d USING (import_batch_id)
       WHERE b.original_filename IN (?)`, [files]);
    if (!batches.length) return console.log('No matching imports found.');
    console.table(batches);
    if (!process.argv.includes('--yes')) return console.log('Nothing deleted yet. Run again with --yes to delete these.');
    const ids = batches.map((b) => b.id);
    await db.beginTransaction();
    for (const table of ['sales_transactions', 'import_datasets', 'import_batches']) {
      await db.query(`DELETE FROM ${table} WHERE import_batch_id IN (?)`, [ids]);
    }
    await db.commit();
    for (const { tbl } of batches) if (tbl) await db.query('DROP TABLE IF EXISTS ??', [tbl]);
    console.log(`Deleted ${ids.length} import(s).`);
  } catch (error) {
    await db.rollback();
    console.error('Delete failed:', error.message);
  } finally {
    db.release();
    await pool.end();
  }
})();
