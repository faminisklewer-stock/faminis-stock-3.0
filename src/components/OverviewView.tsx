import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ChevronDown, Package, Plus, Search, ShoppingCart, TrendingDown, TrendingUp, Truck } from 'lucide-react'
import { supabase } from '../lib/supabase'
import type { Profile } from '../lib/supabase'
import { DATA_CHANGED_EVENT } from '../lib/brand'
import { fetchAllPages } from '../lib/catalog'
import type { LocationOption } from '../lib/catalog'
import { ShopfrontIllustration } from './Illustrations'
import { ProductThumb } from './ProductThumb'
import { useProductImageUrls } from '../lib/productImages'

export type OverviewPeriod = 'daily' | 'weekly' | 'monthly'
type SaleType = 'ECER' | 'GROSIR' | 'MARKETPLACE' | 'FREE_SAMPLE' | 'TIKTOK' | 'SHOPEE'

type OverviewSale = { id: string; invoice_no: string; location_id: string; grand_total: number; created_at: string; sale_type?: SaleType | null; cancelled_at?: string | null }

export type OverviewData = {
  products: Array<{ id: string; name: string; sku?: string; active: boolean; image_path?: string | null }>
  stock: Array<{ product_id: string; location_id: string; quantity: number }>
  locations: LocationOption[]
  transfers: Array<{ id: string; source_location_id: string; destination_location_id: string; status: string }>
  lowStockThreshold: number
}

type Props = {
  profile: Profile
  data: OverviewData
  dataState: 'loading' | 'ready' | 'error'
  location: string
  onLocationChange: (locationId: string) => void
  period: OverviewPeriod
  onPeriodChange: (period: OverviewPeriod) => void
  periodRange: { start: Date; end: Date }
  periodRangeLabel: string
  onNavigate: (menu: string) => void
  onExportCsv: () => void
  onExportPdf: () => void
}

const OPEN_TRANSFER_STATUSES = new Set(['DRAFT', 'REQUESTED', 'APPROVED', 'SHIPPED', 'RECEIVED'])
const PERIOD_OPTIONS: Array<{ id: OverviewPeriod; label: string; noun: string; compare: string }> = [
  { id: 'daily', label: 'Hari ini', noun: 'hari ini', compare: 'dibanding kemarin di jam yang sama' },
  { id: 'weekly', label: 'Minggu ini', noun: 'minggu ini', compare: 'dibanding minggu lalu di hari yang sama' },
  { id: 'monthly', label: 'Bulan ini', noun: 'bulan ini', compare: 'dibanding bulan lalu di tanggal yang sama' },
]
const SALE_TYPE_LABELS: Record<SaleType, string> = { ECER: 'Ecer', GROSIR: 'Grosir', MARKETPLACE: 'Marketplace', FREE_SAMPLE: 'Free sample', TIKTOK: 'TikTok', SHOPEE: 'Shopee' }

const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const compact = new Intl.NumberFormat('id-ID', { notation: 'compact', maximumFractionDigits: 1 })
const number = new Intl.NumberFormat('id-ID')
const formatCurrency = (value: number) => currency.format(value)
const formatCompactCurrency = (value: number) => (value === 0 ? 'Rp 0' : `Rp ${compact.format(value)}`)

function greeting(now: Date) {
  const hour = now.getHours()
  if (hour < 11) return 'Selamat pagi'
  if (hour < 15) return 'Selamat siang'
  if (hour < 18) return 'Selamat sore'
  return 'Selamat malam'
}

function monthKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

// Rounds the chart ceiling up to 1, 2, 2.5 or 5 times a power of ten.
function niceCeiling(value: number) {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= value) ?? 10
  return step * power
}

function percentChange(current: number, previous: number) {
  if (previous <= 0) return null
  return Math.round(((current - previous) / previous) * 100)
}

function ChangeBadge({ change, description, onDark = false }: { change: number | null; description: string; onDark?: boolean }) {
  if (change === null) return <span className="change-note">Belum ada data pembanding</span>
  const up = change > 0
  const Icon = up ? TrendingUp : TrendingDown
  return (
    <span className={`change-badge ${up ? 'up' : 'flat'} ${onDark ? 'on-dark' : ''}`}>
      {change !== 0 && <Icon size={13} aria-hidden="true" />}
      <strong>{up ? '+' : ''}{change}%</strong>
      <span>{description}</span>
    </span>
  )
}

