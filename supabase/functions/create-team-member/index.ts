import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

// A Master cannot create another Master from the app.
const ROLES = ['OWNER', 'WAREHOUSE', 'LIVE', 'RUKO']
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !anonKey || !serviceRoleKey) return json(500, { error: 'Layanan akun belum dikonfigurasi.' })

  const authorization = request.headers.get('Authorization')
  if (!authorization) return json(401, { error: 'Sesi tidak ditemukan. Silakan masuk lagi.' })
  const caller = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } })
  const { data: userData, error: userError } = await caller.auth.getUser()
  if (userError || !userData.user) return json(401, { error: 'Sesi tidak ditemukan. Silakan masuk lagi.' })

  const admin = createClient(supabaseUrl, serviceRoleKey, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data: callerProfile } = await admin.from('profiles').select('role, active').eq('id', userData.user.id).maybeSingle()
  if (!callerProfile?.active || callerProfile.role !== 'MASTER') return json(403, { error: 'Hanya Master yang dapat menambah anggota tim.' })

  let body: Record<string, unknown>
  try {
    body = await request.json() ?? {}
  } catch {
    return json(400, { error: 'Data permintaan tidak valid.' })
  }
  const email = text(body.email, 254).toLowerCase()
  const password = typeof body.password === 'string' ? body.password : ''
  const fullName = text(body.full_name, 80)
  const role = text(body.role, 20)
  const locationId = text(body.location_id, 64) || null

  if (!fullName) return json(400, { error: 'Nama pengguna wajib diisi.' })
  if (!EMAIL_PATTERN.test(email)) return json(400, { error: 'Alamat email tidak valid.' })
  if (password.length < 8 || password.length > 72) return json(400, { error: 'Kata sandi minimal 8 dan maksimal 72 karakter.' })
  if (!ROLES.includes(role)) return json(400, { error: 'Peran tidak dapat dipakai untuk anggota baru.' })
  if (role === 'OWNER' && locationId) return json(400, { error: 'Peran Pemilik tidak terikat ke satu lokasi.' })
  if (role !== 'OWNER') {
    if (!locationId) return json(400, { error: 'Pilih lokasi kerja untuk peran ini.' })
    const { data: location } = await admin.from('locations').select('kind, active').eq('id', locationId).maybeSingle()
    if (!location?.active) return json(400, { error: 'Lokasi tidak ditemukan atau tidak aktif.' })
    if (role === 'WAREHOUSE' && location.kind !== 'WAREHOUSE') return json(400, { error: 'Peran Gudang harus ditempatkan di lokasi gudang.' })
  }

  const { data: created, error: createError } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { full_name: fullName } })
  if (createError || !created.user) {
    return /already/i.test(createError?.message ?? '') || createError?.code === 'email_exists'
      ? json(409, { error: 'Email ini sudah terdaftar.' })
      : json(500, { error: 'Akun gagal dibuat.' })
  }

  const { error: profileError } = await admin.from('profiles').insert({ id: created.user.id, full_name: fullName, role, location_id: locationId, active: true })
  if (profileError) {
    // Undo only the login created a moment ago, so the email can be used again.
    await admin.auth.admin.deleteUser(created.user.id)
    return json(500, { error: 'Profil pengguna gagal dibuat.' })
  }
  return json(201, { user_id: created.user.id })
})
