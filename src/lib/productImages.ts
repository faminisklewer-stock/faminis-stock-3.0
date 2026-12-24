import { useEffect, useState } from 'react'
import { supabase } from './supabase'

const BUCKET = 'product-images'
// Phones on mobile data load these lists, so photos are stored small.
const MAX_EDGE = 800
const MAX_INPUT_BYTES = 10 * 1024 * 1024
const SIGNED_URL_SECONDS = 60 * 60
export const ACCEPTED_IMAGE_TYPES = 'image/jpeg,image/png,image/webp'

const signedUrls = new Map<string, { url: string; expiresAt: number }>()

async function shrinkImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file)
  const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Canvas tidak tersedia')
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Gagal mengubah foto'))), 'image/webp', 0.82))
}

export async function uploadProductImage(product: { id: string; image_path?: string | null }, file: File): Promise<{ path: string } | { error: string }> {
  const client = supabase
  if (!client) return { error: 'Koneksi belum tersedia.' }
  if (!ACCEPTED_IMAGE_TYPES.split(',').includes(file.type)) return { error: 'Foto harus berformat JPG, PNG, atau WebP.' }
  if (file.size > MAX_INPUT_BYTES) return { error: 'Ukuran foto maksimal 10 MB.' }
  let blob: Blob
  try {
    blob = await shrinkImage(file)
  } catch {
    return { error: 'Foto tidak bisa dibaca. Coba foto lain.' }
  }
  const path = `products/${product.id}-${Date.now()}.webp`
  const { error: uploadError } = await client.storage.from(BUCKET).upload(path, blob, { contentType: 'image/webp', upsert: false })
  if (uploadError) return { error: 'Foto gagal diunggah. Periksa koneksi lalu coba lagi.' }
  const { error: updateError } = await client.from('products').update({ image_path: path }).eq('id', product.id)
  if (updateError) {
    await client.storage.from(BUCKET).remove([path])
    return { error: 'Foto terunggah, tetapi produk gagal diperbarui. Coba lagi.' }
  }
  if (product.image_path) {
    signedUrls.delete(product.image_path)
    await client.storage.from(BUCKET).remove([product.image_path])
  }
  return { path }
}

// Returns signed URLs for the given storage paths. URLs come from a module cache so
// switching views does not sign the same photo again within the hour.
export function useProductImageUrls(paths: Array<string | null | undefined>) {
  const key = [...new Set(paths.filter((path): path is string => Boolean(path)))].sort().join('|')
  const [, setVersion] = useState(0)

  useEffect(() => {
    const client = supabase
    if (!client || !key) return
    const now = Date.now()
    const missing = key.split('|').filter((path) => (signedUrls.get(path)?.expiresAt ?? 0) < now + 60_000)
    if (!missing.length) return
    let active = true
    void client.storage.from(BUCKET).createSignedUrls(missing, SIGNED_URL_SECONDS).then(({ data }) => {
      const expiresAt = Date.now() + SIGNED_URL_SECONDS * 1000
      for (const entry of data ?? []) {
        if (entry.path && entry.signedUrl) signedUrls.set(entry.path, { url: entry.signedUrl, expiresAt })
      }
      if (active) setVersion((value) => value + 1)
    })
    return () => { active = false }
  }, [key])

  return (path: string | null | undefined) => (path ? signedUrls.get(path)?.url : undefined)
}
