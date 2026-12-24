import { useId, useState } from 'react'
import type { FormEvent } from 'react'
import type { Profile } from '../lib/supabase'
import { ROLE_LABELS } from '../lib/roles'
import { MIN_PASSWORD_LENGTH, createTeamMember, generatePassword } from '../lib/team'

type LocationChoice = { id: string; name: string; kind: string; active?: boolean }
export type Credentials = { fullName: string; email: string; password: string }

const ROLES_WITHOUT_LOCATION: Array<Profile['role']> = ['MASTER', 'OWNER']

// Login details shown once after an account is created, so the admin can pass them on.
export function CredentialNotice({ credentials, intro, onClose }: { credentials: Credentials; intro: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  const text = `Email: ${credentials.email}\nKata sandi: ${credentials.password}`
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }
  return <div className="credential-notice" role="status">
    <p><strong>{intro}</strong> Kata sandi ini hanya tampil sekarang. Minta pengguna menggantinya setelah masuk pertama kali.</p>
    <dl><div><dt>Email</dt><dd>{credentials.email}</dd></div><div><dt>Kata sandi</dt><dd>{credentials.password}</dd></div></dl>
    <div className="credential-actions">
      <button type="button" className="text-button" onClick={() => void copy()}>{copied ? 'Tersalin' : 'Salin data masuk'}</button>
      <button type="button" className="text-button" onClick={onClose}>Tutup</button>
    </div>
  </div>
}

export function AddMemberForm({ locations, roles, onCreated }: { locations: LocationChoice[]; roles: Array<Profile['role']>; onCreated: (credentials: Credentials) => void }) {
  const formId = useId()
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Profile['role']>(roles.includes('RUKO') ? 'RUKO' : roles[0])
  const [locationId, setLocationId] = useState('')
  const [password, setPassword] = useState(() => generatePassword())
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const needsLocation = !ROLES_WITHOUT_LOCATION.includes(role)
  const locationOptions = locations.filter((location) => location.active !== false && (role !== 'WAREHOUSE' || location.kind === 'WAREHOUSE'))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (saving) return
    if (!fullName.trim()) { setError('Nama pengguna wajib diisi.'); return }
    if (!email.trim()) { setError('Email wajib diisi.'); return }
    if (password.length < MIN_PASSWORD_LENGTH) { setError(`Kata sandi minimal ${MIN_PASSWORD_LENGTH} karakter.`); return }
    if (needsLocation && !locationId) { setError('Pilih lokasi kerja untuk peran ini.'); return }
    setSaving(true)
    setError('')
    const result = await createTeamMember({ email: email.trim(), password, full_name: fullName.trim(), role, location_id: needsLocation ? locationId : null })
    setSaving(false)
    if ('error' in result) { setError(result.error); return }
    onCreated({ fullName: fullName.trim(), email: email.trim().toLowerCase(), password })
    setFullName('')
    setEmail('')
    setLocationId('')
    setPassword(generatePassword())
  }

  return <form className="add-member-form" onSubmit={(event) => void submit(event)} aria-describedby={error ? `${formId}-error` : undefined}>
    <label>Nama<input value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Nama pengguna" autoComplete="off" /></label>
    <label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="email@contoh.com" autoComplete="off" /></label>
    <label>Peran<select value={role} onChange={(event) => { setRole(event.target.value as Profile['role']); setLocationId('') }}>{roles.map((item) => <option key={item} value={item}>{ROLE_LABELS[item]}</option>)}</select></label>
    {needsLocation && <label>Lokasi kerja<select value={locationId} onChange={(event) => setLocationId(event.target.value)}><option value="">{locationOptions.length ? 'Pilih lokasi' : role === 'WAREHOUSE' ? 'Belum ada lokasi gudang' : 'Belum ada lokasi'}</option>{locationOptions.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>}
    <label className="password-field">Kata sandi sementara<span><input value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" spellCheck={false} /><button type="button" className="text-button" onClick={() => setPassword(generatePassword())}>Buat baru</button></span></label>
    {error && <p className="form-error" id={`${formId}-error`}>{error}</p>}
    <button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Membuat akun...' : 'Buat akun'}</button>
  </form>
}
