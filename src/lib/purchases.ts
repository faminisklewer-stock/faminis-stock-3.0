import { supabase } from './supabase'
import { fetchAllPages } from './catalog'

// One received product line. purchase_cost is the purchase price per unit, so the line's
// nominal is quantity x unitCost. Lines recorded before prices were asked have no price.
export type PurchaseLine = {
  id: string
  receiptId: string
  receivedAt: string
  supplier: string
  locationId: string
  productId: string
  quantity: number
  unitCost: number | null
}

export const lineNominal = (line: PurchaseLine) => (line.unitCost === null ? null : line.unitCost * line.quantity)

type ReceiptRow = { id: string; supplier_name: string | null; location_id: string; received_at: string }
type ItemRow = { id: string; receipt_id: string; product_id: string; quantity: number; purchase_cost: number | string | null }

export async function fetchPurchaseLines(options: { from?: Date; to?: Date; limit?: number } = {}): Promise<{ lines: PurchaseLine[]; error: string }> {
  const client = supabase
  if (!client) return { lines: [], error: 'Koneksi belum tersedia.' }
  const failed = { lines: [], error: 'Data pembelian tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.' }
  const receiptQuery = () => {
    let query = client.from('purchase_receipts').select('id, supplier_name, location_id, received_at')
    if (options.from) query = query.gte('received_at', options.from.toISOString())
    if (options.to) query = query.lte('received_at', options.to.toISOString())
    return query.order('received_at', { ascending: false }).order('id')
  }
  const receiptResult = options.limit
    ? await receiptQuery().limit(options.limit)
    : await fetchAllPages<ReceiptRow>((from, to) => receiptQuery().range(from, to))
  if (receiptResult.error) return failed
  const receipts = (receiptResult.data ?? []) as ReceiptRow[]
  const items: ItemRow[] = []
  for (let offset = 0; offset < receipts.length; offset += 100) {
    const ids = receipts.slice(offset, offset + 100).map((receipt) => receipt.id)
    const itemResult = await fetchAllPages<ItemRow>((from, to) => client.from('purchase_receipt_items').select('id, receipt_id, product_id, quantity, purchase_cost').in('receipt_id', ids).order('id').range(from, to))
    if (itemResult.error) return failed
    items.push(...(itemResult.data ?? []))
  }
  const receiptById = new Map(receipts.map((receipt) => [receipt.id, receipt]))
  const lines = items.flatMap((item): PurchaseLine[] => {
    const receipt = receiptById.get(item.receipt_id)
    if (!receipt) return []
    return [{
      id: item.id,
      receiptId: receipt.id,
      receivedAt: receipt.received_at,
      supplier: receipt.supplier_name?.trim() || 'Tanpa pemasok',
      locationId: receipt.location_id,
      productId: item.product_id,
      quantity: Number(item.quantity),
      unitCost: item.purchase_cost === null || item.purchase_cost === '' ? null : Number(item.purchase_cost),
    }]
  })
  lines.sort((left, right) => right.receivedAt.localeCompare(left.receivedAt))
  return { lines, error: '' }
}
