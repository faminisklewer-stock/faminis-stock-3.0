import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { PencilLine, Plus } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { DATA_CHANGED_EVENT } from '../lib/brand'
import { fetchMarketplaces } from '../lib/marketplaces'
import type { MarketplaceRecord } from '../lib/marketplaces'
import { FormDialog } from './Dialog'

// Marketplace list used by the cashier for marketplace sales and affiliate free samples.
export function MarketplaceSettings() {
  const [marketplaces, setMarketplaces] = useState<MarketplaceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [dialog, setDialog] = useState<{ mode: 'create' } | { mode: 'edit'; marketplace: MarketplaceRecord } | null>(null)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState<{ tone: 'error' | 'success'; text: string } | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void fetchMarketplaces().then((result) => {
      if (!active) return
      setMarketplaces(result.marketplaces)
      setLoadError(result.error)
      setLoading(false)
    })
    return () => { active = false }
  }, [reloadKey])

  function openDialog(next: { mode: 'create' } | { mode: 'edit'; marketplace: MarketplaceRecord }) {
    setName(next.mode === 'edit' ? next.marketplace.name : '')
    setFormError('')
    setDialog(next)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase || !dialog || saving) return
    const nextName = name.trim().replace(/\s+/g, ' ')
    if (!nextName) { setFormError('Nama marketplace wajib diisi.'); return }
    if (marketplaces.some((item) => item.name.toLowerCase() === nextName.toLowerCase() && (dialog.mode === 'create' || item.id !== dialog.marketplace.id))) { setFormError('Marketplace dengan nama ini sudah ada.'); return }
    setSaving(true); setFormError('')
    const result = dialog.mode === 'create'
      ? await supabase.from('marketplaces').insert({ name: nextName })
      : await supabase.from('marketplaces').update({ name: nextName }).eq('id', dialog.marketplace.id)
    setSaving(false)
    if (result.error) { setFormError(result.error.message.includes('duplicate') ? 'Marketplace dengan nama ini sudah ada.' : 'Marketplace gagal disimpan. Coba lagi.'); return }
    setNotice({ tone: 'success', text: dialog.mode === 'create' ? `${nextName} ditambahkan. Kasir bisa memilihnya sekarang.` : `Nama diubah menjadi ${nextName}.` })
    setDialog(null)
    setReloadKey((current) => current + 1)
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  async function toggle(marketplace: MarketplaceRecord) {
    if (!supabase) return
    setTogglingId(marketplace.id)
    const { error } = await supabase.from('marketplaces').update({ active: !marketplace.active }).eq('id', marketplace.id)
    setTogglingId(null)
    if (error) { setNotice({ tone: 'error', text: `Status ${marketplace.name} gagal diubah.` }); return }
    setMarketplaces((current) => current.map((item) => item.id === marketplace.id ? { ...item, active: !marketplace.active } : item))
    setNotice({ tone: 'success', text: marketplace.active ? `${marketplace.name} tidak muncul lagi di kasir. Riwayat penjualannya tetap tersimpan.` : `${marketplace.name} aktif kembali.` })
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  return <div className="panel marketplace-settings">
    <div className="panel-heading"><div><h2>Marketplace</h2><p>Pilihan untuk penjualan marketplace dan free sample affiliate di Kasir.</p></div><button type="button" className="button button-secondary" onClick={() => openDialog({ mode: 'create' })}><Plus size={16} /> Tambah marketplace</button></div>
    {notice && <p className={notice.tone === 'error' ? 'form-error' : 'form-success'} role="status">{notice.text}</p>}
    {loading ? <div className="empty-state" role="status">Memuat marketplace...</div> : loadError ? <div className="data-error" role="alert">{loadError} <button type="button" className="text-button" onClick={() => { setLoading(true); setReloadKey((current) => current + 1) }}>Coba lagi</button></div> : !marketplaces.length ? <div className="empty-state">Belum ada marketplace. Pilih "Tambah marketplace", misalnya Shopee atau Tokopedia.</div> : <ul className="marketplace-list">{marketplaces.map((marketplace) => <li key={marketplace.id} className={marketplace.active ? '' : 'is-inactive'}>
      <span><strong>{marketplace.name}</strong><span className={`status ${marketplace.active ? 'positive' : 'status-off'}`}>{marketplace.active ? 'Aktif' : 'Nonaktif'}</span></span>
      <span className="row-actions"><button type="button" className="text-button" onClick={() => openDialog({ mode: 'edit', marketplace })} aria-label={`Ubah nama ${marketplace.name}`}><PencilLine size={14} /> Ubah nama</button><button type="button" className={`text-button ${marketplace.active ? 'danger' : ''}`} disabled={togglingId === marketplace.id} onClick={() => void toggle(marketplace)} aria-label={`${marketplace.active ? 'Nonaktifkan' : 'Aktifkan'} ${marketplace.name}`}>{togglingId === marketplace.id ? 'Menyimpan...' : marketplace.active ? 'Nonaktifkan' : 'Aktifkan'}</button></span>
    </li>)}</ul>}
    {dialog && <FormDialog titleId="marketplace-dialog-title" title={dialog.mode === 'create' ? 'Tambah marketplace' : 'Ubah nama marketplace'} subtitle={dialog.mode === 'create' ? 'Contoh: Tokopedia, Lazada, atau Blibli.' : 'Penjualan lama ikut memakai nama baru.'} busy={saving} onClose={() => setDialog(null)} onSubmit={(event) => void submit(event)}>
      <label>Nama marketplace<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Contoh: Tokopedia" autoFocus required maxLength={40} /></label>
      {formError && <p className="form-error" role="alert">{formError}</p>}
      <div className="dialog-actions"><button type="button" className="button" onClick={() => setDialog(null)} disabled={saving}>Batal</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Menyimpan...' : dialog.mode === 'create' ? 'Tambah marketplace' : 'Simpan nama'}</button></div>
    </FormDialog>}
  </div>
}
