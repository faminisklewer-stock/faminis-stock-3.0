export type PosProduct = { id: string; sku: string; name: string; unit: string; stock: number; category_id?: string | null; category_name?: string | null; image_path?: string | null }
export type CartItem = PosProduct & { quantity: number; unitPrice: number }
export type LocationOption = { id: string; name: string; kind: string }
export type CategoryRecord = { id: string; name: string; active: boolean }
export type ProductRecord = { id: string; sku: string; name: string; unit: string; variant: string | null; active: boolean; category_id: string | null; category_name?: string | null; image_path?: string | null }
export type StockRecord = { product_id: string; location_id: string; quantity: number }
export type StockRow = StockRecord & { product?: ProductRecord }
export type TransferRecord = { id: string; source_location_id: string; destination_location_id: string; status: string; notes: string | null; created_at: string; requested_by: string | null; is_request?: boolean; response_note?: string | null }
export type TransferItemRecord = { id: string; transfer_id: string; product_id: string; shipped_quantity: number; received_quantity: number | null; discrepancy_reason: string | null; requested_quantity?: number | null }

export async function fetchAllPages<T>(loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const pageSize = 1000
  const rows: T[] = []

  for (let from = 0; ; from += pageSize) {
    const { data, error } = await loadPage(from, from + pageSize - 1)
    if (error) return { data: null, error }
    const page = data ?? []
    rows.push(...page)
    if (page.length < pageSize) return { data: rows, error: null }
  }
}

// Categories belong to each store (public.categories); nothing about them is hardcoded here.
export function sortCategories(categories: CategoryRecord[]) {
  const unique = new Map(categories.map((category) => [category.id, { ...category, name: category.name.trim() }]))
  return Array.from(unique.values()).sort((left, right) => left.name.localeCompare(right.name, 'id'))
}

export function getProductCategoryId(product: { category_id?: string | null }, categories: CategoryRecord[]) {
  return product.category_id && categories.some((category) => category.id === product.category_id) ? product.category_id : ''
}

const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._-]{0,39}$/

export function isValidSku(sku: string) {
  return SKU_PATTERN.test(sku.trim().toUpperCase())
}
