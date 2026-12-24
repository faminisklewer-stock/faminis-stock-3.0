import { useEffect, useState } from 'react'
import { supabase } from './supabase'

export type MarketplaceRecord = { id: string; name: string; active: boolean }

let marketplaceSupport: Promise<boolean> | null = null

// False while migrations 0036 and 0037 are not on the database yet. The app then sells with the
// older TikTok and Shopee sale types and hides what needs the new tables and Edge Function.
export function hasMarketplaceSupport(): Promise<boolean> {
  if (!supabase) return Promise.resolve(false)
  const client = supabase
  marketplaceSupport ??= (async () => {
    const { error } = await client.from('marketplaces').select('id').limit(1)
    if (!error) return true
    // Only a missing table is a lasting answer; a network or session failure is checked again next time.
    if (error.code !== 'PGRST205' && error.code !== '42P01') marketplaceSupport = null
    return false
  })()
  return marketplaceSupport
}

export async function fetchMarketplaces(): Promise<{ marketplaces: MarketplaceRecord[]; error: string }> {
  if (!supabase) return { marketplaces: [], error: 'Koneksi belum tersedia.' }
  if (!await hasMarketplaceSupport()) return { marketplaces: [], error: '' }
  const { data, error } = await supabase.from('marketplaces').select('id, name, active').order('name')
  if (error) return { marketplaces: [], error: 'Daftar marketplace tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.' }
  return { marketplaces: (data ?? []) as MarketplaceRecord[], error: '' }
}

// null until the check has finished.
export function useMarketplaceSupport(): boolean | null {
  const [supported, setSupported] = useState<boolean | null>(null)
  useEffect(() => {
    let mounted = true
    void hasMarketplaceSupport().then((result) => { if (mounted) setSupported(result) })
    return () => { mounted = false }
  }, [])
  return supported
}
