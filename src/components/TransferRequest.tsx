import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { FormDialog } from './Dialog'
import { ProductPicker } from './ProductPicker'
import { supabase } from '../lib/supabase'
import { requestErrorText } from '../lib/transferRequests'
import type { LocationOption, ProductRecord, StockRecord, TransferItemRecord, TransferRecord } from '../lib/catalog'

function useSourceStock(locationId: string) {
  const [state, setState] = useState<{ locationId: string; stock: Map<string, number>; failed: boolean }>({ locationId: '', stock: new Map(), failed: false })
  useEffect(() => {
    if (!supabase || !locationId) return
    let mounted = true
    // The report function covers every location; the stocks table only shows a store its own rows.
    void supabase.rpc('get_stock_report').eq('location_id', locationId).then(({ data, error }) => {
      if (!mounted) return
      const rows = (data ?? []) as StockRecord[]
      setState({ locationId, stock: new Map(rows.map((row) => [row.product_id, Number(row.quantity)])), failed: Boolean(error) })
    })
    return () => { mounted = false }
  }, [locationId])
  const loaded = state.locationId === locationId
  return { loaded, failed: loaded && state.failed, stock: loaded ? state.stock : new Map<string, number>() }
}

type RequestDialogProps = {
  locations: LocationOption[]
  products: ProductRecord[]
  ownLocationId: string | null
  onClose: () => void
  onSent: (transferId: string, sourceName: string) => void
}

