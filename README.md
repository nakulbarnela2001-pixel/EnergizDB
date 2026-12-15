# Local Medical Sales Desk

A Windows-only React/Vite application, Express API, and local MySQL database.
The backend binds to `127.0.0.1:5000`; Vite binds to `127.0.0.1:5173`.
Confirmed imports are stored in MySQL as a separate filterable table per upload.
Recognized sales reports are also normalized into the shared sales tables.
Original import files are not retained.

## Project layout

```text
C:\EnergizeDB\
  backend\
    database\schema.sql
    src\
      config\database.js
      middleware\error-handler.js
      routes\                 # sales, customers, products, dashboard, imports, reports
      scripts\init-db.js
      services\pdf-extraction.js
      services\tabular-extraction.js
      app.js
      server.js
    .env                     # local credentials; ignored by Git
  frontend\
    src\App.jsx
    src\App.css
    src\index.css
```

## Start the application

Run these commands in separate PowerShell terminals.

### 1. Configure and initialize MySQL (first run only)

MySQL Server must be running locally on port `3306`. From PowerShell:

```powershell
Set-Location C:\EnergizeDB\backend
Copy-Item .env.example .env
notepad .env
```

Enter the local MySQL username/password in `.env`, save it, and then run:

```powershell
npm install
npm run db:init
```

The initializer creates `medical_sales_db` and the shared sales/import metadata
tables, including the doctor master and effective-dated doctor–chemist mappings.
Upload-specific data tables are created when an import is confirmed.
The local `.env` file is excluded from source control.

### 2. Start the backend API

```powershell
Set-Location C:\EnergizeDB\backend
npm start
```

Check `http://localhost:5000/api/health`; a healthy response reports that the
database is connected.

### 3. Start the React website

