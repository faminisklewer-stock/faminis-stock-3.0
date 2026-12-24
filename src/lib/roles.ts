import type { Profile } from './supabase'

export const ROLE_LABELS: Record<Profile['role'], string> = {
  MASTER: 'Master',
  OWNER: 'Pemilik',
  WAREHOUSE: 'Gudang',
  LIVE: 'Live',
  RUKO: 'Kasir toko',
}
