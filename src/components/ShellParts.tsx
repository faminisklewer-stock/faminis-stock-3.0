import { useEffect, useRef, useState } from 'react'
import type { LucideIcon } from 'lucide-react'
import { Bell, LogOut, WifiOff } from 'lucide-react'
import type { Profile } from '../lib/supabase'
import { APP_NAME, LOGO_MARK, STORE_NAME } from '../lib/brand'
import { ROLE_LABELS } from '../lib/roles'

export type NavItem = { label: string; icon: LucideIcon; badge?: string }
export type NavGroup = { label: string; items: NavItem[] }
export type NotificationRecord = { id: string; action: string; description: string | null; created_at: string }


function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word.charAt(0)).join('').toUpperCase() || '?'
}

export function LogoMark({ size = 40 }: { size?: number }) {
  return <img className="logo-mark" src={LOGO_MARK} width={size} height={size} alt="" />
}

export function BrandLogo({ className = '' }: { className?: string }) {
  return (
    <div className={`brand ${className}`.trim()}>
      <LogoMark size={56} />
      <span className="brand-name">{STORE_NAME}<small>{APP_NAME}</small></span>
    </div>
  )
}

export function Sidebar({ profile, groups, active, onSelect, onLogout }: { profile: Profile; groups: NavGroup[]; active: string; onSelect: (label: string) => void; onLogout: () => void }) {
  const navRef = useRef<HTMLElement>(null)
  // On short screens the menu scrolls; keep the current page in view.
  useEffect(() => {
    navRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <aside className="sidebar">
      <div className="store-header">
        <LogoMark size={44} />
        <span><strong>{STORE_NAME}</strong><small>{APP_NAME}</small></span>
      </div>
      <nav className="main-nav" aria-label="Menu utama" ref={navRef}>
        {groups.map((group) => (
          <div className="nav-group" key={group.label}>
            <p className="nav-label">{group.label}</p>
            {group.items.map(({ label, icon: Icon, badge }) => (
              <button key={label} type="button" className={`nav-item ${active === label ? 'active' : ''}`} aria-current={active === label ? 'page' : undefined} onClick={() => onSelect(label)}>
                <Icon size={18} aria-hidden="true" /><span>{label}</span>{badge && <em>{badge}</em>}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="profile-row">
          <span className="avatar" aria-hidden="true">{initials(profile.full_name)}</span>
          <span className="profile-text"><strong title={profile.full_name}>{profile.full_name}</strong><small>{ROLE_LABELS[profile.role]}</small></span>
          <button type="button" className="icon-button" onClick={onLogout} aria-label="Keluar" title="Keluar"><LogOut size={18} aria-hidden="true" /></button>
        </div>
      </div>
    </aside>
  )
}

function useOnlineStatus() {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine))
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => { window.removeEventListener('online', update); window.removeEventListener('offline', update) }
  }, [])
  return online
}

export function NotificationMenu({ notifications, onEnableDevice }: { notifications: NotificationRecord[]; onEnableDevice: () => Promise<'granted' | 'denied' | 'unavailable'> }) {
  const [open, setOpen] = useState(false)
  const [deviceState, setDeviceState] = useState<'idle' | 'working' | 'granted' | 'denied' | 'unavailable'>('idle')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent ? event.key === 'Escape' : !ref.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', close) }
  }, [open])

  const deviceLabel = { idle: 'Aktifkan notifikasi perangkat', working: 'Meminta izin...', granted: 'Notifikasi perangkat aktif', denied: 'Notifikasi diblokir di browser', unavailable: 'Notifikasi perangkat belum tersedia' }[deviceState]

  return (
    <div className="menu-anchor" ref={ref}>
      <button type="button" className="icon-button" aria-label="Aktivitas terbaru" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Bell size={19} aria-hidden="true" />
      </button>
      {open && (
        <div className="menu-popover notification-popover" role="dialog" aria-label="Aktivitas terbaru">
          <strong>Aktivitas terbaru</strong>
          <button
            type="button"
            className="button button-secondary"
            disabled={deviceState === 'working' || deviceState === 'granted'}
            onClick={async () => { setDeviceState('working'); setDeviceState(await onEnableDevice()) }}
          >
            {deviceLabel}
          </button>
          {notifications.length === 0 ? <p className="empty-note">Belum ada aktivitas tercatat.</p> : (
            <ul className="notification-list">
              {notifications.map((item) => (
                <li key={item.id}>
                  <strong>{item.description ?? item.action}</strong>
                  <small>{new Date(item.created_at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

export function Topbar({ title, notifications, onEnableDevice, onLogout }: { title: string; notifications: NotificationRecord[]; onEnableDevice: () => Promise<'granted' | 'denied' | 'unavailable'>; onLogout: () => void }) {
  const online = useOnlineStatus()
  return (
    <header className="topbar">
      <div className="breadcrumb"><span>{STORE_NAME}</span><b aria-hidden="true">/</b><strong>{title}</strong></div>
      <div className="top-actions">
        {!online && <span className="offline-chip" role="status"><WifiOff size={15} aria-hidden="true" />Offline, perubahan belum bisa disimpan</span>}
        <NotificationMenu notifications={notifications} onEnableDevice={onEnableDevice} />
        <button type="button" className="icon-button mobile-only" onClick={onLogout} aria-label="Keluar" title="Keluar"><LogOut size={18} aria-hidden="true" /></button>
      </div>
    </header>
  )
}