```powershell
Set-Location C:\EnergizeDB\frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

In **Sales records**, combine filters and select **Export Excel** or
**Export CSV** to download all matching transactions, independently of the
visible table pagination. Exports include every Sales API field and preserve
date-only values in `YYYY-MM-DD` form.
**Print / Save PDF** opens a print-ready filtered report with source references;
the browser's print dialog can save it as PDF. Print reports are limited to
5,000 matching transactions; use Excel or CSV for larger exports.

Use **Doctor mapping** to add doctors and link them to existing medical shops
for inclusive effective-date ranges. Overlapping ranges for the same doctor
and shop are rejected. Ending a mapping records an end date; mappings are not
deleted and imported sales rows are not rewritten.

Use **Sponsorship ROI** to record a sponsorship for one medical shop and date
range. Campaigns for the same shop cannot overlap, so a sale is attributed at
most once across that shop's sponsorship periods. The displayed metric is a
revenue-based proxy: `(net sales during campaign - sponsorship spend) /
sponsorship spend`. It is not gross-profit ROI because product-cost history is
not available. Returns reduce attributed net sales, and each campaign exposes
the imported file and source-row references used in its calculation.

## Import files

Choose a PDF, Word (.doc or .docx), text (.txt), CSV, TSV, XLS, XLSX, XLSM,
ODS, or JSON file in **Data imports**. Structured files are analyzed for
headers and rows, and JSON objects/arrays are converted into tabular columns.
RTF-encoded legacy `.doc` files are read using their positioned report cells.
DOCX documents without table structure are retained as paragraph rows instead
of being guessed into sales columns.
Repeated page headers in party-wise reports are ignored so a continuing
customer section stays assigned to the correct medical shop across page breaks.
Excel recognition supports `.xls`, `.xlsx`, and `.xlsm` workbooks with multiple
worksheets, blank leading rows/columns, merged headers, and hidden rows or
columns. Hidden content is included and called out in the preview; merged
headers use their top-left value while source cell values remain unchanged.
Original worksheet row numbers are preserved, and numeric text plus Excel
1900/1904 date serials are parsed without local-time conversion.
Worksheet and header detection scans workbook content rather than relying on
worksheet names, fixed header positions, fixed column order, or exact header
text. The mapper recognizes the 18 pharmaceutical fields and common aliases.
High-confidence matches are selected automatically; lower-confidence
suggestions remain unmapped and are flagged for manual verification.
The preview lets you select a worksheet or header row and pages through 25 rows
at a time. Every confirmed upload gets its own MySQL table with the detected
source columns and rows; use
**Imported tables** to filter a chosen column or search across all columns.

For recognized sales reports, map required sales fields and optionally map
additional pharmaceutical values to add normalized transactions to **Sales
records**. Address, area, company code, expiry, tax, discount, and MRP values
are stored with each transaction. The original columns are retained in the
per-upload table either way. Imports are saved only after
you review the preview and click **Confirm & save**. Exact-byte duplicate files
are rejected, and original source files are not retained.
Only reports with a mapped transaction date can be added to **Sales records**;
a report's date range is saved as period metadata, never substituted for
missing individual voucher dates.
Sales records are added only when each extracted transaction has a customer,
product, valid voucher date, quantity, and amount with matching quantity and
amount signs, and any printed report total matches the extracted total.
Otherwise, the upload remains available in
**Imported tables** for review without adding incomplete or unreconciled sales
to dashboard calculations.
Each import can store a stockist name and headquarters, entered during preview
or edited later in import history.
Existing sales-only imports are backfilled from their normalized transaction
rows; columns from source files that were not retained cannot be reconstructed.

Preview tokens are held in backend memory for 30 minutes and are not saved to
the database; if the API restarts before confirmation, upload the file again.
Spreadsheet worksheets are limited to Excel's 1,048,576 rows. Uploads are
limited to 15 MB, and preview rows are fetched in pages rather than returned
as one large response. `GET /api/imports/:previewToken/rows?page=1&limit=25`
returns the current preview page.
Spreadsheet import totals have no printed-total reconciliation, so review the
preview and source rows before confirming. The supplied April 2026 report
parses as 129 transaction rows and its extracted net amount matches the
printed total.

## API routes

- `GET /api/health`
- `GET /api/dashboard`
- `GET /api/sales` — returns the filtered, pagination-independent `summary.totalAmount`
  and supports combined filters: `medicalName`, `productName`,
  `month`, `year`, `startDate`, `endDate`, `voucherNumber`, `company`, `type`,
  `page`, `limit`
- `GET /api/sales/export` — download filtered sales as Excel
- `GET /api/sales/export.csv` — download filtered sales as CSV
- `GET /api/sales/report` — get filtered print-report data (maximum 5,000 rows)
- `GET /api/customers`, `GET /api/customers/:id`
- `GET /api/doctors`
- `POST /api/doctors`
- `GET /api/doctors/:doctorId/analysis?startDate=2026-01-01&endDate=2026-12-31&page=1&limit=25`
- `POST /api/doctors/:doctorId/chemists` — add an effective-dated mapping
- `PATCH /api/doctors/:doctorId/chemists/:mappingId` — set an end date once
- `GET /api/sponsorships` — medical-shop sponsorships and sales-based ROI proxy
- `POST /api/sponsorships`
- `GET /api/sponsorships/:id/sales?page=1&limit=25` — trace attributed source rows
- `GET /api/products`, `GET /api/products/:id`
- `POST /api/imports/preview` — multipart field `file` (legacy `pdf` also accepted)
- `POST /api/imports/:previewToken/mapping` — update spreadsheet worksheet, header row, or column mapping
- `GET /api/imports/:previewToken/rows` — get a paginated import preview
- `POST /api/imports/:previewToken/confirm`
- `PATCH /api/imports/:batchId/metadata` — update the stockist name and headquarters
- `GET /api/imports`
- `GET /api/imports/:batchId/data` — list and filter rows in one uploaded table (`column`, `value`, `page`, `limit`)
- `GET /api/reports/monthly?year=2026`

## Checks

```powershell
Set-Location C:\EnergizeDB\backend
npm run db:init

Set-Location C:\EnergizeDB\frontend
npm run lint
npm run build
```