export function OverviewView({ profile, data, dataState, location, onLocationChange, period, onPeriodChange, periodRange, periodRangeLabel, onNavigate, onExportCsv, onExportPdf }: Props) {
  const [sales, setSales] = useState<OverviewSale[]>([])
  const [salesState, setSalesState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [search, setSearch] = useState('')
  const productImageUrl = useProductImageUrls(data.products.map((product) => product.image_path))
  const [stockFilter, setStockFilter] = useState<'restock' | 'all'>('restock')
  const [exportOpen, setExportOpen] = useState(false)
  const exportRef = useRef<HTMLDivElement>(null)
  const now = useMemo(() => new Date(), [])
  const historyStart = useMemo(() => new Date(now.getFullYear(), now.getMonth() - 11, 1), [now])
  const currentMonthKey = monthKey(now)
  const [selectedMonth, setSelectedMonth] = useState(currentMonthKey)

  useEffect(() => {
    const client = supabase
    if (!client) return
    let mounted = true
    const load = async () => {
      setSalesState((state) => (state === 'ready' ? state : 'loading'))
      const result = await fetchAllPages<OverviewSale>((from, to) => client
        .from('transactions')
        .select('id, invoice_no, location_id, grand_total, created_at, sale_type, cancelled_at')
        .gte('created_at', historyStart.toISOString())
        .is('cancelled_at', null)
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to))
      if (!mounted) return
      if (result.error) { setSalesState('error'); return }
      setSales(result.data ?? [])
      setSalesState('ready')
    }
    void load()
    const refresh = () => { void load() }
    window.addEventListener(DATA_CHANGED_EVENT, refresh)
    return () => { mounted = false; window.removeEventListener(DATA_CHANGED_EVENT, refresh) }
  }, [historyStart])

  useEffect(() => {
    if (!exportOpen) return
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !exportRef.current?.contains(event.target as Node)) setExportOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close) }
  }, [exportOpen])

  const locationId = location === 'all' ? null : location
  const locationName = (id: string) => data.locations.find((item) => item.id === id)?.name ?? 'Lokasi lain'
  const scopedSales = sales.filter((sale) => !sale.cancelled_at && (!locationId || sale.location_id === locationId))
  const periodOption = PERIOD_OPTIONS.find((option) => option.id === period) ?? PERIOD_OPTIONS[0]

  // Current period so far, and the same elapsed span of the previous period.
  const startTime = periodRange.start.getTime()
  const elapsed = Math.min(now.getTime(), periodRange.end.getTime()) - startTime
  const previousStart = new Date(periodRange.start)
  if (period === 'daily') previousStart.setDate(previousStart.getDate() - 1)
  if (period === 'weekly') previousStart.setDate(previousStart.getDate() - 7)
  if (period === 'monthly') previousStart.setMonth(previousStart.getMonth() - 1)
  const previousStartTime = previousStart.getTime()
  let periodRevenue = 0
  let periodCount = 0
  let previousRevenue = 0
  for (const sale of scopedSales) {
    const time = new Date(sale.created_at).getTime()
    if (time >= startTime && time < periodRange.end.getTime()) { periodRevenue += Number(sale.grand_total); if (sale.sale_type !== 'FREE_SAMPLE') periodCount += 1 }
    else if (time >= previousStartTime && time < previousStartTime + elapsed) previousRevenue += Number(sale.grand_total)
  }
  const previousCovered = previousStartTime >= historyStart.getTime()
  const periodChange = previousCovered ? percentChange(periodRevenue, previousRevenue) : null

  const months = Array.from({ length: 12 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth() - 11 + index, 1)
    return { key: monthKey(date), date, total: 0, count: 0, byType: { ECER: 0, GROSIR: 0, MARKETPLACE: 0, FREE_SAMPLE: 0, TIKTOK: 0, SHOPEE: 0 } as Record<SaleType, number>, byLocation: new Map<string, number>() }
  })
  const monthIndex = new Map(months.map((month, index) => [month.key, index]))
  for (const sale of scopedSales) {
    const index = monthIndex.get(monthKey(new Date(sale.created_at)))
    if (index === undefined) continue
    const month = months[index]
    const amount = Number(sale.grand_total)
    month.total += amount
    // Free samples carry no money and are not sales, so they stay out of the transaction count.
    if (sale.sale_type !== 'FREE_SAMPLE') month.count += 1
    month.byType[sale.sale_type ?? 'ECER'] += amount
    month.byLocation.set(sale.location_id, (month.byLocation.get(sale.location_id) ?? 0) + amount)
  }
  const chartCeiling = niceCeiling(Math.max(...months.map((month) => month.total)))
  const selectedIndex = monthIndex.get(selectedMonth) ?? months.length - 1
  const selected = months[selectedIndex]
  const previousMonth = selectedIndex > 0 ? months[selectedIndex - 1] : null
  const monthChange = previousMonth ? percentChange(selected.total, previousMonth.total) : null
  const typeRows = [
    { label: 'Ecer', value: selected.byType.ECER },
    { label: 'Grosir', value: selected.byType.GROSIR },
    { label: 'Marketplace', value: selected.byType.MARKETPLACE + selected.byType.TIKTOK + selected.byType.SHOPEE, optional: true },
  ].filter((row) => !row.optional || row.value > 0)
  const locationRows = [...selected.byLocation.entries()].map(([id, value]) => ({ id, label: locationName(id), value })).sort((a, b) => b.value - a.value)

  const activeProducts = data.products.filter((product) => product.active)
  const activeLocationIds = new Set(data.locations.map((item) => item.id))
  const stockByProduct = new Map<string, number>()
  for (const row of data.stock) {
    if (!activeLocationIds.has(row.location_id) || (locationId && row.location_id !== locationId)) continue
    stockByProduct.set(row.product_id, (stockByProduct.get(row.product_id) ?? 0) + Number(row.quantity))
  }
  const threshold = data.lowStockThreshold
  const stockRows = activeProducts
    .map((product) => {
      const quantity = stockByProduct.get(product.id) ?? 0
      const status = quantity <= 0 ? 'empty' as const : quantity <= threshold ? 'low' as const : 'safe' as const
      return { ...product, quantity, status }
    })
    .sort((a, b) => a.quantity - b.quantity || a.name.localeCompare(b.name, 'id'))
  const restockCount = stockRows.filter((row) => row.status !== 'safe').length
  const totalStock = stockRows.reduce((sum, row) => sum + row.quantity, 0)
  const searchText = search.trim().toLowerCase()
  const visibleStockRows = stockRows
    .filter((row) => (stockFilter === 'all' || searchText ? true : row.status !== 'safe'))
    .filter((row) => !searchText || `${row.name} ${row.sku ?? ''}`.toLowerCase().includes(searchText))
  const openTransfers = data.transfers.filter((transfer) => OPEN_TRANSFER_STATUSES.has(transfer.status) && (!locationId || transfer.source_location_id === locationId || transfer.destination_location_id === locationId))
  const shippingCount = openTransfers.filter((transfer) => transfer.status === 'SHIPPED').length
  const recentSales = scopedSales.slice(0, 6)
  const firstName = profile.full_name.split(' ')[0]
  const loadingData = dataState === 'loading'
  const scopeLabel = locationId ? locationName(locationId) : `${data.locations.length} lokasi`

  return (
    <section className="overview" aria-busy={loadingData || salesState === 'loading'}>
      <div className="overview-banner">
        <ShopfrontIllustration className="banner-art" />
        <div className="banner-copy">
          <p>{now.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</p>
          <h1>{greeting(now)}, {firstName}</h1>
        </div>
        <div className="banner-bar">
          <label className="banner-search">
            <Search size={17} aria-hidden="true" />
            <span className="visually-hidden">Cari produk</span>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari nama produk atau SKU" />
          </label>
          <div className="banner-actions">
            <div className="menu-anchor" ref={exportRef}>
              <button type="button" className="button button-secondary" aria-haspopup="menu" aria-expanded={exportOpen} onClick={() => setExportOpen((open) => !open)}>
                <ArrowDownToLine size={16} aria-hidden="true" />Ekspor laporan<ChevronDown size={15} aria-hidden="true" />
              </button>
              {exportOpen && (
                <div className="menu-popover" role="menu">
                  <button type="button" role="menuitem" onClick={() => { setExportOpen(false); onExportCsv() }}>Unduh CSV</button>
                  <button type="button" role="menuitem" onClick={() => { setExportOpen(false); onExportPdf() }}>Unduh PDF</button>
                </div>
              )}
            </div>
            <button type="button" className="button button-primary" onClick={() => onNavigate('Produk')}><Plus size={17} aria-hidden="true" />Tambah produk</button>
          </div>
        </div>
      </div>

      <div className="overview-toolbar">
        <div className="segmented" role="group" aria-label="Periode ringkasan">
          {PERIOD_OPTIONS.map((option) => (
            <button key={option.id} type="button" aria-pressed={period === option.id} onClick={() => onPeriodChange(option.id)}>{option.label}</button>
          ))}
        </div>
        <span className="toolbar-range">{periodRangeLabel}</span>
        <label className="toolbar-select">
          <span>Lokasi</span>
          <select value={location} onChange={(event) => onLocationChange(event.target.value)}>
            <option value="all">Semua lokasi</option>
            {data.locations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </label>
      </div>

      {(dataState === 'error' || salesState === 'error') && (
        <div className="data-error" role="alert">Sebagian data ringkasan gagal dimuat. Periksa koneksi internet, lalu muat ulang halaman.</div>
      )}

      <div className="overview-metrics">
        <article className="metric metric-highlight">
          <p>Omzet {periodOption.noun}</p>
          <strong>{salesState === 'loading' ? 'Memuat...' : formatCurrency(periodRevenue)}</strong>
          {salesState === 'ready' && <ChangeBadge change={periodChange} description={periodOption.compare} onDark />}
          <small>{salesState === 'ready' ? `${number.format(periodCount)} transaksi · ${scopeLabel}` : scopeLabel}</small>
        </article>
        <article className="metric">
          <span className="metric-glyph" aria-hidden="true"><Package size={18} /></span>
          <p>Total stok</p>
          <strong>{loadingData ? 'Memuat...' : `${number.format(totalStock)} pcs`}</strong>
          <small>{scopeLabel}</small>
        </article>
        <article className="metric">
          <span className="metric-glyph" aria-hidden="true"><ShoppingCart size={18} /></span>
          <p>Produk aktif</p>
          <strong>{loadingData ? 'Memuat...' : number.format(activeProducts.length)}</strong>
          <small className={restockCount ? 'text-warning' : ''}>{loadingData ? ' ' : restockCount ? `${restockCount} perlu restok` : 'Semua stok aman'}</small>
        </article>
        <button type="button" className="metric metric-link" onClick={() => onNavigate('Transfer')}>
          <span className="metric-glyph" aria-hidden="true"><Truck size={18} /></span>
          <p>Transfer berjalan</p>
          <strong>{loadingData ? 'Memuat...' : number.format(openTransfers.length)}</strong>
          <small>{loadingData ? ' ' : shippingCount ? `${shippingCount} sedang dikirim` : 'Buka daftar transfer'}</small>
        </button>
      </div>

      <div className="overview-sales">
        <div className="panel sales-chart-panel">
          <div className="panel-heading">
            <div>
              <h2>Omzet per bulan</h2>
              <p>12 bulan terakhir · {locationId ? locationName(locationId) : 'semua lokasi'}. Pilih batang untuk melihat rinciannya.</p>
            </div>
          </div>
          {salesState === 'loading' ? <div className="empty-state">Memuat penjualan 12 bulan terakhir...</div> : (
            <div className="bar-chart">
              <div className="bar-chart-axis" aria-hidden="true">
                <span>{formatCompactCurrency(chartCeiling)}</span>
                <span>{formatCompactCurrency(chartCeiling / 2)}</span>
                <span>Rp 0</span>
              </div>
              <div className="bar-chart-plot">
                {months.map((month) => {
                  const height = month.total > 0 ? Math.max(3, (month.total / chartCeiling) * 100) : 0
                  const isSelected = month.key === selected.key
                  const label = month.date.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
                  return (
                    <button
                      key={month.key}
                      type="button"
                      className={`bar-column ${isSelected ? 'selected' : ''}`}
                      aria-pressed={isSelected}
                      aria-label={`${label}: ${formatCurrency(month.total)}`}
                      onClick={() => setSelectedMonth(month.key)}
                    >
                      <span className="bar-tip" aria-hidden="true">{formatCompactCurrency(month.total)}</span>
                      <span className="bar-track"><span className="bar-fill" style={{ height: `${height}%` }} /></span>
                      <span className="bar-label" aria-hidden="true">{month.date.toLocaleDateString('id-ID', { month: 'short' })}</span>
                    </button>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <div className="panel month-panel">
          <div className="month-panel-heading">
            <h2>{selected.date.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}</h2>
            {salesState === 'ready' && previousMonth && <ChangeBadge change={monthChange} description="dibanding bulan sebelumnya" />}
          </div>
          <strong className="month-total">{salesState === 'loading' ? 'Memuat...' : formatCurrency(selected.total)}</strong>
          <p className="month-count">{number.format(selected.count)} transaksi</p>
          {salesState === 'ready' && selected.total === 0 ? <p className="empty-note">Belum ada penjualan di bulan ini.</p> : (
            <>
              <div className="share-list" aria-label="Omzet per jenis penjualan">
                {typeRows.map((row) => (
                  <div className="share-row" key={row.label}>
                    <div><span>{row.label}</span><strong>{formatCurrency(row.value)}</strong></div>
                    <div className="share-track"><i style={{ width: `${selected.total ? (row.value / selected.total) * 100 : 0}%` }} /></div>
                  </div>
                ))}
              </div>
              {!locationId && locationRows.length > 1 && (
                <div className="share-list share-list-locations" aria-label="Omzet per lokasi">
                  <h3>Per lokasi</h3>
                  {locationRows.map((row) => (
                    <div className="share-row compact" key={row.id}>
                      <div><span>{row.label}</span><strong>{formatCompactCurrency(row.value)}</strong></div>
                      <div className="share-track"><i style={{ width: `${(row.value / selected.total) * 100}%` }} /></div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      <div className="overview-lower">
        <div className="panel stock-watch">
          <div className="panel-heading">
            <div>
              <h2>Stok produk</h2>
              <p>{searchText ? `Hasil pencarian "${search.trim()}"` : stockFilter === 'restock' ? `Habis atau di bawah ${number.format(threshold)} pcs` : 'Diurutkan dari stok paling sedikit'}</p>
            </div>
            <div className="segmented segmented-small" role="group" aria-label="Filter stok">
              <button type="button" aria-pressed={stockFilter === 'restock'} onClick={() => setStockFilter('restock')}>Perlu restok{restockCount ? ` (${restockCount})` : ''}</button>
              <button type="button" aria-pressed={stockFilter === 'all'} onClick={() => setStockFilter('all')}>Semua</button>
            </div>
          </div>
          {loadingData ? <div className="empty-state">Memuat stok produk...</div> : activeProducts.length === 0 ? (
            <div className="empty-state">
              <p>Belum ada produk aktif. Tambahkan produk agar stoknya bisa dipantau di sini.</p>
              <button type="button" className="button button-primary" onClick={() => onNavigate('Produk')}><Plus size={16} aria-hidden="true" />Tambah produk</button>
            </div>
          ) : visibleStockRows.length === 0 ? (
            <div className="empty-state">{searchText ? 'Tidak ada produk yang cocok dengan pencarian.' : `Semua produk punya stok di atas ${number.format(threshold)} pcs.`}</div>
          ) : (
            <ul className="stock-cards">
              {visibleStockRows.slice(0, 8).map((row) => (
                <li key={row.id} className="stock-card">
                  <ProductThumb name={row.name} url={productImageUrl(row.image_path)} />
                  <div className="stock-card-body">
                    <strong title={row.name}>{row.name}</strong>
                    <small>{row.sku}</small>
                  </div>
                  <div className="stock-card-side">
                    <strong>{number.format(row.quantity)} <small>pcs</small></strong>
                    <span className={`badge badge-${row.status}`}>{row.status === 'empty' ? 'Habis' : row.status === 'low' ? 'Stok menipis' : 'Aman'}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {visibleStockRows.length > 8 && <p className="list-more">{visibleStockRows.length - 8} produk lain tidak ditampilkan.</p>}
          <button type="button" className="text-button" onClick={() => onNavigate('Stok')}>Buka halaman stok</button>
        </div>

        <div className="panel recent-panel">
          <div className="panel-heading">
            <div>
              <h2>Penjualan terbaru</h2>
              <p>{locationId ? locationName(locationId) : 'Semua lokasi'}</p>
            </div>
          </div>
          {salesState === 'loading' ? <div className="empty-state">Memuat penjualan...</div> : recentSales.length === 0 ? (
            <div className="empty-state">
              <p>Belum ada penjualan dalam 12 bulan terakhir. Transaksi dari menu Kasir akan muncul di sini.</p>
              <button type="button" className="button button-secondary" onClick={() => onNavigate('Kasir')}>Buka kasir</button>
            </div>
          ) : (
            <ul className="recent-list">
              {recentSales.map((sale) => (
                <li key={sale.id}>
                  <div>
                    <strong>{sale.invoice_no}</strong>
                    <small>{locationName(sale.location_id)} · {new Date(sale.created_at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
                  </div>
                  <div className="recent-side">
                    <strong>{formatCurrency(Number(sale.grand_total))}</strong>
                    <span className="badge badge-neutral">{SALE_TYPE_LABELS[sale.sale_type ?? 'ECER']}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <button type="button" className="text-button" onClick={() => onNavigate('Laporan Penjualan')}>Buka laporan penjualan</button>
        </div>
      </div>
    </section>
  )
}