export function RequestTransferDialog({ locations, products, ownLocationId, onClose, onSent }: RequestDialogProps) {
  const [destination, setDestination] = useState(ownLocationId ?? locations[0]?.id ?? '')
  const [chosenSource, setChosenSource] = useState('')
  const [lines, setLines] = useState<Array<{ productId: string; quantity: string }>>([])
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const sources = locations.filter((location) => location.id !== destination)
  const source = sources.find((location) => location.id === chosenSource)?.id ?? sources.find((location) => location.kind === 'WAREHOUSE')?.id ?? sources[0]?.id ?? ''
  const { loaded, failed, stock } = useSourceStock(source)
  const productById = new Map(products.map((product) => [product.id, product]))
  const choices = products
    .filter((product) => (stock.get(product.id) ?? 0) > 0 && !lines.some((line) => line.productId === product.id))
    .map((product) => ({ id: product.id, sku: product.sku, name: product.name, detail: `Stok ${stock.get(product.id)} ${product.unit}` }))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    if (!lines.length) { setError('Cari dan pilih minimal satu produk.'); return }
    const invalid = lines.find((line) => { const amount = Number(line.quantity); return !Number.isInteger(amount) || amount <= 0 || amount > (stock.get(line.productId) ?? 0) })
    if (invalid) { setError(`Jumlah ${productById.get(invalid.productId)?.name ?? 'produk'} harus antara 1 dan ${stock.get(invalid.productId) ?? 0}.`); return }
    setSaving(true); setError('')
    const { data, error: requestError } = await supabase.rpc('request_transfer', {
      p_source_location_id: source,
      p_destination_location_id: destination,
      p_items: lines.map((line) => ({ product_id: line.productId, quantity: Number(line.quantity) })),
      p_notes: note.trim() || null,
    })
    setSaving(false)
    if (requestError) { setError(requestErrorText(requestError.message)); return }
    onSent(data.id, locations.find((location) => location.id === source)?.name ?? 'lokasi asal')
  }

  return <FormDialog titleId="request-transfer-title" title="Minta barang" subtitle="Lokasi asal menyetujui dulu, lalu mengirim barangnya. Stok belum berubah sampai barang dikirim." busy={saving} onClose={onClose} onSubmit={(event) => void submit(event)}>
    <div className="field-pair">
      <label>Minta dari<select value={source} onChange={(event) => { setChosenSource(event.target.value); setLines([]) }}>{sources.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
      <label>Untuk<select value={destination} disabled={Boolean(ownLocationId)} onChange={(event) => { const taken = event.target.value === source; setDestination(event.target.value); setChosenSource(taken ? '' : source); if (taken) setLines([]) }}>{locations.filter((location) => !ownLocationId || location.id === ownLocationId).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
    </div>
    {lines.length > 0 && <ul className="request-lines" aria-label="Produk yang diminta">{lines.map((line) => {
      const product = productById.get(line.productId)
      return <li key={line.productId}>
        <div><strong>{product?.name}</strong><small>Stok {stock.get(line.productId) ?? 0} {product?.unit}</small></div>
        <input type="number" inputMode="numeric" min="1" max={stock.get(line.productId)} value={line.quantity} autoFocus onFocus={(event) => event.target.select()} onKeyDown={(event) => { if (event.key !== 'Enter') return; event.preventDefault(); event.currentTarget.form?.querySelector<HTMLInputElement>('[role=combobox]')?.focus() }} aria-label={`Jumlah ${product?.name}`} onChange={(event) => setLines((current) => current.map((entry) => entry.productId === line.productId ? { ...entry, quantity: event.target.value } : entry))} />
        <button type="button" className="text-button danger" aria-label={`Hapus ${product?.name} dari permintaan`} onClick={() => setLines((current) => current.filter((entry) => entry.productId !== line.productId))}>Hapus</button>
      </li>
    })}</ul>}
    <ProductPicker label={lines.length ? 'Tambah produk lain' : 'Produk'} products={choices} value="" onChange={(productId) => { setError(''); setLines((current) => [...current, { productId, quantity: '1' }]) }} emptyText={!loaded ? 'Memuat stok lokasi asal...' : failed ? 'Stok lokasi asal tidak dapat dimuat. Tutup formulir ini lalu coba lagi.' : lines.length ? 'Semua produk yang ada stoknya sudah dipilih.' : 'Tidak ada produk dengan stok di lokasi asal.'} />
    <label><span>Catatan <small>(opsional)</small></span><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Contoh: stok habis, butuh sebelum Sabtu" /></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button type="button" className="button" onClick={onClose} disabled={saving}>Batal</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Mengirim...' : 'Kirim permintaan'}</button></div>
  </FormDialog>
}

type AnswerDialogProps = {
  transfer: TransferRecord
  items: TransferItemRecord[]
  products: ProductRecord[]
  locationName: (id: string) => string
  onClose: () => void
  onAnswered: (approved: boolean) => void
}

export function AnswerRequestDialog({ transfer, items, products, locationName, onClose, onAnswered }: AnswerDialogProps) {
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { loaded, failed, stock } = useSourceStock(transfer.source_location_id)
  const requested = (item: TransferItemRecord) => item.requested_quantity ?? item.shipped_quantity
  // Starts at the requested amount, or at what is left when stock is short.
  const quantityOf = (item: TransferItemRecord) => quantities[item.id] ?? String(failed ? requested(item) : Math.max(0, Math.min(requested(item), stock.get(item.product_id) ?? 0)))

  async function answer(approve: boolean) {
    if (!supabase) return
    if (!approve && !note.trim()) { setError(requestErrorText('REJECTION_REASON_REQUIRED')); return }
    const invalid = approve ? items.find((item) => { const amount = Number(quantityOf(item)); return quantityOf(item) === '' || !Number.isInteger(amount) || amount < 0 || amount > requested(item) }) : undefined
    if (invalid) { setError(`Jumlah ${products.find((product) => product.id === invalid.product_id)?.name ?? 'produk'} harus antara 0 dan ${requested(invalid)}.`); return }
    setSaving(true); setError('')
    const { error: answerError } = await supabase.rpc('answer_transfer_request', {
      p_transfer_id: transfer.id,
      p_approve: approve,
      p_items: approve ? items.map((item) => ({ product_id: item.product_id, quantity: Number(quantityOf(item)) })) : null,
      p_note: note.trim() || null,
    })
    setSaving(false)
    if (answerError) { setError(requestErrorText(answerError.message)); return }
    onAnswered(approve)
  }

  return <FormDialog titleId="answer-request-title" title={`Permintaan dari ${locationName(transfer.destination_location_id)}`} subtitle={`Barang diambil dari ${locationName(transfer.source_location_id)}. Kurangi jumlahnya bila perlu, atau isi 0 untuk produk yang tidak dikirim.`} busy={saving} onClose={onClose} onSubmit={(event) => { event.preventDefault(); void answer(true) }}>
    {transfer.notes && <p className="request-note"><strong>Catatan peminta:</strong> {transfer.notes}</p>}
    {!loaded ? <p className="field-hint" role="status">Memuat stok...</p> : <ul className="request-lines" aria-label="Produk yang diminta">{items.map((item) => {
      const product = products.find((entry) => entry.id === item.product_id)
      const available = stock.get(item.product_id) ?? 0
      return <li key={item.id}>
        <div><strong>{product?.name ?? 'Produk'}</strong><small className={!failed && available < requested(item) ? 'is-short' : undefined}>Diminta {requested(item)}{failed ? '' : `, stok ${available}`} {product?.unit}</small></div>
        <input type="number" inputMode="numeric" min="0" max={requested(item)} value={quantityOf(item)} aria-label={`Jumlah disetujui ${product?.name}`} onChange={(event) => setQuantities((current) => ({ ...current, [item.id]: event.target.value }))} />
      </li>
    })}</ul>}
    <label><span>Catatan untuk peminta <small>(wajib bila menolak)</small></span><input value={note} onChange={(event) => { setNote(event.target.value); setError('') }} placeholder="Contoh: sisa stok dipakai untuk pesanan" /></label>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="dialog-actions"><button type="button" className="button button-reject" onClick={() => void answer(false)} disabled={saving || !loaded}>Tolak</button><button type="submit" className="button button-primary" disabled={saving || !loaded}>{saving ? 'Menyimpan...' : 'Setujui'}</button></div>
  </FormDialog>
}
