import { FunctionsHttpError } from '@supabase/supabase-js'
import { supabase } from './supabase'
import type { Profile } from './supabase'

export const MIN_PASSWORD_LENGTH = 8

export type CreateMemberInput = {
  email: string
  password: string
  full_name: string
  role: Profile['role']
  location_id: string | null
}

// The Edge Function holds the service role key; the browser only sends the signed-in user's session.
export async function createTeamMember(input: CreateMemberInput): Promise<{ userId: string } | { error: string }> {
  if (!supabase) return { error: 'Koneksi belum tersedia.' }
  const { data, error } = await supabase.functions.invoke('create-team-member', { body: input })
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = await (error.context as Response).json().catch(() => null) as { error?: string } | null
      if (body?.error) return { error: body.error }
    }
    return { error: 'Layanan akun tidak dapat dihubungi. Periksa koneksi lalu coba lagi.' }
  }
  return { userId: data.user_id }
}

// Temporary password the Master hands to the new user. No look-alike characters.
export function generatePassword(length = 10) {
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const values = crypto.getRandomValues(new Uint32Array(length))
  return Array.from(values, (value) => alphabet[value % alphabet.length]).join('')
}
