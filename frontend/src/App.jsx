import { useCallback, useEffect, useMemo, useState } from 'react'
import axios from 'axios'
import './App.css'

const api = axios.create({ baseURL: 'http://127.0.0.1:5000/api', timeout: 30000 })
const navigation = [
  { id: 'dashboard', label: 'Dashboard', icon: 'D' },
  { id: 'sales', label: 'Sales records', icon: 'S' },
  { id: 'customers', label: 'Medical shops', icon: 'M' },
  { id: 'products', label: 'Products', icon: 'P' },
  { id: 'imports', label: 'Data imports', icon: 'I' },
]

const money = (value) => new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
}).format(Number(value || 0))

const dateText = (value) => value ? String(value).slice(0, 10) : '—'
const errorText = (error) => error.response?.data?.error || 'Could not connect to the local API. Check that the backend is running.'

function App() {
  const [page, setPage] = useState('dashboard')
  const [dashboard, setDashboard] = useState(null)
  const [sales, setSales] = useState({ data: [], pagination: { page: 1, pages: 0, total: 0 } })
  const [salesFilters, setSalesFilters] = useState({})
  const [customers, setCustomers] = useState([])
  const [products, setProducts] = useState([])
  const [customerSearch, setCustomerSearch] = useState('')
  const [productSearch, setProductSearch] = useState('')
  const [selectedCustomer, setSelectedCustomer] = useState(null)
  const [selectedProduct, setSelectedProduct] = useState(null)
  const [customerDetail, setCustomerDetail] = useState(null)
  const [productDetail, setProductDetail] = useState(null)
  const [preview, setPreview] = useState(null)
  const [mappingDraft, setMappingDraft] = useState(null)
  const [mappingDirty, setMappingDirty] = useState(false)
  const [history, setHistory] = useState([])
  const [previewPage, setPreviewPage] = useState(1)
  const [salesPage, setSalesPage] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const refreshDashboard = useCallback(async () => {
    const { data } = await api.get('/dashboard')
    setDashboard(data)
  }, [])

  const refreshHistory = useCallback(async () => {
    const { data } = await api.get('/imports')
    setHistory(data.data)
  }, [])

  const refreshSales = useCallback(async (filters = salesFilters, currentPage = salesPage) => {
    const params = Object.fromEntries(
      Object.entries({ ...filters, page: currentPage, limit: 25 }).filter(([, value]) => value !== '' && value != null),
    )
    const { data } = await api.get('/sales', { params })
    setSales(data)
  }, [salesFilters, salesPage])

  useEffect(() => {
    let active = true
    async function loadPage() {
      setError('')
      setBusy(true)
      try {
        if (page === 'dashboard') {
          const { data } = await api.get('/dashboard')
          if (active) setDashboard(data)
        } else if (page === 'sales') {
          const params = Object.fromEntries(
            Object.entries({ ...salesFilters, page: salesPage, limit: 25 }).filter(([, value]) => value !== '' && value != null),
          )
          const { data } = await api.get('/sales', { params })
          if (active) setSales(data)
        } else if (page === 'customers') {
          const { data } = await api.get('/customers', { params: { search: customerSearch, limit: 100 } })
          if (active) setCustomers(data.data)
        } else if (page === 'products') {
          const { data } = await api.get('/products', { params: { search: productSearch, limit: 100 } })
          if (active) setProducts(data.data)
        } else if (page === 'imports') {
          const { data } = await api.get('/imports')
          if (active) setHistory(data.data)
        }
      } catch (requestError) {
        if (active) setError(errorText(requestError))
      } finally {
        if (active) setBusy(false)
      }
    }
    loadPage()
    return () => { active = false }
  }, [page, salesFilters, salesPage, customerSearch, productSearch])

  async function openCustomer(customer) {
    setSelectedCustomer(customer)
    setCustomerDetail(null)
    setError('')
    try {
      const { data } = await api.get(`/customers/${customer.customer_id}`)
      setCustomerDetail(data)
    } catch (requestError) {
      setError(errorText(requestError))
    }
  }

  async function openProduct(product) {
    setSelectedProduct(product)
    setProductDetail(null)
    setError('')
    try {
      const { data } = await api.get(`/products/${product.product_id}`)
      setProductDetail(data)
    } catch (requestError) {
      setError(errorText(requestError))
    }
  }

  async function runSalesSearch(event) {
    event.preventDefault()
    setSalesPage(1)
    setBusy(true)
    setError('')
    try {
      await refreshSales(salesFilters, 1)
    } catch (requestError) {
      setError(errorText(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function uploadPdf(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const formData = new FormData()
    formData.append('file', file)
    setBusy(true)
    setError('')
    setNotice('')
    setPreview(null)
    try {
      const { data } = await api.post('/imports/preview', formData)
      setPreview(data)
      setMappingDraft(data.tabular ? {
        sheetName: data.tabular.selectedSheet,
        headerRowIndex: data.tabular.selectedHeaderRowIndex,
        mapping: data.tabular.mapping,
      } : null)
      setMappingDirty(false)
      setPreviewPage(1)
    } catch (requestError) {
      setError(errorText(requestError))
    } finally {
      setBusy(false)
    }
  }

  function changeMappingDraft(nextDraft) {
    setMappingDraft(nextDraft)
    setMappingDirty(true)
  }

  async function applyMapping() {
    if (!preview || !mappingDraft) return
    setBusy(true)
    setError('')
    try {
      const { data } = await api.post(`/imports/${preview.previewToken}/mapping`, {
        sheetName: mappingDraft.sheetName,
        headerRowIndex: mappingDraft.headerRowIndex,
        mapping: mappingDraft.mapping,
      })
      setPreview(data)
      setMappingDraft({
        sheetName: data.tabular.selectedSheet,
        headerRowIndex: data.tabular.selectedHeaderRowIndex,
        mapping: data.tabular.mapping,
      })
      setMappingDirty(false)
      setPreviewPage(1)
    } catch (requestError) {
      setError(errorText(requestError))
    } finally {
      setBusy(false)
    }
  }

  async function confirmImport() {
    if (!preview || mappingDirty || !window.confirm(`Save ${preview.validRowCount} extracted transaction rows to your local database?`)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const { data } = await api.post(`/imports/${preview.previewToken}/confirm`)
      setNotice(`${data.message} ${data.importedRows} transaction rows were saved.`)
      setPreview(null)
      setMappingDraft(null)
      setMappingDirty(false)
      await Promise.all([refreshHistory(), refreshDashboard()])
    } catch (requestError) {
      setError(errorText(requestError))
    } finally {
      setBusy(false)
    }
  }

  const visiblePreviewRows = useMemo(() => {
    if (!preview) return []
    const start = (previewPage - 1) * 25
    return preview.rows.slice(start, start + 25)
  }, [preview, previewPage])

  function goTo(nextPage) {
    setPage(nextPage)
    setError('')
    setNotice('')
    setSelectedCustomer(null)
    setSelectedProduct(null)
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">+</div>
          <div><strong>Supekar</strong><span>Sales desk</span></div>
        </div>
        <div className="nav-caption">WORKSPACE</div>
        <nav>
          {navigation.map((item) => (
            <button key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => goTo(item.id)}>
              <span className="nav-icon">{item.icon}</span>{item.label}
              {page === item.id && <span className="nav-indicator" />}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <span className="online-dot" /> Local database connected
          <small>Private · This computer only</small>
        </div>
      </aside>

      <main className="main-panel">
        <header className="topbar">
          <div className="breadcrumb">Supekar Agencies <span>/</span> {navigation.find((item) => item.id === page)?.label}</div>
          <div className="local-badge"><span className="online-dot" /> Local workspace</div>
        </header>
        <div className="content">
          {error && <div className="alert error-alert" role="alert">{error}</div>}
          {notice && <div className="alert success-alert" role="status">{notice}</div>}
          {busy && <div className="loading-line">Working with your local database…</div>}

          {page === 'dashboard' && <Dashboard data={dashboard} onImport={() => goTo('imports')} />}
          {page === 'sales' && (
            <SalesPage
              filters={salesFilters}
              onChange={(name, value) => setSalesFilters((previous) => ({ ...previous, [name]: value }))}
              onSubmit={runSalesSearch}
              data={sales}
              currentPage={salesPage}
              setPage={setSalesPage}
              busy={busy}
            />
          )}
          {page === 'customers' && (
            <CustomersPage
              customers={customers}
              search={customerSearch}
              setSearch={setCustomerSearch}
              selected={selectedCustomer}
              detail={customerDetail}
              onOpen={openCustomer}
              onBack={() => { setSelectedCustomer(null); setCustomerDetail(null) }}
            />
          )}
          {page === 'products' && (
            <ProductsPage
              products={products}
              search={productSearch}
              setSearch={setProductSearch}
              selected={selectedProduct}
              detail={productDetail}
              onOpen={openProduct}
              onBack={() => { setSelectedProduct(null); setProductDetail(null) }}
            />
          )}
          {page === 'imports' && (
            <ImportsPage
              preview={preview}
              rows={visiblePreviewRows}
              previewPage={previewPage}
              setPreviewPage={setPreviewPage}
              history={history}
              onUpload={uploadPdf}
              mappingDraft={mappingDraft}
              mappingDirty={mappingDirty}
              onMappingChange={changeMappingDraft}
              onApplyMapping={applyMapping}
              onConfirm={confirmImport}
              busy={busy}
            />
          )}
        </div>
      </main>
    </div>
  )
}

function PageHeading({ eyebrow, title, description, action }) {
  return (
    <div className="page-heading">
      <div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>
      {action}
    </div>
  )
}

function MetricCard({ label, value, note, tone = 'green' }) {
  return <article className={`metric-card ${tone}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>
}

function Dashboard({ data, onImport }) {
  if (!data) return <PageHeading eyebrow="OVERVIEW" title="Good day" description="Your sales overview will appear once the local API is ready." />
  const total = data.totals
  const maxMonthly = Math.max(1, ...data.monthlySales.map((item) => Number(item.net_sales)))
  return (
    <>
      <PageHeading
        eyebrow="OVERVIEW"
        title="Sales at a glance"
        description="A live view of transactions saved in your local database."
        action={<button className="primary-button" onClick={onImport}>＋ Import a report</button>}
      />
      <section className="metric-grid">
        <MetricCard label="Net sales" value={money(total.total_sales)} note="Sales less signed returns" />
        <MetricCard label="Medical shops" value={Number(total.medical_shops).toLocaleString('en-IN')} note="With saved transactions" tone="blue" />
        <MetricCard label="Products" value={Number(total.products).toLocaleString('en-IN')} note="In your sales history" tone="violet" />
        <MetricCard label="Sales returns" value={money(data.returns.return_amount)} note={`${data.returns.return_count} return transaction(s)`} tone="orange" />
      </section>
      <div className="dashboard-grid">
        <section className="panel monthly-panel">
          <div className="panel-heading"><div><h2>Monthly sales</h2><p>Net amount by month · returns remain negative</p></div><span className="panel-tag">12 months</span></div>
          {data.monthlySales.length ? (
            <div className="bar-list">
              {data.monthlySales.map((item) => (
                <div className="bar-row" key={`${item.year}-${item.month}`}>
                  <span>{new Date(Number(item.year), Number(item.month) - 1).toLocaleString('en', { month: 'short', year: '2-digit' })}</span>
                  <div className="bar-track"><div className="bar-fill" style={{ width: `${Math.max(1, Math.abs(Number(item.net_sales)) / maxMonthly * 100)}%` }} /></div>
                  <strong>{money(item.net_sales)}</strong>
                </div>
              ))}
            </div>
          ) : <EmptyState text="Import a PDF report to see monthly performance." />}
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h2>Top-selling products</h2><p>Ranked by net sales amount</p></div></div>
          <RankList rows={data.topSellingProducts} nameKey="product_name" amountKey="net_sales" />
        </section>
        <section className="panel">
          <div className="panel-heading"><div><h2>Top medical shops</h2><p>Ranked by net sales amount</p></div></div>
          <RankList rows={data.topMedicalShops} nameKey="medical_name" amountKey="net_sales" />
        </section>
        <section className="panel insight-panel">
          <div className="insight-icon">↗</div><div><h2>Net sales, not just invoices</h2><p>Returns are kept as negative values in every total, chart, and report.</p></div>
        </section>
      </div>
    </>
  )
}

function RankList({ rows, nameKey, amountKey }) {
  if (!rows.length) return <EmptyState text="No saved sales yet." />
  return <div className="rank-list">{rows.map((row, index) => (
    <div className="rank-row" key={row.product_id || row.customer_id}>
      <span className="rank-number">{String(index + 1).padStart(2, '0')}</span>
      <span className="rank-name">{row[nameKey]}<small>{row.quantity_sold !== undefined ? `${row.quantity_sold} units` : `${row.transaction_count} transactions`}</small></span>
      <strong>{money(row[amountKey])}</strong>
    </div>
  ))}</div>
}

function SalesPage({ filters, onChange, onSubmit, data, currentPage, setPage, busy }) {
  const fields = [
    ['medicalName', 'Medical shop', 'e.g. SHIVANSH'],
    ['productName', 'Product', 'e.g. BONULTRA'],
    ['month', 'Month', ''],
    ['year', 'Year', ''],
    ['startDate', 'From date', ''],
    ['endDate', 'To date', ''],
    ['voucherNumber', 'Voucher no.', 'e.g. SO123'],
    ['company', 'Company', 'e.g. ENE'],
    ['type', 'Transaction', ''],
  ]
  return (
    <>
      <PageHeading eyebrow="TRANSACTIONS" title="Sales records" description="Combine filters; records are queried from MySQL on the backend." />
      <form className="panel filter-panel" onSubmit={onSubmit}>
        <div className="filter-grid">
          {fields.map(([name, label, placeholder]) => (
            <label key={name}>{label}
              {name === 'type' ? (
                <select value={filters[name] || ''} onChange={(event) => onChange(name, event.target.value)}>
                  <option value="">All transactions</option><option value="sale">Sales</option><option value="return">Returns</option>
                </select>
              ) : name === 'month' ? (
                <select value={filters[name] || ''} onChange={(event) => onChange(name, event.target.value)}>
                  <option value="">Any month</option>{Array.from({ length: 12 }, (_, index) => <option value={index + 1} key={index}>{new Date(2026, index).toLocaleString('en', { month: 'long' })}</option>)}
                </select>
              ) : (
                <input
                  type={name.includes('Date') ? 'date' : name === 'year' ? 'number' : 'search'}
                  min={name === 'year' ? 1900 : undefined}
                  max={name === 'year' ? 9999 : undefined}
                  placeholder={placeholder}
                  value={filters[name] || ''}
                  onChange={(event) => onChange(name, event.target.value)}
                />
              )}
            </label>
          ))}
        </div>
        <div className="filter-actions"><span>{data.pagination.total} matching transactions</span><button className="primary-button" disabled={busy}>Apply filters</button></div>
      </form>
      <div className="panel table-panel">
        <DataTable rows={data.data} columns={saleColumns} empty="No sales records match these filters." />
        <Pagination page={currentPage} pages={data.pagination.pages} onPage={setPage} />
      </div>
    </>
  )
}

const saleColumns = [
  { key: 'voucher_date', title: 'Date', render: (row) => dateText(row.voucher_date) },
  { key: 'voucher_number', title: 'Voucher' },
  { key: 'medical_name', title: 'Medical shop' },
  { key: 'product_name', title: 'Product' },
  { key: 'company', title: 'Company' },
  { key: 'quantity', title: 'Qty', render: (row) => row.quantity ?? '—' },
  { key: 'scheme_quantity', title: 'Scheme', render: (row) => row.scheme_quantity ?? '—' },
  { key: 'amount', title: 'Amount', render: (row) => <span className={Number(row.amount) < 0 ? 'negative' : ''}>{row.amount == null ? '—' : money(row.amount)}</span> },
]

function CustomersPage({ customers, search, setSearch, selected, detail, onOpen, onBack }) {
  if (selected) return (
    <>
      <button className="back-button" onClick={onBack}>← All medical shops</button>
      <PageHeading eyebrow="MEDICAL SHOP" title={selected.display_name} description="Purchase history and monthly net sales." />
      {detail && <>
        <section className="metric-grid compact">
          <MetricCard label="Net sales" value={money(detail.summary.net_sales)} note="After returns" />
          <MetricCard label="Transactions" value={detail.summary.transaction_count} note="Saved purchase lines" tone="blue" />
          <MetricCard label="Return amount" value={money(detail.summary.returns_amount)} note="Signed negative total" tone="orange" />
        </section>
        <div className="detail-grid">
          <section className="panel table-panel"><PanelTitle title="Product-wise purchases" /><DataTable rows={detail.productPurchases} columns={[
            { key: 'product_name', title: 'Product' }, { key: 'quantity', title: 'Net quantity' }, { key: 'net_sales', title: 'Net sales', render: (row) => money(row.net_sales) },
          ]} empty="No purchase history." /></section>
          <section className="panel table-panel"><PanelTitle title="Monthly sales" /><DataTable rows={detail.monthlySales} columns={[
            { key: 'month', title: 'Month', render: (row) => `${String(row.month).padStart(2, '0')}/${row.year}` }, { key: 'net_sales', title: 'Net sales', render: (row) => money(row.net_sales) },
          ]} empty="No monthly history." /></section>
        </div>
        <section className="panel table-panel history-panel"><PanelTitle title="Purchase history · latest 100 rows" /><DataTable rows={detail.purchaseHistory} columns={[
          { key: 'voucher_date', title: 'Date', render: (row) => dateText(row.voucher_date) },
          { key: 'voucher_number', title: 'Voucher' }, { key: 'product_name', title: 'Product' },
          { key: 'company', title: 'Company' }, { key: 'quantity', title: 'Qty', render: (row) => <span className={Number(row.quantity) < 0 ? 'negative' : ''}>{row.quantity ?? '—'}</span> },
          { key: 'scheme_quantity', title: 'Scheme qty', render: (row) => row.scheme_quantity ?? '—' },
          { key: 'amount', title: 'Amount', render: (row) => <span className={Number(row.amount) < 0 ? 'negative' : ''}>{row.amount == null ? '—' : money(row.amount)}</span> },
        ]} empty="No purchase history." /></section>
      </>}
    </>
  )
  return (
    <>
      <PageHeading eyebrow="CUSTOMERS" title="Medical shops" description="Search shops and open a complete purchase profile." />
      <div className="toolbar"><input className="search-input" type="search" placeholder="Search medical shop name…" value={search} onChange={(event) => setSearch(event.target.value)} /><span>{customers.length} shown</span></div>
      <div className="panel table-panel"><DataTable rows={customers} columns={[
        { key: 'display_name', title: 'Medical shop', render: (row) => <button className="link-button" onClick={() => onOpen(row)}>{row.display_name}</button> },
        { key: 'transaction_count', title: 'Transactions' }, { key: 'net_sales', title: 'Net sales', render: (row) => money(row.net_sales) },
      ]} empty="No matching medical shops." /></div>
    </>
  )
}

function ProductsPage({ products, search, setSearch, selected, detail, onOpen, onBack }) {
  if (selected) return (
    <>
      <button className="back-button" onClick={onBack}>← All products</button>
      <PageHeading eyebrow="PRODUCT DETAIL" title={selected.display_name} description="Sales performance, returns, and medical-wise purchases." />
      {detail && <>
        <section className="metric-grid compact">
          <MetricCard label="Net sales" value={money(detail.summary.net_sales)} note="After returns" />
          <MetricCard label="Net quantity" value={detail.summary.net_quantity} note="Signed units" tone="blue" />
          <MetricCard label="Return amount" value={money(detail.summary.returns_amount)} note="Signed negative total" tone="orange" />
        </section>
        <div className="detail-grid">
          <section className="panel table-panel"><PanelTitle title="Medical-wise purchases" /><DataTable rows={detail.medicalPurchases} columns={[
            { key: 'medical_name', title: 'Medical shop' }, { key: 'quantity', title: 'Net quantity' }, { key: 'net_sales', title: 'Net sales', render: (row) => money(row.net_sales) },
          ]} empty="No purchase history." /></section>
          <section className="panel table-panel"><PanelTitle title="Monthly performance" /><DataTable rows={detail.monthlyPerformance} columns={[
            { key: 'month', title: 'Month', render: (row) => `${String(row.month).padStart(2, '0')}/${row.year}` }, { key: 'quantity', title: 'Quantity' }, { key: 'net_sales', title: 'Net sales', render: (row) => money(row.net_sales) },
          ]} empty="No monthly history." /></section>
        </div>
      </>}
    </>
  )
  return (
    <>
      <PageHeading eyebrow="CATALOG" title="Products" description="Product sales and performance from saved transactions." />
      <div className="toolbar"><input className="search-input" type="search" placeholder="Search product name…" value={search} onChange={(event) => setSearch(event.target.value)} /><span>{products.length} shown</span></div>
      <div className="panel table-panel"><DataTable rows={products} columns={[
        { key: 'display_name', title: 'Product', render: (row) => <button className="link-button" onClick={() => onOpen(row)}>{row.display_name}</button> },
        { key: 'quantity_sold', title: 'Net quantity' }, { key: 'transaction_count', title: 'Transactions' }, { key: 'net_sales', title: 'Net sales', render: (row) => money(row.net_sales) },
      ]} empty="No matching products." /></div>
    </>
  )
}

function ImportsPage({
  preview, rows, previewPage, setPreviewPage, history, onUpload,
  mappingDraft, mappingDirty, onMappingChange, onApplyMapping, onConfirm, busy,
}) {
  const mappingFields = [
    ['customerName', 'Medical shop/customer', true],
    ['productName', 'Product', true],
    ['company', 'Company', false],
    ['voucherDate', 'Voucher date', false],
    ['voucherNumber', 'Voucher number', false],
    ['quantity', 'Quantity', false],
    ['schemeQuantity', 'Scheme quantity', false],
    ['schemeDiscount', 'Scheme discount', false],
    ['amount', 'Amount', false],
  ]
  const selectedSheet = preview?.tabular?.sheets.find((sheet) => sheet.name === mappingDraft?.sheetName)
  const selectedHeader = selectedSheet?.candidates.find((candidate) =>
    candidate.headerRowIndex === Number(mappingDraft?.headerRowIndex)
  )

  return (
    <>
      <PageHeading eyebrow="DATA IMPORT" title="Import a sales report" description="Extract, review, validate, and then save transaction rows to MySQL." />
      <section className="upload-panel panel">
        <div className="upload-symbol">FILE</div>
        <div className="upload-copy"><h2>Choose a monthly report</h2><p>PDF, CSV, TSV, Excel (.xls, .xlsx, .xlsm), or OpenDocument (.ods) · Up to 15 MB · Only extracted transaction rows are saved.</p></div>
        <label className="primary-button upload-button">{busy ? 'Please wait…' : 'Choose file'}<input type="file" accept=".pdf,.csv,.tsv,.xls,.xlsx,.xlsm,.ods,application/pdf,text/csv" disabled={busy} onChange={onUpload} /></label>
      </section>
      {preview && (
        <section className="panel preview-panel">
          <div className="panel-heading preview-heading">
            <div><div className="eyebrow">PREVIEW · {preview.filename}</div><h2>Review extracted transactions</h2><p>{preview.format} · {dateText(preview.reportPeriodStart)} – {dateText(preview.reportPeriodEnd)}{preview.pageCount ? ` · ${preview.pageCount} pages` : ''}</p></div>
            <button className="primary-button" onClick={onConfirm} disabled={busy || mappingDirty || preview.invalidRowCount > 0}>Confirm &amp; save {preview.validRowCount} rows</button>
          </div>
          {preview.tabular && mappingDraft && (
            <div className="mapping-panel">
              <div><h3>Match your file columns</h3><p>Check the suggested mapping. Customer can be mapped from a column or detected from “Customer:” section headings. Product is required; other fields may be left unmapped.</p></div>
              <div className="mapping-selects">
                <label>Worksheet
                  <select value={mappingDraft.sheetName} disabled={busy} onChange={(event) => {
                    const sheet = preview.tabular.sheets.find((item) => item.name === event.target.value)
                    const candidate = sheet?.candidates[0]
                    if (candidate) onMappingChange({
                      sheetName: sheet.name,
                      headerRowIndex: candidate.headerRowIndex,
                      mapping: candidate.mapping,
                    })
                  }}>
                    {preview.tabular.sheets.map((sheet) => <option key={sheet.name} value={sheet.name}>{sheet.name}</option>)}
                  </select>
                </label>
                <label>Header row
                  <select value={mappingDraft.headerRowIndex} disabled={busy || !selectedSheet} onChange={(event) => {
                    const candidate = selectedSheet?.candidates.find((item) => item.headerRowIndex === Number(event.target.value))
                    if (candidate) onMappingChange({ ...mappingDraft, headerRowIndex: candidate.headerRowIndex, mapping: candidate.mapping })
                  }}>
                    {selectedSheet?.candidates.map((candidate) => (
                      <option key={candidate.headerRowIndex} value={candidate.headerRowIndex}>
                        Row {candidate.headerRowIndex + 1}: {candidate.headers.filter((header) => !header.startsWith('Column ')).slice(0, 5).join(' · ')}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="mapping-grid">
                {mappingFields.map(([field, label, required]) => (
                  <label key={field}>{label}{required ? ' *' : ''}
                    <select value={mappingDraft.mapping[field] ?? ''} disabled={busy || !selectedHeader} onChange={(event) => onMappingChange({
                      ...mappingDraft,
                      mapping: { ...mappingDraft.mapping, [field]: event.target.value === '' ? null : Number(event.target.value) },
                    })}>
                      <option value="">Not mapped</option>
                      {selectedHeader?.headers.map((header, index) => <option key={`${field}-${index}`} value={index}>{header}</option>)}
                    </select>
                  </label>
                ))}
              </div>
              <button className="secondary-button" onClick={onApplyMapping} disabled={busy || !mappingDirty}>
                {busy ? 'Applying…' : 'Apply mapping and refresh preview'}
              </button>
              {mappingDirty && <span className="mapping-notice">Apply your column changes to refresh the preview before saving.</span>}
            </div>
          )}
          <div className="validation-grid">
            <div><strong>{preview.parsedRowCount}</strong><span>Rows found</span></div>
            <div><strong className={preview.invalidRowCount ? 'negative' : 'positive'}>{preview.validRowCount}</strong><span>Valid rows</span></div>
            <div><strong className={preview.invalidRowCount ? 'negative' : ''}>{preview.invalidRowCount}</strong><span>Rows with errors</span></div>
            <div><strong>{money(preview.parsedAmountTotal)}</strong><span>Extracted amount total</span></div>
            <div><strong>{preview.printedReportTotal == null ? '—' : money(preview.printedReportTotal)}</strong><span>PDF printed total</span></div>
          </div>
          {preview.reconciliationDifference != null && (
            <div className={`reconciliation ${preview.reconciliationDifference === 0 ? 'positive' : 'negative'}`}>
              {preview.reconciliationDifference === 0 ? '✓ ' : '⚠ '}
              Total difference: {money(preview.reconciliationDifference)}
            </div>
          )}
          {preview.invalidRowCount > 0 && (
            <div className="alert error-alert">
              Some rows are missing the required medical shop/customer or product. {preview.tabular
                ? 'Check the column mapping above, then apply it to refresh the preview.'
                : 'Check the PDF rows and verify this report uses the expected table layout.'}
              {' '}Rows with unresolved required fields will not be saved.
            </div>
          )}
          <div className="table-scroll"><table><thead><tr>{[preview.format === 'PDF' ? 'Page' : 'Source row', 'Medical shop', 'Product', 'Co.', 'Date', 'Voucher', 'Qty', 'Scheme qty', 'Scheme disc', 'Amount', 'Validation'].map((head) => <th key={head}>{head}</th>)}</tr></thead>
            <tbody>{rows.map((row) => <tr key={row.sourceRowNumber}>
              <td>{row.sourcePage ?? row.sourceRowNumber}</td><td>{row.customerName}</td><td>{row.productName}</td><td>{row.company || '—'}</td>
              <td>{dateText(row.voucherDate)}</td><td>{row.voucherNumber || '—'}</td><td className={Number(row.quantity) < 0 ? 'negative' : ''}>{row.quantity ?? '—'}</td>
              <td>{row.schemeQuantity ?? '—'}</td><td>{row.schemeDiscount ?? '—'}</td>
              <td className={Number(row.amount) < 0 ? 'negative' : ''}>{row.amount == null ? '—' : money(row.amount)}</td>
              <td>{row.errors.length ? <span className="status-pill status-error">{row.errors.join(' ')}</span> : row.warnings.length ? <button className="warning-chip" title={row.warnings.join(' ')} onClick={() => window.alert(row.warnings.join('\n'))}>Review {row.warnings.length} note(s)</button> : <span className="status-pill status-ok">Valid</span>}</td>
            </tr>)}</tbody></table></div>
          <Pagination page={previewPage} pages={Math.ceil(preview.parsedRowCount / 25)} onPage={setPreviewPage} />
        </section>
      )}
      <section className="panel table-panel history-panel">
        <div className="panel-heading"><div><h2>Import history</h2><p>Previously confirmed local imports</p></div></div>
        <DataTable rows={history} columns={[
          { key: 'original_filename', title: 'File' },
          { key: 'report_period_start', title: 'Period', render: (row) => `${dateText(row.report_period_start)} – ${dateText(row.report_period_end)}` },
          { key: 'valid_row_count', title: 'Rows saved' },
          { key: 'imported_amount_total', title: 'Net amount', render: (row) => money(row.imported_amount_total) },
          { key: 'created_at', title: 'Imported', render: (row) => dateText(row.created_at) },
        ]} empty="No reports imported yet." />
      </section>
    </>
  )
}

function PanelTitle({ title }) { return <div className="panel-heading"><div><h2>{title}</h2></div></div> }

function DataTable({ rows, columns, empty }) {
  if (!rows.length) return <EmptyState text={empty} />
  return (
    <div className="table-scroll"><table><thead><tr>{columns.map((column) => <th key={column.key}>{column.title}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={row.transaction_id || row.product_id || row.customer_id || row.import_batch_id || `${row.year}-${row.month}-${index}`}>
        {columns.map((column) => <td key={column.key}>{column.render ? column.render(row) : row[column.key] ?? '—'}</td>)}
      </tr>)}</tbody>
    </table></div>
  )
}

function Pagination({ page, pages, onPage }) {
  if (pages <= 1) return null
  return <div className="pagination"><button onClick={() => onPage(Math.max(1, page - 1))} disabled={page <= 1}>Previous</button><span>Page {page} of {pages}</span><button onClick={() => onPage(Math.min(pages, page + 1))} disabled={page >= pages}>Next</button></div>
}

function EmptyState({ text }) { return <div className="empty-state">{text}</div> }

export default App
