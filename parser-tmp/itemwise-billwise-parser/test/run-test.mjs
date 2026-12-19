// Run: node test/run-test.mjs
import fs from 'fs';
import { parseItemwiseBillwise } from '../itemwiseBillwiseParser.js';

const pages = fs
  .readFileSync(new URL('./manoj-jan26-lines.txt', import.meta.url), 'utf8')
  .split('\f')
  .map((p) => p.split('\n'));

const r = parseItemwiseBillwise(pages);
console.log('ok:', r.ok, '| rows:', r.rows.length, '| customers:', r.customers.length);
console.log(r.meta);
console.log(r.checks);
console.log('errors:', r.errors, '\nwarnings:', r.warnings);
if (!r.ok || r.rows.length !== 46) process.exit(1);
