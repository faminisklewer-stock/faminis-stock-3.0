import { useEffect, useState } from 'react'
import { ArrowDownToLine, Search } from 'lucide-react'
import type { Profile } from '../lib/supabase'
import type { LocationOption } from '../lib/catalog'
import { ROLE_LABELS } from '../lib/roles'
import { fetchPurchaseLines, lineNominal } from '../lib/purchases'
import type { PurchaseLine } from '../lib/purchases'
import { downloadReportCsv, downloadReportPdf, reportFileStem } from '../lib/reportExport'
import { STORE_NAME } from '../lib/brand'
import type { ReportDocument } from '../lib/reportExport'

type Period = 'daily' | 'weekly' | 'monthly' | 'custom'
type ProductInfo = { id: string; name: string; sku?: string }

const currency = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })
const number = new Intl.NumberFormat('id-ID')
const formatDate = (date: Date) => date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
const monthValue = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`

function periodRange(period: Period, month: string, customFrom: string, customTo: string): { from: Date; to: Date; label: string } | null {
  const now = new Date()
  if (period === 'daily') {
    const from = new Date(now); from.setHours(0, 0, 0, 0)
    return { from, to: now, label: `Harian: ${formatDate(from)}` }
  }
  if (period === 'weekly') {
    const from = new Date(now); from.setDate(now.getDate() - ((now.getDay() + 6) % 7)); from.setHours(0, 0, 0, 0)
    return { from, to: now, label: `Mingguan: ${formatDate(from)} - ${formatDate(now)}` }
  }
  if (period === 'monthly') {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month)
    if (!match) return null
    const from = new Date(Number(match[1]), Number(match[2]) - 1, 1)
    const to = new Date(from); to.setMonth(to.getMonth() + 1); to.setMilliseconds(-1)
    return { from, to, label: `Bulanan: ${from.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })}` }
  }
  if (!customFrom || !customTo || customFrom > customTo) return null
  const from = new Date(`${customFrom}T00:00:00`)
  const to = new Date(`${customTo}T23:59:59.999`)
  return { from, to, label: `Custom: ${formatDate(from)} - ${formatDate(to)}` }
}

function sumNominal(lines: PurchaseLine[]) {
  return lines.reduce((sum, line) => sum + (lineNominal(line) ?? 0), 0)
}

export function PurchaseReportView({ profile, locations, products }: { profile: Profile; locations: LocationOption[]; products: ProductInfo[] }) {
  const [period, setPeriod] = useState<Period>('monthly')
  const [month, setMonth] = useState(() => monthValue(new Date()))
  const [customFrom, setCustomFrom] = useState('')
  const [customTo, setCustomTo] = useState('')
  const [location, setLocation] = useState('all')
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<{ key: string; state: 'ready' | 'error'; lines: PurchaseLine[]; error: string } | null>(null)
  const [retryKey, setRetryKey] = useState(0)
  const range = periodRange(period, month, customFrom, customTo)
  const rangeKey = `${period}|${month}|${customFrom}|${customTo}|${retryKey}`

  useEffect(() => {
    const target = periodRange(period, month, customFrom, customTo)
    if (!target) return
    const key = `${period}|${month}|${customFrom}|${customTo}|${retryKey}`
    let active = true
    void fetchPurchaseLines({ from: target.from, to: target.to }).then((loaded) => {
      if (active) setResult({ key, state: loaded.error ? 'error' : 'ready', lines: loaded.lines, error: loaded.error })
    })
    return () => { active = false }
  }, [period, month, customFrom, customTo, retryKey])

  const loading = Boolean(range) && result?.key !== rangeKey
  const locationName = (id: string) => locations.find((item) => item.id === id)?.name ?? 'Lokasi lain'
  const productName = (id: string) => products.find((item) => item.id === id)?.name ?? 'Produk'
  const skuOf = (id: string) => products.find((item) => item.id === id)?.sku ?? '-'
  const normalizedQuery = query.trim().toLowerCase()
  const lines = (!loading && result?.state === 'ready' ? result.lines : []).filter((line) => (location === 'all' || line.locationId === location)
    && (!normalizedQuery || `${line.supplier} ${productName(line.productId)} ${skuOf(line.productId)}`.toLowerCase().includes(normalizedQuery)))
  const total = sumNominal(lines)
  const receiptCount = new Set(lines.map((line) => line.receiptId)).size
  const units = lines.reduce((sum, line) => sum + line.quantity, 0)
  const unpriced = lines.filter((line) => line.unitCost === null).length
  const bySupplier = [...lines.reduce((groups, line) => {
    const group = groups.get(line.supplier) ?? { receipts: new Set<string>(), units: 0, nominal: 0 }
    group.receipts.add(line.receiptId); group.units += line.quantity; group.nominal += lineNominal(line) ?? 0
    return groups.set(line.supplier, group)
  }, new Map<string, { receipts: Set<string>; units: number; nominal: number }>()).entries()].sort((left, right) => right[1].nominal - left[1].nominal)
  const byProduct = [...lines.reduce((groups, line) => {
    const group = groups.get(line.productId) ?? { units: 0, nominal: 0 }
    group.units += line.quantity; group.nominal += lineNominal(line) ?? 0
    return groups.set(line.productId, group)
  }, new Map<string, { units: number; nominal: number }>()).entries()].sort((left, right) => right[1].nominal - left[1].nominal)

  function buildReport(): ReportDocument {
    return {
      title: 'Laporan pembelian',
      storeName: STORE_NAME,
      periodLabel: range?.label,
      scopeLabel: `${location === 'all' ? 'Semua lokasi' : locationName(location)}${normalizedQuery ? `, pencarian "${query.trim()}"` : ''}`,
      preparedBy: `${profile.full_name} (${ROLE_LABELS[profile.role]})`,
      generatedAt: new Date(),
      stats: [
        { label: 'Total pembelian', value: total, format: 'currency', note: unpriced ? `${number.format(unpriced)} baris belum ada harga` : undefined },
        { label: 'Penerimaan', value: receiptCount, format: 'number' },
        { label: 'Barang masuk', value: units, format: 'number', note: `${number.format(byProduct.length)} produk berbeda` },
        { label: 'Pemasok', value: bySupplier.length, format: 'number' },
      ],
      sections: [
        { title: 'Per pemasok', columns: [{ label: 'Pemasok' }, { label: 'Penerimaan', format: 'number', width: 26 }, { label: 'Barang', format: 'number', width: 22 }, { label: 'Nominal', format: 'currency', width: 36 }], rows: bySupplier.map(([supplier, group]) => [supplier, group.receipts.size, group.units, group.nominal]), emptyText: 'Tidak ada pembelian pada periode ini.' },
        { title: 'Per produk', columns: [{ label: 'Produk' }, { label: 'SKU', width: 32 }, { label: 'Barang', format: 'number', width: 22 }, { label: 'Nominal', format: 'currency', width: 36 }], rows: byProduct.map(([productId, group]) => [productName(productId), skuOf(productId), group.units, group.nominal]), emptyText: 'Tidak ada pembelian pada periode ini.' },
        { title: 'Daftar pembelian', columns: [{ label: 'Waktu', format: 'datetime', width: 32 }, { label: 'Pemasok' }, { label: 'Lokasi' }, { label: 'Produk' }, { label: 'Jumlah', format: 'number', width: 18 }, { label: 'Harga/unit', format: 'currency', width: 26 }, { label: 'Nominal', format: 'currency', width: 28 }], rows: lines.map((line) => [line.receivedAt, line.supplier, locationName(line.locationId), productName(line.productId), line.quantity, line.unitCost, lineNominal(line)]), emptyText: 'Tidak ada pembelian pada periode ini.' },
      ],
      fileStem: reportFileStem('laporan-pembelian', STORE_NAME, range?.label ?? new Date().toISOString().slice(0, 10)),
    }
  }

  const exportDisabled = !range || loading || result?.state !== 'ready'
  return <section className="module-page">
    <div className="module-heading"><div><h1>Laporan pembelian</h1><p className="subtitle">Barang masuk dari pemasok dan nominal belanjanya per periode.</p></div>
      <div className="reports-actions">
        <div className="report-period-filter"><label><span>Periode</span><select value={period} onChange={(event) => setPeriod(event.target.value as Period)}><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option><option value="custom">Custom tanggal</option></select></label>{period === 'monthly' && <label><span>Bulan</span><input type="month" aria-label="Bulan laporan pembelian" max={monthValue(new Date())} value={month} onChange={(event) => setMonth(event.target.value)} /></label>}{period === 'custom' && <><label><span>Dari</span><input type="date" value={customFrom} onChange={(event) => setCustomFrom(event.target.value)} /></label><label><span>Sampai</span><input type="date" value={customTo} onChange={(event) => setCustomTo(event.target.value)} /></label></>}</div>
        <label className="pos-location">Lokasi<select value={location} onChange={(event) => setLocation(event.target.value)}><option value="all">Semua lokasi</option>{locations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <button className="button button-secondary" type="button" disabled={exportDisabled} onClick={() => downloadReportCsv(buildReport())}><ArrowDownToLine size={16} /> CSV</button>
        <button className="button button-secondary" type="button" disabled={exportDisabled} onClick={() => downloadReportPdf(buildReport())}><ArrowDownToLine size={16} /> PDF</button>
      </div>
    </div>
    {!range && <div className="data-error" role="status">{period === 'custom' ? 'Isi tanggal Dari dan Sampai (Dari tidak boleh setelah Sampai) untuk melihat laporan.' : 'Pilih bulan laporan.'}</div>}
    {result?.state === 'error' && !loading && <div className="data-error" role="alert">{result.error} <button type="button" className="text-button" onClick={() => setRetryKey((current) => current + 1)}>Coba lagi</button></div>}
    <div className="report-cards purchase-cards">
      <article className="metric metric-highlight"><p>Total pembelian</p><strong>{loading ? 'Memuat...' : currency.format(total)}</strong><small>{unpriced ? `${number.format(unpriced)} baris belum ada harga` : range?.label ?? 'Pilih periode'}</small></article>
      <article className="metric"><p>Penerimaan</p><strong>{loading ? 'Memuat...' : number.format(receiptCount)}</strong><small>{number.format(bySupplier.length)} pemasok</small></article>
      <article className="metric"><p>Barang masuk</p><strong>{loading ? 'Memuat...' : number.format(units)}</strong><small>{number.format(byProduct.length)} produk berbeda</small></article>
    </div>
    <div className="panel table-panel">
      <div className="panel-heading list-heading"><div><h2>Per pemasok</h2><p>Diurutkan dari nominal terbesar.</p></div></div>
      {loading ? <div className="empty-state" role="status">Memuat pembelian...</div> : !bySupplier.length ? <div className="empty-state">Tidak ada pembelian pada periode ini.</div> : <div className="table-wrap"><table className="purchase-table"><thead><tr><th>Pemasok</th><th className="numeric">Penerimaan</th><th className="numeric">Barang</th><th className="numeric">Nominal</th></tr></thead><tbody>{bySupplier.map(([supplier, group]) => <tr key={supplier}><td data-label="Pemasok"><strong>{supplier}</strong></td><td data-label="Penerimaan" className="numeric">{number.format(group.receipts.size)}</td><td data-label="Barang" className="numeric">{number.format(group.units)}</td><td data-label="Nominal" className="numeric"><strong>{currency.format(group.nominal)}</strong></td></tr>)}</tbody></table></div>}
    </div>
    <div className="panel table-panel">
      <div className="panel-heading list-heading"><div><h2>Daftar pembelian</h2><p>{loading ? 'Memuat...' : `${number.format(lines.length)} baris produk masuk`}</p></div><label className="filter-search list-search"><Search size={17} aria-hidden="true" /><span className="visually-hidden">Cari pembelian</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari pemasok, produk, atau SKU" /></label></div>
      {loading ? <div className="empty-state" role="status">Memuat pembelian...</div> : !lines.length ? <div className="empty-state">{normalizedQuery ? 'Tidak ada pembelian yang cocok dengan pencarian ini.' : 'Tidak ada pembelian pada periode ini. Barang masuk dicatat di menu Pembelian.'}</div> : <div className="table-wrap"><table className="purchase-table"><thead><tr><th>Waktu</th><th>Pemasok</th><th>Lokasi</th><th>Produk</th><th className="numeric">Jumlah</th><th className="numeric">Harga/unit</th><th className="numeric">Nominal</th></tr></thead><tbody>{lines.map((line) => { const value = lineNominal(line); return <tr key={line.id}>
        <td data-label="Waktu">{new Date(line.receivedAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</td>
        <td data-label="Pemasok"><strong>{line.supplier}</strong></td>
        <td data-label="Lokasi">{locationName(line.locationId)}</td>
        <td data-label="Produk">{productName(line.productId)}<span className="table-subline">{skuOf(line.productId)}</span></td>
        <td data-label="Jumlah" className="numeric">{number.format(line.quantity)}</td>
        <td data-label="Harga/unit" className="numeric">{line.unitCost === null ? <span className="muted-text">Belum dicatat</span> : currency.format(line.unitCost)}</td>
        <td data-label="Nominal" className="numeric"><strong>{value === null ? '-' : currency.format(value)}</strong></td>
      </tr> })}</tbody></table></div>}
    </div>
  </section>
}
