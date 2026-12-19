# Itemwise-Billwise statement parser

Layout: "Itemwise-Billwise : <SUPPLIER> : dd/mm/yyyy To dd/mm/yyyy" (e.g. Manoj Medical & Gen Stores, Latur).

## Use
```js
import { isItemwiseBillwise, parseItemwiseBillwise, groupItemsIntoLines }
  from './itemwiseBillwiseParser.js';

// lines: string[] or string[][] (one array per page), one string per visual row
if (isItemwiseBillwise(lines)) {
  const result = parseItemwiseBillwise(lines);
  if (!result.ok) throw new Error(result.errors.join('\n'));
  // result.meta -> stockist, headquarters, periodStart, periodEnd
  // result.rows -> bill rows to save
} else {
  // existing parser (Matoshree PW layout)
}
```

Row fields: stockist, supplier, headquarters, customer, billNo, billDate (ISO), product, batch, qty, free, rate, value, page.

## Checks (result.checks / result.errors)
Each customer total, the headquarters total and the Grand Total are compared with the sum of the rows.
Save only when result.ok is true.

## Test
`npm test` (expects 46 rows, 16 customers, grand total 126,344.72).
