# Local Medical Sales Desk

A Windows-only React/Vite application, Express API, and local MySQL database.
The backend binds to `127.0.0.1:5000`; Vite binds to `127.0.0.1:5173`.
Extracted transactions and import metadata are saved in MySQL. Original import
files are not retained.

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

The initializer creates `medical_sales_db` and the `customers`, `products`,
`sales_transactions`, and `import_batches` tables. The local `.env` file is
excluded from source control.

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

## Import files

Choose a PDF, CSV, TSV, XLS, XLSX, XLSM, or ODS file in **Data imports**. The
PDF parser extracts transaction lines using text coordinates, tracks customer
headings across pages, keeps negative quantities and amounts, and displays
missing/invalid values and a total reconciliation in the preview. CSV and
spreadsheet files are scanned for a likely header row; the preview lets you
select a worksheet/header row and adjust the column mapping before confirming.
Customer and product are required; other fields may be left unmapped. Blank
customer cells are carried down within a contiguous section to support merged
cells/grouped exports.

Confirming the preview writes the batch, customers, products, and individual
transaction rows in one MySQL transaction. Exact-byte duplicate files are
rejected. Repeated voucher/product rows within a valid report are retained as
separate source rows. Original source files are not retained.

Preview tokens are held in backend memory for 30 minutes and are not saved to
the database; if the API restarts before confirmation, upload the file again.
For spreadsheets, worksheets are limited to 50,000 rows for processing.
Spreadsheet import totals have no printed-total reconciliation, so review the
preview and source rows before confirming. The supplied April 2026 report
parses as 129 transaction rows and its extracted net amount matches the
printed total.

## API routes

- `GET /api/health`
- `GET /api/dashboard`
- `GET /api/sales` — combined backend filters: `medicalName`, `productName`,
  `month`, `year`, `startDate`, `endDate`, `voucherNumber`, `company`, `type`,
  `page`, `limit`
- `GET /api/customers`, `GET /api/customers/:id`
- `GET /api/products`, `GET /api/products/:id`
- `POST /api/imports/preview` — multipart field `file` (legacy `pdf` also accepted)
- `POST /api/imports/:previewToken/mapping` — update spreadsheet worksheet, header row, or column mapping
- `POST /api/imports/:previewToken/confirm`
- `GET /api/imports`
- `GET /api/reports/monthly?year=2026`

## Checks

```powershell
Set-Location C:\EnergizeDB\backend
npm run db:init

Set-Location C:\EnergizeDB\frontend
npm run lint
npm run build
```
