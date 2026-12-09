import { Component, useCallback, useEffect, useRef, useState } from 'react'
import type { ErrorInfo, FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import {
  ArrowDownToLine,
  ArrowUpRight,
  Bell,
  Boxes,
  ClipboardPenLine,
  CircleDollarSign,
  ChevronRight,
  ClipboardList,
  Grid2X2,
  LayoutDashboard,
  MapPin,
  Package,
  PackagePlus,
  Plus,
  Search,
  Settings,
  ScrollText,
  ShoppingCart,
  Store,
  Tags,
  Truck,
  UserRound,
  Users,
  Wifi,
} from 'lucide-react'
import './App.css'
import { supabase } from './lib/supabase'
import type { Profile } from './lib/supabase'
import {
  filterApprovedProducts,
  fetchAllPages,
  getApprovedCategoryList,
  getCategoryPrefix,
  getProductCategoryId,
  isValidCategorySku,
} from './lib/catalog'
import type {
  CartItem,
  CategoryRecord,
  LocationOption,
  PosProduct,
  ProductRecord,
  StockRecord,
  StockRow,
  TransferItemRecord,
  TransferRecord,
} from './lib/catalog'
import { translateVisibleUi } from './lib/uiTranslations'
import { MasterAdjustmentsView, MasterAuditLogsView, MasterCategoriesView, MasterLocationsView, MasterOpeningStocksView } from './components/MasterAdminViews'

const masterNavItems: Array<{ label: string; icon: typeof LayoutDashboard; badge?: string }> = [
  { label: 'Ringkasan', icon: LayoutDashboard },
  { label: 'Kasir', icon: ShoppingCart },
  { label: 'Produk', icon: Package },
  { label: 'Kategori', icon: Tags },
  { label: 'Stok', icon: Boxes },
  { label: 'Stok Awal', icon: PackagePlus },
  { label: 'Adjustment', icon: ClipboardPenLine },
  { label: 'Transfer', icon: Truck },
  { label: 'Laporan Transfer', icon: ArrowDownToLine },
  { label: 'Pembelian', icon: ClipboardList },
  { label: 'Laporan', icon: Grid2X2 },
  { label: 'Lokasi', icon: MapPin },
  { label: 'Audit Log', icon: ScrollText },
]

const operationalNavItems: Array<{ label: string; icon: typeof LayoutDashboard }> = [
  { label: 'Kasir', icon: ShoppingCart },
  { label: 'Transfer', icon: Truck },
  { label: 'Laporan', icon: Grid2X2 },
]

function getInitialActiveMenu(profile: Profile) {
  const defaultMenu = profile.role === 'MASTER' ? 'Ringkasan' : profile.role === 'OWNER' ? 'Laporan' : 'Kasir'
  const availableMenus = profile.role === 'MASTER'
    ? [...masterNavItems.map((item) => item.label), 'Pelanggan', 'Akses tim', 'Pengaturan']
    : profile.role === 'OWNER'
      ? ['Laporan']
      : operationalNavItems.map((item) => item.label)
  try {
    const savedMenu = window.localStorage.getItem(`faminis:last-menu:${profile.id}`)
    return savedMenu && availableMenus.includes(savedMenu) ? savedMenu : defaultMenu
  } catch {
    return defaultMenu
  }
}

type DashboardData = {
  transactions: Array<{ id: string; invoice_no: string; location_id: string; grand_total: number; created_at: string; cancelled_at?: string | null; sale_type?: 'ECER' | 'GROSIR' | 'TIKTOK' | 'SHOPEE'; payment_method?: 'CASH' | 'QRIS' | 'TRANSFER' | 'DEBIT' | 'CREDIT' | null }>
  transactionItems: Array<{ transaction_id: string; product_id: string; quantity: number }>
  products: Array<{ id: string; name: string; sku?: string; category_id?: string | null; active: boolean }>
  stock: Array<{ product_id: string; location_id: string; quantity: number }>
  movements: Array<{ id: string; movement_type: string; quantity: number; location_id: string; created_at: string }>
  locations: LocationOption[]
  transfers: Array<{ id: string; source_location_id: string; destination_location_id: string; status: string; notes: string | null; created_at: string; requested_by: string | null }>
  transferItems: Array<{ id: string; transfer_id: string; product_id: string; shipped_quantity: number; received_quantity: number | null; discrepancy_reason: string | null }>
  purchases: Array<{ id: string; supplier_name: string | null; location_id: string; received_at: string; created_by: string | null }>
  purchaseItems: Array<{ id: string; receipt_id: string; product_id: string; quantity: number; purchase_cost: number | null }>
  lowStockThreshold: number
}

type ReportSalesSnapshot = Pick<DashboardData, 'transactions' | 'transactionItems'>
type SummaryPeriod = 'daily' | 'weekly' | 'monthly'
type ReportExportFilter = { periodLabel: string; startTime: number | null; endTime: number | null; locationIds: string[]; hasValidPeriod: boolean }
type PaymentMethod = 'CASH' | 'QRIS' | 'TRANSFER' | 'DEBIT' | 'CREDIT'
type SaleHistoryItem = {
  product_id: string
  quantity: number
  unit_price: number
  products: { name: string; sku: string; active: boolean } | null
}
type SalePayment = { method: PaymentMethod; paid_amount: number; change_amount: number }
type SaleHistoryRecord = {
  id: string
  invoice_no: string
  location_id: string
  edited_at: string | null
  cancelled_at: string | null
  subtotal: number
  discount: number
  grand_total: number
  created_at: string
  transaction_items: SaleHistoryItem[]
  payments: SalePayment[] | SalePayment | null
}
type SaleEditProduct = { id: string; sku: string; name: string; unit: string; active: boolean }
type EditableSaleItem = { key: string; product_id: string; product_name: string; product_active: boolean; quantity: string; unit_price: string }

function getSummaryPeriodRange(period: SummaryPeriod, referenceDate = new Date()) {
  const start = new Date(referenceDate)
  start.setHours(0, 0, 0, 0)
  if (period === 'weekly') start.setDate(start.getDate() - ((start.getDay() + 6) % 7))
  if (period === 'monthly') start.setDate(1)
  const end = new Date(start)
  if (period === 'daily') end.setDate(end.getDate() + 1)
  if (period === 'weekly') end.setDate(end.getDate() + 7)
  if (period === 'monthly') end.setMonth(end.getMonth() + 1)
  return { start, end }
}

function getLocalDateInputValue(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function getCreatedAtForLocalDate(value: string, targetDate: string) {
  const date = new Date(value)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(targetDate)
  if (Number.isNaN(date.getTime()) || !match) return null
  const [, yearText, monthText, dayText] = match
  const year = Number(yearText)
  const month = Number(monthText)
  const day = Number(dayText)
  if (month < 1 || month > 12 || day < 1 || day > 31) return null
  date.setFullYear(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date.toISOString()
}

function getLowStockThreshold(value: unknown) {
  const settingValue = typeof value === 'object' && value !== null && 'value' in value ? value.value : value
  const threshold = Number(settingValue)
  return (typeof settingValue === 'number' || typeof settingValue === 'string') && Number.isFinite(threshold) && threshold >= 0 ? threshold : 5
}

type NotificationRecord = { id: string; action: string; description: string | null; created_at: string }
type TransferAlert = { title: string; message: string; status: string }

async function requestDeviceNotifications() {
  if (!('Notification' in window)) return 'unsupported' as const
  if (Notification.permission === 'default') return Notification.requestPermission()
  return Notification.permission
}

async function showDeviceNotification(title: string, message: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return
  try {
    const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.ready : null
    if (registration?.showNotification) await registration.showNotification(title, { body: message, icon: '/icons/faminis-192.svg', tag: 'faminis-transfer' })
    else new Notification(title, { body: message })
  } catch (error) {
    console.warn('Device notification unavailable', error)
  }
}

function decodeVapidKey(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4)
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(window.atob(base64), (character) => character.charCodeAt(0))
}

async function registerPushSubscription(userId: string) {
  const vapidPublicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY
  if (!supabase || !vapidPublicKey || !('serviceWorker' in navigator) || !('PushManager' in window)) return false
  try {
    const registration = await navigator.serviceWorker.ready
    const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: decodeVapidKey(vapidPublicKey) })
    const json = subscription.toJSON()
    if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) return false
    const { error } = await supabase.from('push_subscriptions').upsert({ user_id: userId, endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, user_agent: navigator.userAgent }, { onConflict: 'user_id,endpoint' })
    return !error
  } catch (error) {
    console.warn('Push subscription unavailable', error)
    return false
  }
}

class AppErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Application render error', error, info)
  }

  render() {
    if (this.state.hasError) {
      return <div className="auth-state"><div className="login-card"><div className="brand login-brand"><span className="brand-mark">F</span><span>faminis<span className="brand-dot">.</span></span></div><h1>Kasir perlu dimuat ulang.</h1><p className="subtitle">Data produk tidak dapat ditampilkan. Muat ulang halaman lalu coba lagi.</p><button className="button button-primary" type="button" onClick={() => window.location.reload()}>Muat ulang</button></div></div>
    }
    return this.props.children
  }
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value)
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('id-ID').format(value)
}

function App() {
  useEffect(() => {
    const applyTranslations = () => translateVisibleUi(document.body)
    applyTranslations()
    const observer = new MutationObserver(applyTranslations)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [])

  const [sessionReady, setSessionReady] = useState(!supabase)
    const [session, setSession] = useState<{ user: { id: string; email?: string } } | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileError, setProfileError] = useState('')

  useEffect(() => {
    const client = supabase
    if (!client) return
    let mounted = true
    const sessionTimeout = window.setTimeout(() => {
      if (mounted) setSessionReady(true)
    }, 8000)
    void client.auth.getSession().then(async ({ data }) => {
      if (!mounted) return
      if (data.session) {
        setSession({ user: { id: data.session.user.id, email: data.session.user.email } })
        const { data: userProfile, error } = await client.from('profiles').select('id, full_name, role, location_id, active').eq('id', data.session.user.id).maybeSingle()
        if (mounted && error) setProfileError(`Profile tidak dapat dibaca: ${error.message}`)
        else if (mounted && !userProfile) setProfileError('Login berhasil, tetapi profile user belum dibuat di tabel public.profiles.')
        else if (mounted && userProfile?.active) setProfile(userProfile as Profile)
        else if (mounted) setProfileError('User tidak aktif. Hubungi administrator.')
      }
      setSessionReady(true)
    }).catch((error: unknown) => {
      console.error('Session check failed', error)
      if (mounted) setSessionReady(true)
    }).finally(() => window.clearTimeout(sessionTimeout))
    const { data: listener } = client.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession ? { user: { id: nextSession.user.id, email: nextSession.user.email } } : null)
      if (!nextSession) { setProfile(null); setProfileError('') }
    })
    return () => { mounted = false; window.clearTimeout(sessionTimeout); listener.subscription.unsubscribe() }
  }, [])

  if (!sessionReady) return <div className="auth-state"><div className="brand-mark">F</div><p>Memeriksa sesi login...</p></div>
  const client = supabase
  if (!client) return <ConfigurationState />
  if (!session || !profile) return profileError
    ? <ProfileErrorScreen message={profileError} onRetry={() => { window.location.reload() }} onLogout={() => { void client.auth.signOut() }} />
    : <LoginScreen onLogin={async (nextSession) => {
      setSession(nextSession)
      const { data: userProfile, error } = await client.from('profiles').select('id, full_name, role, location_id, active').eq('id', nextSession.user.id).maybeSingle()
      if (error) setProfileError(`Profile tidak dapat dibaca: ${error.message}`)
      else if (!userProfile) setProfileError('Login berhasil, tetapi profile user belum dibuat di tabel public.profiles.')
      else if (!userProfile.active) setProfileError('User tidak aktif. Hubungi administrator.')
      else setProfile(userProfile as Profile)
    }} />

  return <AppErrorBoundary><Dashboard profile={profile} onLogout={() => { void client.auth.signOut() }} /></AppErrorBoundary>
}

function LoginScreen({ onLogin }: { onLogin: (session: { user: { id: string; email?: string } }) => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!supabase) return
    setLoading(true)
    setError('')
    const { data, error: authError } = await supabase.auth.signInWithPassword({ email, password })
    if (authError || !data.session) setError('Login gagal. Periksa email dan password Anda.')
    else onLogin({ user: { id: data.session.user.id, email: data.session.user.email } })
    setLoading(false)
  }

  return <div className="auth-state"><div className="login-card"><div className="brand login-brand"><span className="brand-mark">F</span><span>faminis<span className="brand-dot">.</span></span></div><p className="eyebrow">FAMINIS BAROKAH</p><h1>Selamat datang.</h1><p className="subtitle">Masuk untuk mengelola operasional toko dengan aman.</p><form onSubmit={submit}><label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label><label>Kata sandi<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>{error && <p className="form-error">{error}</p>}<button className="button button-primary login-submit" disabled={loading}>{loading ? 'Sedang masuk...' : 'Masuk'}</button></form></div></div>
}

function ProfileErrorScreen({ message, onRetry, onLogout }: { message: string; onRetry: () => void; onLogout: () => void }) {
  return <div className="auth-state"><div className="login-card"><div className="brand login-brand"><span className="brand-mark">F</span><span>faminis<span className="brand-dot">.</span></span></div><p className="eyebrow">SESI DITEMUKAN</p><h1>Profil belum siap.</h1><p className="subtitle">{message}</p><div className="profile-help"><code>public.profiles</code> harus memiliki row dengan <code>id</code> yang sama dengan user Supabase.</div><div className="login-actions"><button className="button button-primary" onClick={onRetry}>Coba lagi</button><button className="button button-secondary" onClick={onLogout}>Keluar</button></div></div></div>
}

function ConfigurationState() {
  return <div className="auth-state"><div className="login-card"><div className="brand login-brand"><span className="brand-mark">F</span><span>faminis<span className="brand-dot">.</span></span></div><h1>Hubungkan Supabase.</h1><p className="subtitle">Tambahkan VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY ke .env.local, lalu jalankan ulang server.</p></div></div>
}

function Dashboard({ profile, onLogout }: { profile: Profile; onLogout: () => void }) {
  const isMasterUser = profile.role === 'MASTER'
  const [active, setActive] = useState(() => getInitialActiveMenu(profile))
  const [summaryPeriod, setSummaryPeriod] = useState<SummaryPeriod>('daily')
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  useEffect(() => {
    if (!mobileMoreOpen) return
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileMoreOpen(false)
    }
    document.addEventListener('keydown', closeWithEscape)
    return () => document.removeEventListener('keydown', closeWithEscape)
  }, [mobileMoreOpen])
  useEffect(() => {
    try {
      window.localStorage.setItem(`faminis:last-menu:${profile.id}`, active)
    } catch {
      return
    }
  }, [active, profile.id])
  const [location, setLocation] = useState('all')
  const summaryPeriodRange = getSummaryPeriodRange(summaryPeriod)
  const summaryPeriodStart = summaryPeriodRange.start.toISOString()
  const summaryPeriodEnd = summaryPeriodRange.end.toISOString()
  const visibleNavItems = isMasterUser ? masterNavItems : profile.role === 'OWNER' ? [{ label: 'Laporan', icon: Grid2X2 }] : operationalNavItems
  const mobilePrimaryItems = visibleNavItems.slice(0, isMasterUser ? 4 : visibleNavItems.length)
  const mobileMoreItems = isMasterUser
    ? [...visibleNavItems.slice(4), { label: 'Pelanggan', icon: Users }, { label: 'Akses tim', icon: UserRound }, { label: 'Pengaturan', icon: Settings }]
    : []
  const [query, setQuery] = useState('')
  const [dashboard, setDashboard] = useState<DashboardData>({
    transactions: [],
    transactionItems: [],
    products: [],
    stock: [],
    movements: [],
    locations: [],
    transfers: [],
    transferItems: [],
    purchases: [],
    purchaseItems: [],
    lowStockThreshold: 5,
  })
  const [dashboardState, setDashboardState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [summaryTransactions, setSummaryTransactions] = useState<DashboardData['transactions']>([])
  const [summaryMovements, setSummaryMovements] = useState<DashboardData['movements']>([])
  const [summaryState, setSummaryState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [summaryRefreshKey, setSummaryRefreshKey] = useState(0)
  const [notifications, setNotifications] = useState<NotificationRecord[]>([])
  const [transferAlert, setTransferAlert] = useState<TransferAlert | null>(null)

  useEffect(() => {
    if (!supabase) return
    let mounted = true
    void supabase.from('audit_logs').select('id, action, description, created_at').order('created_at', { ascending: false }).limit(5).then(({ data }) => {
      if (mounted) setNotifications((data ?? []) as NotificationRecord[])
    })
    return () => { mounted = false }
  }, [profile.id])

  useEffect(() => {
    const button = document.querySelector<HTMLButtonElement>('.notification')
    if (!button) return
    const container = button.closest<HTMLElement>('.top-actions') ?? button.parentElement
    if (!container) return
    const popover = document.createElement('div')
    popover.className = 'notification-popover'
    popover.setAttribute('role', 'dialog')
    popover.setAttribute('aria-label', 'Notifikasi aktivitas')
    const heading = document.createElement('strong')
    heading.textContent = 'Aktivitas terbaru'
    popover.append(heading)
    const permissionButton = document.createElement('button')
    permissionButton.type = 'button'
    permissionButton.className = 'notification-enable'
    permissionButton.textContent = 'Aktifkan notifikasi perangkat'
    permissionButton.addEventListener('click', async () => {
      const permission = await requestDeviceNotifications()
      const subscribed = permission === 'granted' && await registerPushSubscription(profile.id)
      permissionButton.textContent = subscribed ? 'Notifikasi perangkat aktif' : permission === 'denied' ? 'Notifikasi diblokir di browser' : 'Notifikasi belum tersedia'
      permissionButton.disabled = subscribed
    })
    popover.append(permissionButton)
    if (!notifications.length) {
      const empty = document.createElement('p')
      empty.textContent = 'Belum ada aktivitas operasional terbaru.'
      popover.append(empty)
    } else {
      const list = document.createElement('div')
      list.className = 'notification-list'
      notifications.forEach((item) => {
        const entry = document.createElement('article')
        const action = document.createElement('strong')
        action.textContent = item.action
        const description = document.createElement('span')
        description.textContent = item.description ?? 'Aktivitas operasional'
        const date = document.createElement('small')
        date.textContent = new Date(item.created_at).toLocaleString('id-ID')
        entry.append(action, description, date)
        list.append(entry)
      })
      popover.append(list)
    }
    popover.hidden = true
    container.append(popover)
    const handleNotificationClick = () => {
      popover.hidden = !popover.hidden
      button.setAttribute('aria-expanded', String(!popover.hidden))
    }
    const closeNotification = () => {
      popover.hidden = true
      button.setAttribute('aria-expanded', 'false')
    }
    const handleDocumentPointerDown = (event: PointerEvent) => {
      const target = event.target as Node
      if (!popover.hidden && target !== button && !popover.contains(target)) closeNotification()
    }
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeNotification()
    }
    button.setAttribute('aria-expanded', 'false')
    button.addEventListener('click', handleNotificationClick)
    document.addEventListener('pointerdown', handleDocumentPointerDown)
    document.addEventListener('keydown', handleDocumentKeyDown)
    return () => {
      button.removeEventListener('click', handleNotificationClick)
      document.removeEventListener('pointerdown', handleDocumentPointerDown)
      document.removeEventListener('keydown', handleDocumentKeyDown)
      popover.remove()
    }
  }, [notifications, profile.id])

  useEffect(() => {
    const actions = document.querySelector<HTMLElement>('.top-actions')
    if (!actions || actions.querySelector('.mobile-logout-button')) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'icon-button mobile-logout-button'
    button.setAttribute('aria-label', 'Keluar')
    button.title = 'Keluar'
    button.textContent = 'Keluar'
    button.addEventListener('click', onLogout)
    actions.append(button)
    return () => { button.removeEventListener('click', onLogout); button.remove() }
  }, [onLogout])

  useEffect(() => {
    if (!supabase) return
    const client = supabase
    let mounted = true
    async function loadDashboard() {
      setDashboardState('loading')
      const [
        transactionsResult,
        transactionItemsResult,
        productsResult,
        stockResult,
        movementsResult,
        availableLocationsResult,
        transfersResult,
        transferItemsResult,
        purchasesResult,
        purchaseItemsResult,
        settingsResult,
      ] = await Promise.allSettled([
        client.from('transactions').select('id, invoice_no, location_id, grand_total, created_at, cancelled_at, sale_type, payments(method)').order('created_at', { ascending: false }).limit(100),
        client.from('transaction_items').select('transaction_id, product_id, quantity').order('transaction_id'),
        client.from('products').select('id, name, sku, category_id, active').order('name'),
        client.rpc('get_stock_report'),
        client.from('stock_movements').select('id, movement_type, quantity, location_id, created_at').order('created_at', { ascending: false }).limit(8),
        client.from('locations').select('id, name, kind').eq('active', true).order('name'),
        client.from('stock_transfers').select('id, source_location_id, destination_location_id, status, notes, created_at, requested_by').order('created_at', { ascending: false }).limit(100),
        client.from('stock_transfer_items').select('id, transfer_id, product_id, shipped_quantity, received_quantity, discrepancy_reason'),
        client.from('purchase_receipts').select('id, supplier_name, location_id, received_at, created_by').order('received_at', { ascending: false }).limit(100),
        client.from('purchase_receipt_items').select('id, receipt_id, product_id, quantity, purchase_cost'),
        client.from('settings').select('value').eq('key', 'low_stock_threshold').maybeSingle(),
      ])
      if (!mounted) return

      const rawTransactions = transactionsResult.status === 'fulfilled' ? (transactionsResult.value.data ?? []) : []
      const transactions = rawTransactions.map((transaction) => {
        const payment = Array.isArray(transaction.payments) ? transaction.payments[0] : transaction.payments
        return { ...transaction, payment_method: payment?.method ?? null }
      })
      const transactionItems = transactionItemsResult.status === 'fulfilled' ? (transactionItemsResult.value.data ?? []) : []
      const products = productsResult.status === 'fulfilled' ? (productsResult.value.data ?? []) : []
      const stock = stockResult.status === 'fulfilled' ? (stockResult.value.data ?? []) : []
      const movements = movementsResult.status === 'fulfilled' ? (movementsResult.value.data ?? []) : []
      const availableLocations = availableLocationsResult.status === 'fulfilled' ? (availableLocationsResult.value.data ?? []) : []
      const transfers = transfersResult.status === 'fulfilled' ? (transfersResult.value.data ?? []) : []
      const transferItems = transferItemsResult.status === 'fulfilled' ? (transferItemsResult.value.data ?? []) : []
      const purchases = purchasesResult.status === 'fulfilled' ? (purchasesResult.value.data ?? []) : []
      const purchaseItems = purchaseItemsResult.status === 'fulfilled' ? (purchaseItemsResult.value.data ?? []) : []

      const hasCriticalData = transactions.length || products.length || availableLocations.length || stock.length
      const hadAnyError = [
        transactionsResult,
        transactionItemsResult,
        productsResult,
        stockResult,
        movementsResult,
        availableLocationsResult,
        transfersResult,
        transferItemsResult,
        purchasesResult,
        purchaseItemsResult,
      ].some((result) => result.status === 'rejected' || (result.status === 'fulfilled' && result.value?.error))

      if (!mounted) return
      if (!hasCriticalData && hadAnyError) {
        setDashboardState('error')
        return
      }

      setDashboard({
        transactions,
        transactionItems,
        products,
        stock,
        movements,
        locations: availableLocations,
        transfers,
        transferItems,
        purchases,
        purchaseItems,
        lowStockThreshold: getLowStockThreshold(settingsResult.status === 'fulfilled' ? settingsResult.value.data?.value : undefined),
      })
      setDashboardState('ready')
    }
    void loadDashboard()
    const refresh = () => { void loadDashboard() }
    window.addEventListener('faminis:data-changed', refresh)
    return () => { mounted = false; window.removeEventListener('faminis:data-changed', refresh) }
  }, [profile.id, active])

  useEffect(() => {
    const refreshSummary = () => setSummaryRefreshKey((current) => current + 1)
    window.addEventListener('faminis:data-changed', refreshSummary)
    return () => window.removeEventListener('faminis:data-changed', refreshSummary)
  }, [])

  useEffect(() => {
    if (!supabase || !isMasterUser || active !== 'Ringkasan') return
    let mounted = true
    void Promise.all([
      supabase.from('transactions').select('id, invoice_no, location_id, grand_total, created_at, cancelled_at, sale_type, payments(method)').gte('created_at', summaryPeriodStart).lt('created_at', summaryPeriodEnd).order('created_at', { ascending: false }),
      supabase.from('stock_movements').select('id, movement_type, quantity, location_id, created_at').gte('created_at', summaryPeriodStart).lt('created_at', summaryPeriodEnd).order('created_at', { ascending: false }),
    ]).then(([transactionsResult, movementsResult]) => {
      if (!mounted) return
      if (transactionsResult.error || movementsResult.error) {
        setSummaryState('error')
        setDashboardState('error')
        return
      }
      const transactions = (transactionsResult.data ?? []).map((transaction) => {
        const payment = Array.isArray(transaction.payments) ? transaction.payments[0] : transaction.payments
        return { ...transaction, payment_method: payment?.method ?? null }
      })
      setSummaryTransactions(transactions)
      setSummaryMovements(movementsResult.data ?? [])
      setSummaryState('ready')
      setDashboardState('ready')
    }).catch(() => {
      if (mounted) {
        setSummaryState('error')
        setDashboardState('error')
      }
    })
    return () => { mounted = false }
  }, [active, isMasterUser, summaryPeriodStart, summaryPeriodEnd, summaryRefreshKey])

  useEffect(() => {
    if (!supabase) return
    const client = supabase
    const channel = client.channel(`transfer-notifications-${profile.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_transfers' }, (payload) => {
        if (payload.eventType === 'DELETE') return
        const transfer = payload.new as { id?: string; source_location_id?: string; destination_location_id?: string; status?: string }
        const isMaster = profile.role === 'MASTER' || profile.role === 'OWNER'
        const isRelevant = isMaster || Boolean(profile.location_id && [transfer.source_location_id, transfer.destination_location_id].includes(profile.location_id))
        if (!isRelevant || !transfer.status) return
        const statusMessages: Record<string, string> = {
          DRAFT: 'Transfer baru dibuat dan menunggu dikirim.',
          REQUESTED: 'Transfer menunggu persetujuan.',
          APPROVED: 'Transfer sudah disetujui dan siap diproses.',
          SHIPPED: 'Transfer sedang dikirim ke lokasi tujuan.',
          RECEIVED: 'Transfer sudah diterima dan menunggu finalisasi.',
          COMPLETED: 'Transfer sudah selesai.',
        }
        const statusTitles: Record<string, string> = {
          DRAFT: 'Transfer baru',
          REQUESTED: 'Transfer menunggu persetujuan',
          APPROVED: 'Transfer disetujui',
          SHIPPED: 'Transfer sedang dikirim',
          RECEIVED: 'Transfer sudah diterima',
          COMPLETED: 'Transfer selesai',
        }
        const title = statusTitles[transfer.status] ?? 'Pembaruan transfer'
        const message = statusMessages[transfer.status] ?? 'Ada perubahan pada transfer yang terkait dengan lokasi Anda.'
        setTransferAlert({ title, message, status: transfer.status })
        void showDeviceNotification(title, message)
        window.dispatchEvent(new Event('faminis:data-changed'))
      })
      .subscribe()
    return () => { void client.removeChannel(channel) }
  }, [profile.id, profile.location_id, profile.role])

  const locationId = location === 'all' ? null : location
  const visibleTransactions = summaryTransactions.filter((item) => !item.cancelled_at && (!locationId || item.location_id === locationId))
  const activeProductIds = new Set(dashboard.products.filter((item) => item.active).map((item) => item.id))
  const activeLocationIds = new Set(dashboard.locations.map((item) => item.id))
  const visibleStock = dashboard.stock.filter((item) => activeProductIds.has(item.product_id) && activeLocationIds.has(item.location_id) && (!locationId || item.location_id === locationId))
  const visibleMovements = summaryMovements.filter((item) => !locationId || item.location_id === locationId)
  const revenue = visibleTransactions.reduce((sum, item) => sum + Number(item.grand_total), 0)
  const visibleTransactionIds = new Set(visibleTransactions.map((item) => item.id))
  const itemsSold = dashboard.transactionItems.filter((item) => visibleTransactionIds.has(item.transaction_id)).reduce((sum, item) => sum + Number(item.quantity), 0)
  const lowStock = new Set(visibleStock.filter((item) => item.quantity <= dashboard.lowStockThreshold).map((item) => `${item.product_id}:${item.location_id}`)).size
  const overviewLocations = [{ id: 'all', name: 'Semua lokasi' }, ...dashboard.locations]
  const locationRevenue = overviewLocations
    .filter((item) => item.id !== 'all')
    .map((item) => {
      const total = summaryTransactions.filter((entry) => !entry.cancelled_at && entry.location_id === item.id && (!locationId || entry.location_id === locationId)).reduce((sum, entry) => sum + Number(entry.grand_total), 0)
      return { ...item, total }
    })
    .sort((left, right) => right.total - left.total)
  const maxLocationRevenue = Math.max(...locationRevenue.map((item) => item.total), 1)
  const summaryPeriodLabels: Record<SummaryPeriod, string> = { daily: 'Harian', weekly: 'Mingguan', monthly: 'Bulanan' }
  const summaryStartLabel = summaryPeriodRange.start.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
  const summaryEndDate = new Date(summaryPeriodRange.end)
  summaryEndDate.setDate(summaryEndDate.getDate() - 1)
  const summaryEndLabel = summaryEndDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
  const summaryRangeLabel = summaryPeriod === 'daily' ? summaryStartLabel : `${summaryStartLabel} - ${summaryEndLabel}`
  const daysInSummaryMonth = new Date(summaryPeriodRange.end.getFullYear(), summaryPeriodRange.end.getMonth(), 0).getDate()
  const chartBucketCount = summaryPeriod === 'daily'
    ? 6
    : summaryPeriod === 'weekly'
      ? 7
      : Math.ceil(daysInSummaryMonth / 7)
  const revenueByChartBucket = new Map<string, number>()
  for (const transaction of visibleTransactions) {
    const date = new Date(transaction.created_at)
    const dayKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const key = summaryPeriod === 'daily'
      ? `${dayKey}-${String(Math.floor(date.getHours() / 4) * 4).padStart(2, '0')}`
      : summaryPeriod === 'monthly'
        ? `week-${Math.floor((date.getDate() - 1) / 7)}`
        : dayKey
    revenueByChartBucket.set(key, (revenueByChartBucket.get(key) ?? 0) + Number(transaction.grand_total))
  }
  const lastSevenDays = Array.from({ length: chartBucketCount }, (_, index) => {
    const date = new Date(summaryPeriodRange.start)
    if (summaryPeriod === 'daily') date.setHours(index * 4)
    if (summaryPeriod === 'weekly') date.setDate(date.getDate() + index)
    if (summaryPeriod === 'monthly') date.setDate(date.getDate() + index * 7)
    const dayKey = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    const key = summaryPeriod === 'daily'
      ? `${dayKey}-${String(index * 4).padStart(2, '0')}`
      : summaryPeriod === 'monthly'
        ? `week-${index}`
        : dayKey
    return {
      label: summaryPeriod === 'daily'
        ? `${String(index * 4).padStart(2, '0')}:00`
        : date.toLocaleDateString('id-ID', { day: '2-digit', month: summaryPeriod === 'weekly' ? 'short' : undefined }),
      total: revenueByChartBucket.get(key) ?? 0,
    }
  })
  const maxChartRevenue = Math.max(...lastSevenDays.map((item) => item.total), 1)
  const chartPoints = lastSevenDays.map((item, index) => {
    const x = 18 + (index / Math.max(lastSevenDays.length - 1, 1)) * 660
    const y = 165 - (item.total / maxChartRevenue) * 115
    return `${index === 0 ? 'M' : 'L'}${x},${y}`
  }).join(' ')
  const chartFill = `${chartPoints} L660,190 L18,190 Z`

  function getOperationalReportData(scope: 'all' | 'selected' = 'all', periodScoped = false, exportFilter?: ReportExportFilter, salesSnapshot?: ReportSalesSnapshot) {
    const allLocationIds = dashboard.locations.map((item) => item.id)
    const selectedScopeLocationIds = location === 'all'
      ? allLocationIds
      : [location]
    const scopeLocationIds = (profile.role === 'MASTER' || profile.role === 'OWNER')
      ? exportFilter?.locationIds ?? (scope === 'selected' || periodScoped ? selectedScopeLocationIds : allLocationIds)
      : [profile.location_id].filter(Boolean) as string[]
    const isInReportDateScope = (createdAt: string) => {
      if (periodScoped) {
        const timestamp = new Date(createdAt).getTime()
        return timestamp >= summaryPeriodRange.start.getTime() && timestamp < summaryPeriodRange.end.getTime()
      }
      if (!exportFilter) return true
      if (!exportFilter.hasValidPeriod) return false
      const timestamp = new Date(createdAt).getTime()
      return (exportFilter.startTime === null || timestamp >= exportFilter.startTime) && (exportFilter.endTime === null || timestamp <= exportFilter.endTime)
    }
    const reportTransactions = (periodScoped ? summaryTransactions : salesSnapshot?.transactions ?? dashboard.transactions)
      .filter((item) => !item.cancelled_at && scopeLocationIds.includes(item.location_id) && isInReportDateScope(item.created_at))
    const reportTransactionItems = salesSnapshot?.transactionItems ?? dashboard.transactionItems
    const productName = (productId: string) => dashboard.products.find((product) => product.id === productId)?.name ?? 'Produk'
    const locationName = (locationId: string | null | undefined) => dashboard.locations.find((item) => item.id === locationId)?.name ?? 'Tidak diketahui'
    const formatTransferId = (id: string) => id.replace(/-/g, '').slice(0, 8).toUpperCase()

    const salesRows = reportTransactions
      .flatMap((item) => {
        const details = reportTransactionItems.filter((entry) => entry.transaction_id === item.id)
        if (!details.length) {
          return [{
            invoice_no: item.invoice_no,
            location: locationName(item.location_id),
            product_name: 'Produk',
            quantity: 0,
            grand_total: Number(item.grand_total),
            created_at: new Date(item.created_at).toISOString(),
            payment_status: 'PAID',
          }]
        }
        return details.map((entry) => ({
          invoice_no: item.invoice_no,
          location: locationName(item.location_id),
          product_name: productName(entry.product_id),
          quantity: Number(entry.quantity),
          grand_total: Number(item.grand_total),
          created_at: new Date(item.created_at).toISOString(),
          payment_status: 'PAID',
        }))
      })

    const transferRows = dashboard.transfers
      .filter((item) => isInReportDateScope(item.created_at) && (scopeLocationIds.includes(item.source_location_id) || scopeLocationIds.includes(item.destination_location_id)))
      .flatMap((item) => {
        const details = dashboard.transferItems.filter((entry) => entry.transfer_id === item.id)
        if (!details.length) {
          return [{
            transfer_id: formatTransferId(item.id),
            source: locationName(item.source_location_id),
            destination: locationName(item.destination_location_id),
            status: item.status,
            product_name: 'Produk',
            shipped_quantity: 0,
            received_quantity: 0,
            notes: item.notes ?? '',
            created_at: new Date(item.created_at).toISOString(),
          }]
        }
        return details.map((entry) => ({
          transfer_id: formatTransferId(item.id),
          source: locationName(item.source_location_id),
          destination: locationName(item.destination_location_id),
          status: item.status,
          product_name: productName(entry.product_id),
          shipped_quantity: Number(entry.shipped_quantity ?? 0),
          received_quantity: Number(entry.received_quantity ?? 0),
          notes: item.notes ?? '',
          created_at: new Date(item.created_at).toISOString(),
        }))
      })

    const purchaseRows = dashboard.purchases
      .filter((item) => scopeLocationIds.includes(item.location_id) && isInReportDateScope(item.received_at))
      .flatMap((item) => {
        const details = dashboard.purchaseItems.filter((entry) => entry.receipt_id === item.id)
        if (!details.length) {
          return [{
            supplier: item.supplier_name ?? 'Unknown',
            location: locationName(item.location_id),
            product_name: 'Produk',
            quantity: 0,
            created_at: new Date(item.received_at).toISOString(),
          }]
        }
        return details.map((entry) => ({
          supplier: item.supplier_name ?? 'Unknown',
          location: locationName(item.location_id),
          product_name: productName(entry.product_id),
          quantity: Number(entry.quantity),
          created_at: new Date(item.received_at).toISOString(),
        }))
      })

    const stockMap = new Map<string, number>()
    for (const item of dashboard.stock.filter((entry) => scopeLocationIds.includes(entry.location_id))) {
      stockMap.set(`${item.location_id}:${item.product_id}`, Number(item.quantity))
    }
    const stockRows = scopeLocationIds.flatMap((locationId) => dashboard.products.filter((product) => product.active).map((product) => ({
      product: productName(product.id),
      location: locationName(locationId),
      quantity: Number(stockMap.get(`${locationId}:${product.id}`) ?? 0),
    })))
      .sort((left, right) => left.location.localeCompare(right.location) || left.product.localeCompare(right.product))

    const movementRows = (periodScoped ? summaryMovements : dashboard.movements)
      .filter((item) => scopeLocationIds.includes(item.location_id) && isInReportDateScope(item.created_at))
      .map((item) => ({
        movement_type: item.movement_type,
        location: locationName(item.location_id),
        quantity: Number(item.quantity),
        created_at: new Date(item.created_at).toISOString(),
      }))

    return {
      locationName,
      salesRows,
      transferRows,
      purchaseRows,
      stockRows,
      movementRows,
      summary: {
        role: profile.role,
        locationScope: scopeLocationIds.length ? scopeLocationIds.map((id) => locationName(id)).join(' | ') : 'Tidak ada lokasi',
        totalRevenue: reportTransactions.reduce((sum, item) => sum + Number(item.grand_total), 0),
        totalTransactions: reportTransactions.length,
        totalTransfers: transferRows.length,
        totalPurchases: purchaseRows.length,
        lowStockCount: stockRows.filter((item) => item.quantity <= 5).length,
        totalStock: stockRows.reduce((sum, item) => sum + item.quantity, 0),
      },
    }
  }

  function downloadCsvReport(scope: 'all' | 'selected' = 'all', exportFilter?: ReportExportFilter, salesSnapshot?: ReportSalesSnapshot) {
    const periodScoped = active === 'Ringkasan'
    const report = getOperationalReportData(periodScoped ? 'selected' : scope, periodScoped, exportFilter, salesSnapshot)
    const periodLabel = periodScoped ? `${summaryPeriodLabels[summaryPeriod]} - ${summaryRangeLabel}` : exportFilter?.periodLabel
    const csvData = [
      ['Laporan', 'Operasional Faminis'],
      ['Role user', report.summary.role],
      ['Batas lokasi', report.summary.locationScope],
      ...(periodLabel ? [['Periode', periodLabel]] : []),
      ['Total omzet', formatCurrency(report.summary.totalRevenue)],
      ['Jumlah transaksi', String(report.summary.totalTransactions)],
      ['Jumlah transfer', String(report.summary.totalTransfers)],
      ['Jumlah pembelian', String(report.summary.totalPurchases)],
      ['Jumlah stok menipis', String(report.summary.lowStockCount)],
      ['Total stok tersedia', String(report.summary.totalStock)],
      ['Dibuat pada', new Date().toLocaleString('id-ID')],
      [],
      ['PENJUALAN'],
      ['Nomor invoice', 'Lokasi', 'Produk', 'Jumlah', 'Total', 'Waktu transaksi', 'Status pembayaran'],
      ...report.salesRows.map((row) => [row.invoice_no, row.location, row.product_name, row.quantity, row.grand_total, row.created_at, row.payment_status]),
      [],
      ['TRANSFER'],
      ['Nomor transfer', 'Lokasi asal', 'Lokasi tujuan', 'Status', 'Produk', 'Jumlah kirim', 'Jumlah terima', 'Catatan', 'Waktu dibuat'],
      ...report.transferRows.map((row) => [row.transfer_id, row.source, row.destination, row.status, row.product_name, row.shipped_quantity, row.received_quantity, row.notes, row.created_at]),
      [],
      ['PEMBELIAN'],
      ['Pemasok', 'Lokasi', 'Produk', 'Jumlah', 'Waktu penerimaan'],
      ...report.purchaseRows.map((row) => [row.supplier, row.location, row.product_name, row.quantity, row.created_at]),
      [],
      ['STOK'],
      ['Lokasi', 'Produk', 'Jumlah stok'],
      ...report.stockRows.map((row) => [row.location, row.product, row.quantity]),
      [],
      ['PERGERAKAN STOK'],
      ['Jenis pergerakan', 'Lokasi', 'Jumlah', 'Waktu pergerakan'],
      ...report.movementRows.map((row) => [row.movement_type, row.location, row.quantity, row.created_at]),
    ]

    const csvRows = csvData
      .map((row) => row.map((value) => `"${String(value ?? '').replaceAll('"', '""')}"`).join(','))
      .join('\n')

    if (!csvRows.trim()) return

    const blob = new Blob([csvRows], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `laporan-operasional-${exportFilter?.periodLabel ? exportFilter.periodLabel.replace(/[^0-9A-Za-z-]+/g, '-') : new Date().toISOString().slice(0, 10)}.csv`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  function downloadPdfReport(scope: 'all' | 'selected' = 'all', exportFilter?: ReportExportFilter, salesSnapshot?: ReportSalesSnapshot) {
    const periodScoped = active === 'Ringkasan'
    const report = getOperationalReportData(periodScoped ? 'selected' : scope, periodScoped, exportFilter, salesSnapshot)
    const pdfPeriodLabel = periodScoped ? `${summaryPeriodLabels[summaryPeriod]} - ${summaryRangeLabel}` : exportFilter?.periodLabel
    const document = new jsPDF({ orientation: 'landscape', unit: 'mm', format: [330.2, 215.9] })
    const pageWidth = document.internal.pageSize.getWidth()
    let cursorY = 18
    const ink = '#111312'
    const aqua = '#daf5f0'
    const yellow = '#ffdb58'
    const coral = '#ffa07a'
    const blue = '#87ceeb'
    const green = '#b5d2ad'

    document.setFillColor(aqua)
    document.rect(0, 0, pageWidth, document.internal.pageSize.getHeight(), 'F')
    document.setFillColor(yellow)
    document.setDrawColor(ink)
    document.setLineWidth(0.8)
    document.rect(12, 10, 18, 18, 'FD')
    document.setTextColor(ink)
    document.setFont('helvetica', 'bold')
    document.setFontSize(18)
    document.text('F', 18.5, 22.5)
    document.setFontSize(20)
    document.text('Laporan Operasional', 36, 18)
    document.setFont('helvetica', 'normal')
    document.setFontSize(9)
    document.text('Faminis Barokah', 36, 24)
    if (pdfPeriodLabel) {
      document.setFontSize(8)
      document.text(`Periode: ${pdfPeriodLabel}`, 36, 30)
    }
    document.setFillColor(coral)
    document.rect(pageWidth - 64, 10, 52, 12, 'FD')
    document.setFont('helvetica', 'bold')
    document.text(new Date().toLocaleDateString('id-ID'), pageWidth - 59, 17.5)
    cursorY = pdfPeriodLabel ? 42 : 38

    const summaryItems = [
      ['Role', report.summary.role, yellow],
      ['Lokasi', report.summary.locationScope, blue],
      ['Omzet', formatCurrency(report.summary.totalRevenue), green],
      ['Transaksi', String(report.summary.totalTransactions), yellow],
      ['Transfer', String(report.summary.totalTransfers), blue],
      ['Pembelian', String(report.summary.totalPurchases), coral],
    ] as const
    const summaryWidth = (pageWidth - 24 - 20) / 6
    summaryItems.forEach(([label, value, fill], index) => {
      const x = 12 + index * (summaryWidth + 4)
      document.setFillColor(fill)
      document.rect(x, cursorY, summaryWidth, 18, 'FD')
      document.setTextColor(ink)
      document.setFontSize(7)
      document.text(label.toUpperCase(), x + 3, cursorY + 5)
      document.setFontSize(10)
      document.text(String(value), x + 3, cursorY + 12)
    })
    cursorY += 28

    const addTable = (title: string, headers: string[], rows: Array<Array<string | number>>, fill: string) => {
      if (cursorY > 175) { document.addPage(); document.setFillColor(aqua); document.rect(0, 0, pageWidth, document.internal.pageSize.getHeight(), 'F'); cursorY = 16 }
      document.setFillColor(fill)
      document.setDrawColor(ink)
      document.rect(12, cursorY, pageWidth - 24, 9, 'FD')
      document.setTextColor(ink)
      document.setFont('helvetica', 'bold')
      document.setFontSize(11)
      document.text(title, 15, cursorY + 6)
      autoTable(document, { startY: cursorY + 11, head: [headers], body: rows, theme: 'grid', styles: { font: 'helvetica', fontSize: 7, textColor: [17, 19, 18], lineColor: [17, 19, 18], lineWidth: 0.25, cellPadding: 2 }, headStyles: { fillColor: [255, 219, 88], textColor: [17, 19, 18], fontStyle: 'bold' }, alternateRowStyles: { fillColor: [255, 254, 250] }, margin: { left: 12, right: 12 } })
      cursorY = (document as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 30
      cursorY += 10
    }

    addTable('Penjualan', ['Nomor invoice', 'Lokasi', 'Produk', 'Jumlah', 'Total', 'Waktu'], report.salesRows.map((row) => [row.invoice_no, row.location, row.product_name, row.quantity, formatCurrency(Number(row.grand_total)), new Date(row.created_at).toLocaleString('id-ID')]), yellow)
    addTable('Transfer', ['Nomor transfer', 'Asal', 'Tujuan', 'Status', 'Produk', 'Kirim', 'Terima'], report.transferRows.map((row) => [row.transfer_id, row.source, row.destination, row.status, row.product_name, row.shipped_quantity, row.received_quantity]), blue)
    addTable('Pembelian', ['Pemasok', 'Lokasi', 'Produk', 'Jumlah', 'Waktu'], report.purchaseRows.map((row) => [row.supplier, row.location, row.product_name, row.quantity, new Date(row.created_at).toLocaleString('id-ID')]), green)
    addTable('Stok per lokasi', ['Lokasi', 'Produk', 'Jumlah stok'], report.stockRows.map((row) => [row.location, row.product, row.quantity]), yellow)
    addTable('Pergerakan stok', ['Jenis', 'Lokasi', 'Jumlah', 'Waktu'], report.movementRows.map((row) => [row.movement_type, row.location, row.quantity, new Date(row.created_at).toLocaleString('id-ID')]), coral)
    document.save(`laporan-operasional-${exportFilter?.periodLabel ? exportFilter.periodLabel.replace(/[^0-9A-Za-z-]+/g, '-') : new Date().toISOString().slice(0, 10)}.pdf`)
    return

    const headerLabels: Record<string, string> = {
      invoice_no: 'Nomor invoice',
      location: 'Lokasi',
      product_name: 'Produk',
      quantity: 'Jumlah',
      grand_total: 'Total',
      created_at: 'Waktu',
      transfer_id: 'Nomor transfer',
      source: 'Lokasi asal',
      destination: 'Lokasi tujuan',
      status: 'Status',
      shipped_quantity: 'Jumlah kirim',
      received_quantity: 'Jumlah terima',
      supplier: 'Pemasok',
      movement_type: 'Jenis pergerakan',
    }
    const tableRows = (rows: Array<{ [key: string]: string | number }>, headers: string[]) => `
      <table>
        <thead>
          <tr>${headers.map((header) => `<th>${headerLabels[header] ?? header}</th>`).join('')}</tr>
        </thead>
        <tbody>
          ${rows.map((row) => `<tr>${headers.map((header) => `<td>${row[header] ?? '-'}</td>`).join('')}</tr>`).join('')}
        </tbody>
      </table>
    `

    const printWindow = window.open('', '_blank', 'width=1200,height=900') as Window
    if (!printWindow) return

    const locationChartRows = locationRevenue.length
      ? locationRevenue.slice(0, 6).map((item) => {
        const percent = Math.max(8, (item.total / Math.max(...locationRevenue.map((entry) => entry.total), 1)) * 100)
        return `
          <div class="chart-row">
            <div class="chart-meta"><span>${item.name}</span><strong>${formatCurrency(item.total)}</strong></div>
            <div class="chart-track"><i style="width:${percent}%"></i></div>
          </div>
        `
      }).join('')
      : '<div class="empty-note">Belum ada data untuk chart lokasi.</div>'

    const summaryHtml = `
      <div class="summary-shell">
        <div class="summary-box">
          <div><strong>Role</strong><span>${report.summary.role}</span></div>
          <div><strong>Lokasi</strong><span>${report.summary.locationScope}</span></div>
          <div><strong>Omzet</strong><span>${formatCurrency(report.summary.totalRevenue)}</span></div>
          <div><strong>Transaksi</strong><span>${report.summary.totalTransactions}</span></div>
          <div><strong>Transfer</strong><span>${report.summary.totalTransfers}</span></div>
          <div><strong>Pembelian</strong><span>${report.summary.totalPurchases}</span></div>
        </div>
        <div class="chart-card">
          <div class="card-title">
            <span>Omzet berdasarkan lokasi</span>
            <strong>${formatCurrency(Math.max(...locationRevenue.map((item) => item.total), 0))}</strong>
          </div>
          ${locationChartRows}
        </div>
      </div>
    `

    const stockSections = Object.entries(report.stockRows.reduce((groups, row) => {
      const key = row.location
      groups[key] ??= []
      groups[key].push(row)
      return groups
    }, {} as Record<string, typeof report.stockRows>)).map(([location, rows]) => `
      <div class="location-group">
        <h3>${location}</h3>
        <table>
          <thead>
            <tr><th>Produk</th><th>Qty</th></tr>
          </thead>
          <tbody>
            ${rows.map((row) => `<tr><td>${row.product}</td><td>${row.quantity}</td></tr>`).join('')}
          </tbody>
        </table>
      </div>
    `).join('') || '<div class="empty-note">Belum ada data stok.</div>'

    const html = `
      <!doctype html>
      <html>
      <head>
        <meta charset="utf-8" />
        <title>Laporan Operasional Faminis</title>
        <style>
          :root {
            --bg: #f7f1ee;
            --panel: #fffaf7;
            --border: #e7d8cf;
            --brand: #5d3423;
            --brand-soft: #f0e1d9;
            --text: #231a17;
            --muted: #665752;
            --accent: #8d5b45;
            --success: #2d6b4f;
          }
          * { box-sizing: border-box; }
          body {
            font-family: "Segoe UI", Arial, sans-serif;
            margin: 32px;
            background: #fff;
            color: var(--text);
          }
          .header {
            display: flex;
            justify-content: space-between;
            align-items: end;
            border-bottom: 2px solid var(--brand-soft);
            padding-bottom: 18px;
            margin-bottom: 18px;
          }
          .brand-mark {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 42px;
            height: 42px;
            border-radius: 12px;
            background: var(--brand);
            color: white;
            font-weight: 700;
            margin-right: 12px;
          }
          h1 {
            margin: 0;
            font-size: 30px;
            letter-spacing: 0.02em;
          }
          .subtitle {
            color: var(--muted);
            margin-top: 8px;
            font-size: 13px;
          }
          .date-badge {
            background: var(--brand-soft);
            color: var(--brand);
            border: 1px solid var(--border);
            border-radius: 999px;
            padding: 8px 12px;
            font-size: 12px;
            font-weight: 600;
          }
          .summary-shell {
            display: grid;
            grid-template-columns: 1.6fr 1fr;
            gap: 18px;
            margin: 24px 0 28px;
          }
          .summary-box {
            display: grid;
            grid-template-columns: repeat(3, minmax(120px, 1fr));
            gap: 12px;
          }
          .summary-box div {
            background: var(--panel);
            border: 1px solid var(--border);
            border-radius: 12px;
            padding: 12px 14px;
            box-shadow: 0 8px 18px rgba(93, 52, 35, 0.04);
          }
          .summary-box strong {
            display: block;
            font-size: 10px;
            text-transform: uppercase;
            letter-spacing: 0.08em;
            color: var(--muted);
            margin-bottom: 6px;
          }
          .summary-box span {
            font-size: 15px;
            font-weight: 700;
            color: var(--brand);
          }
          .chart-card {
            background: var(--panel);
            border: 1px solid var(--border);
            border-radius: 14px;
            padding: 14px 16px;
            box-shadow: 0 8px 18px rgba(93, 52, 35, 0.04);
          }
          .card-title {
            display: flex;
            justify-content: space-between;
            align-items: center;
            font-size: 12px;
            color: var(--muted);
            margin-bottom: 12px;
            text-transform: uppercase;
            letter-spacing: 0.08em;
          }
          .card-title strong {
            color: var(--brand);
            font-size: 15px;
            letter-spacing: 0;
            text-transform: none;
          }
          .chart-row {
            margin-top: 10px;
          }
          .chart-meta {
            display: flex;
            justify-content: space-between;
            gap: 12px;
            font-size: 11px;
            margin-bottom: 5px;
            color: var(--text);
          }
          .chart-track {
            width: 100%;
            height: 10px;
            border-radius: 999px;
            background: #f4e8e2;
            overflow: hidden;
          }
          .chart-track i {
            display: block;
            height: 100%;
            border-radius: inherit;
            background: #7d4a38;
          }
          section {
            margin-top: 22px;
            page-break-inside: avoid;
          }
          h2 {
            font-size: 18px;
            margin: 0 0 10px;
            color: var(--brand);
          }
          .location-group {
            margin-top: 12px;
            border: 1px solid var(--border);
            border-radius: 12px;
            overflow: hidden;
            background: white;
          }
          .location-group h3 {
            background: var(--brand-soft);
            color: var(--brand);
            margin: 0;
            padding: 10px 12px;
            font-size: 13px;
            text-transform: uppercase;
            letter-spacing: 0.08em;
          }
          table {
            width: 100%;
            border-collapse: collapse;
            margin-top: 10px;
            font-size: 12px;
            background: white;
            border: 1px solid var(--border);
            border-radius: 10px;
            overflow: hidden;
          }
          th, td {
            border-bottom: 1px solid var(--border);
            padding: 9px 10px;
            text-align: left;
            vertical-align: top;
          }
          th {
            background: var(--brand-soft);
            color: var(--brand);
            font-weight: 700;
          }
          tbody tr:nth-child(even) {
            background: #fcf5f2;
          }
          .empty-note {
            padding: 12px 0;
            color: var(--muted);
          }
          :root {
            --bg: #daf5f0;
            --panel: #fffefa;
            --border: #111312;
            --brand: #111312;
            --brand-soft: #fdfd96;
            --text: #111312;
            --muted: #3f514c;
            --accent: #69d2e7;
            --success: #7fbc8c;
          }
          body { background: var(--bg); color: var(--text); }
          .header { border-bottom: 2px solid var(--border); }
          .brand-mark { width: 44px; height: 44px; border: 2px solid var(--border); border-radius: 0; background: #ffdb58; color: var(--text); box-shadow: 4px 4px 0 var(--border); }
          h1, h2, h3 { color: var(--brand); font-weight: 900; }
          .subtitle, .empty-note { color: var(--muted); }
          .date-badge { border: 2px solid var(--border); border-radius: 0; background: #f8d6b3; color: var(--brand); box-shadow: 3px 3px 0 var(--border); }
          .summary-shell { gap: 20px; }
          .summary-box div, .chart-card, .location-group { border: 2px solid var(--border); border-radius: 0; background: var(--panel); box-shadow: 4px 4px 0 var(--border); }
          .summary-box span, .card-title strong { color: var(--brand); }
          .chart-track { height: 12px; border: 2px solid var(--border); border-radius: 0; background: #e3dff2; }
          .chart-track i { border-radius: 0; background: #69d2e7; }
          .location-group h3 { background: #fdfd96; color: var(--brand); border-bottom: 2px solid var(--border); }
          table { border: 2px solid var(--border); border-radius: 0; }
          th { background: #ffdb58; color: var(--brand); border-bottom: 2px solid var(--border); }
          th, td { border-color: #a9bdb7; }
          tbody tr:nth-child(even) { background: #f8d6b3; }
          @media print {
            body { margin: 16px; }
            section { margin-top: 18px; }
            .summary-shell { grid-template-columns: 1.5fr 1fr; }
          }
        </style>
      </head>
      <body>
        <div class="header">
          <div style="display:flex; align-items:center;">
            <div class="brand-mark">F</div>
            <div>
              <h1>Laporan Operasional</h1>
              <div class="subtitle">Faminis Barokah</div>
            </div>
          </div>
          <div class="date-badge">${new Date().toLocaleString('id-ID')}</div>
        </div>
        ${summaryHtml}
        <section>
          <h2>Penjualan</h2>
          ${tableRows(report.salesRows.map((row) => ({
            invoice_no: row.invoice_no,
            location: row.location,
            product_name: row.product_name,
            quantity: row.quantity,
            grand_total: formatCurrency(Number(row.grand_total)),
            created_at: new Date(row.created_at).toLocaleString('id-ID'),
          })), ['invoice_no', 'location', 'product_name', 'quantity', 'grand_total', 'created_at'])}
        </section>
        <section>
          <h2>Transfer</h2>
          ${tableRows(report.transferRows.map((row) => ({
            transfer_id: row.transfer_id,
            source: row.source,
            destination: row.destination,
            status: row.status,
            product_name: row.product_name,
            shipped_quantity: row.shipped_quantity,
            received_quantity: row.received_quantity,
            created_at: new Date(row.created_at).toLocaleString('id-ID'),
          })), ['transfer_id', 'source', 'destination', 'status', 'product_name', 'shipped_quantity', 'received_quantity', 'created_at'])}
        </section>
        <section>
          <h2>Pembelian</h2>
          ${tableRows(report.purchaseRows.map((row) => ({
            supplier: row.supplier,
            location: row.location,
            product_name: row.product_name,
            quantity: row.quantity,
            created_at: new Date(row.created_at).toLocaleString('id-ID'),
          })), ['supplier', 'location', 'product_name', 'quantity', 'created_at'])}
        </section>
        <section>
          <h2>Stok per lokasi</h2>
          ${stockSections}
        </section>
        <section>
          <h2>Pergerakan stok</h2>
          ${tableRows(report.movementRows.map((row) => ({
            movement_type: row.movement_type,
            location: row.location,
            quantity: row.quantity,
            created_at: new Date(row.created_at).toLocaleString('id-ID'),
          })), ['movement_type', 'location', 'quantity', 'created_at'])}
        </section>
      </body>
      </html>
    `
    printWindow.document.write(html)
    printWindow.document.close()
    printWindow.focus()
    printWindow.print()
    printWindow.close()
  }

  const pageTitle = active === 'Ringkasan' ? `Selamat pagi, ${profile.full_name.split(' ')[0]}.` : active
  const changeSummaryPeriod = (period: SummaryPeriod) => {
    if (period === summaryPeriod) return
    setSummaryState('loading')
    setDashboardState('loading')
    setSummaryTransactions([])
    setSummaryMovements([])
    setSummaryPeriod(period)
  }
  const summaryPeriodControl = isMasterUser && active === 'Ringkasan' ? <label className="select-wrap summary-period-select"><span>Periode</span><select value={summaryPeriod} aria-label="Periode ringkasan" onChange={(event) => changeSummaryPeriod(event.target.value as SummaryPeriod)}><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option></select></label> : null

  return (
    <div className="app-shell" aria-busy={summaryPeriodControl ? summaryState === 'loading' : undefined}>
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">F</span><span>faminis<span className="brand-dot">.</span></span></div>
        <div className="workspace-switcher"><span className="workspace-icon"><Store size={16} /></span><span><small>Ruang kerja</small><strong>Faminis Barokah</strong></span></div>
        <nav className="main-nav" aria-label="Main navigation">
          <p className="nav-label">Menu utama</p>
          {visibleNavItems.map(({ label, icon: Icon, badge }: { label: string; icon: typeof LayoutDashboard; badge?: string }) => <button key={label} className={`nav-item ${active === label ? 'active' : ''}`} onClick={() => setActive(label)}><Icon size={18} /><span>{label}</span>{badge && <em>{badge}</em>}</button>)}
          {!isMasterUser && <><p className="nav-label nav-label-spaced">Operasional</p><div className="sync-card"><div className="sync-line"><span className="live-dot"></span><strong>Mode PWA</strong></div><span>{profile.role === 'OWNER' ? 'Laporan operasional' : 'Kasir, transfer, dan laporan'}</span></div></>}
          {isMasterUser && <><p className="nav-label nav-label-spaced">Pengaturan</p><button className={`nav-item ${active === 'Pelanggan' ? 'active' : ''}`} onClick={() => setActive('Pelanggan')}><Users size={18} /><span>Pelanggan</span></button><button className={`nav-item ${active === 'Akses tim' ? 'active' : ''}`} onClick={() => setActive('Akses tim')}><UserRound size={18} /><span>Akses tim</span></button></>}
        </nav>
        <div className="sidebar-bottom">{isMasterUser && <button className={`nav-item ${active === 'Pengaturan' ? 'active' : ''}`} onClick={() => setActive('Pengaturan')}><Settings size={18} /><span>Pengaturan</span></button>}<div className="sync-card"><div className="sync-line"><span className="live-dot"></span><strong>Sesi aman</strong></div><span>Terhubung ke Supabase</span></div><button className="profile-row" onClick={onLogout}><div className="avatar avatar-brown">{profile.full_name.slice(0, 2).toUpperCase()}</div><span><strong>{profile.full_name}</strong><small>{profile.role}</small></span></button></div>
      </aside>
      <main className="main-content">
        {transferAlert && <div className="transfer-alert" role="status"><div><strong>{transferAlert.title}</strong><p>{transferAlert.message}</p></div><button type="button" onClick={() => { setActive('Transfer'); setTransferAlert(null) }}>Buka transfer</button><button className="transfer-alert-close" type="button" aria-label="Tutup notifikasi transfer" onClick={() => setTransferAlert(null)}>×</button></div>}
        <header className="topbar"><div className="breadcrumb"><span>Ruang kerja</span><b>/</b><strong>{active}</strong></div><div className="top-actions"><div className="connection"><Wifi size={15} /><span>Online</span></div><button className="icon-button notification" aria-label="Notifikasi"><Bell size={19} /><i></i></button></div></header>
        <div className="page-content">
          {active === 'Kasir' ? <PosView profile={profile} locations={dashboard.locations} /> : active === 'Produk' ? <ProductsView profile={profile} /> : active === 'Kategori' ? <MasterCategoriesView /> : active === 'Stok' ? <StockView profile={profile} locations={dashboard.locations} /> : active === 'Stok Awal' ? <MasterOpeningStocksView /> : active === 'Adjustment' ? <MasterAdjustmentsView profile={profile} /> : active === 'Transfer' ? <TransfersView profile={profile} locations={dashboard.locations} /> : active === 'Laporan Transfer' && isMasterUser ? <TransferReportView profile={profile} /> : active === 'Laporan' ? <ReportsView data={dashboard} profile={profile} onDownloadCsv={(filter, snapshot) => downloadCsvReport('all', filter, snapshot)} onDownloadPdf={(filter, snapshot) => downloadPdfReport('all', filter, snapshot)} /> : active === 'Pembelian' ? <PurchasesView profile={profile} locations={dashboard.locations} /> : active === 'Lokasi' ? <MasterLocationsView onLocationRenamed={(locationId, name) => setDashboard((current) => ({ ...current, locations: current.locations.map((item) => item.id === locationId ? { ...item, name } : item) }))} /> : active === 'Audit Log' ? <MasterAuditLogsView /> : active === 'Pelanggan' ? <CustomersView profile={profile} /> : active === 'Akses tim' ? <TeamAccessView profile={profile} locations={dashboard.locations} /> : active === 'Pengaturan' ? <SettingsView profile={profile} /> : <>
          <section className="page-heading"><div><p className="eyebrow">{new Date().toLocaleDateString('id-ID', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</p><h1>{pageTitle}</h1><p className="subtitle">Berikut kondisi usaha Anda hari ini.</p></div><div className="heading-actions"><button className="button button-secondary" onClick={() => downloadCsvReport('all')}><ArrowDownToLine size={16} /> Unduh CSV</button><button className="button button-secondary" onClick={() => downloadPdfReport('all')}><ArrowDownToLine size={16} /> Cetak PDF</button><button className="button button-primary" onClick={() => setActive('Kasir')}><Plus size={17} /> Buat transaksi</button></div></section>
          <section className="filter-bar"><div className="filter-search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari produk atau transaksi..." /></div><div className="filter-divider"></div><label className="select-wrap"><span>Lokasi</span><select value={location} onChange={(event) => setLocation(event.target.value)}>{overviewLocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{summaryPeriodControl}<span className="date-chip">{summaryRangeLabel}</span></section>
          {dashboardState === 'error' && <div className="data-error">Data dashboard tidak dapat dimuat dari Supabase. Periksa policy RLS dan coba refresh.</div>}
          <section className="metrics-grid"><MetricCard label="Total omzet" value={dashboardState === 'loading' ? 'Memuat...' : formatCurrency(revenue)} change="Data terbaru" tone="brown" icon={CircleDollarSign} /><MetricCard label="Jumlah transaksi" value={dashboardState === 'loading' ? 'Memuat...' : String(visibleTransactions.length)} change="Data terbaru" tone="green" icon={ShoppingCart} /><MetricCard label="Barang terjual" value={dashboardState === 'loading' ? 'Memuat...' : formatNumber(itemsSold)} change="Data terbaru" tone="orange" icon={Package} /><MetricCard label="Stok menipis" value={dashboardState === 'loading' ? 'Memuat...' : String(lowStock)} change={lowStock ? 'Perlu diperiksa' : 'Stok aman'} tone={lowStock ? 'red' : 'green'} icon={Boxes} /></section>
          <section className="dashboard-grid"><div className="panel chart-panel"><div className="panel-heading"><div><h2>Revenue overview</h2><p>Monthly performance across all locations</p></div><div className="legend"><span><i className="legend-dot revenue"></i>Revenue</span><span><i className="legend-dot orders"></i>Orders</span></div></div><div className="chart dynamic-chart"><div className="chart-y"><span>{formatCurrency(maxChartRevenue)}</span><span>{formatCurrency(maxChartRevenue * .66)}</span><span>{formatCurrency(maxChartRevenue * .33)}</span><span>0</span></div><div className="chart-area"><div className="grid-lines"><i></i><i></i><i></i><i></i></div><svg viewBox="0 0 700 190" preserveAspectRatio="none" aria-label="Revenue chart"><defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#9c603c" stopOpacity=".22" /><stop offset="100%" stopColor="#9c603c" stopOpacity="0" /></linearGradient></defs><path d={chartFill} fill="url(#fill)" /><path d={chartPoints} fill="none" stroke="#9c603c" strokeWidth="3" strokeLinecap="round" /></svg><div className="chart-x">{lastSevenDays.map((item) => <span key={item.label}>{item.label}</span>)}</div></div></div><div className="chart" style={{ display: 'none' }}><div className="chart-y"><span>15m</span><span>10m</span><span>5m</span><span>0</span></div><div className="chart-area"><div className="grid-lines"><i></i><i></i><i></i><i></i></div><svg viewBox="0 0 700 190" preserveAspectRatio="none" aria-label="Revenue chart"><defs><linearGradient id="fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#9c603c" stopOpacity=".22" /><stop offset="100%" stopColor="#9c603c" stopOpacity="0" /></linearGradient></defs><path d="M0,151 C35,144 40,120 72,130 S110,102 145,114 S178,75 215,100 S248,113 286,83 S322,93 356,66 S397,78 431,52 S468,69 504,42 S540,54 574,34 S618,47 650,20 S678,29 700,12 V190 H0Z" fill="url(#fill)" /><path d="M0,151 C35,144 40,120 72,130 S110,102 145,114 S178,75 215,100 S248,113 286,83 S322,93 356,66 S397,78 431,52 S468,69 504,42 S540,54 574,34 S618,47 650,20 S678,29 700,12" fill="none" stroke="#9c603c" strokeWidth="3" strokeLinecap="round" /></svg><div className="chart-x"><span>01 Sep</span><span>05 Sep</span><span>10 Sep</span><span>15 Sep</span><span>20 Sep</span><span>22 Sep</span></div></div></div></div><div className="panel performance-panel"><div className="panel-heading"><div><h2>Location performance</h2><p>Revenue by location</p></div></div><div className="location-list dynamic-location-list">{locationRevenue.map((item, index) => <LocationBar key={item.id} name={item.name} value={formatCurrency(item.total)} percent={`${Math.max(18, (item.total / maxLocationRevenue) * 100)}%`} color={index % 2 === 0 ? 'brown' : index % 3 === 0 ? 'orange' : 'green'} />)}</div><div className="location-list" style={{ display: 'none' }}><LocationBar name="Ruko 3" value="Rp 12.8m" percent="82%" color="brown" /><LocationBar name="Live" value="Rp 10.4m" percent="68%" color="orange" /><LocationBar name="Ruko 1" value="Rp 8.9m" percent="58%" color="blue" /><LocationBar name="Ruko 2" value="Rp 7.6m" percent="50%" color="green" /><LocationBar name="Ruko 4" value="Rp 5.2m" percent="34%" color="purple" /></div><button className="text-button" type="button" onClick={() => setActive('Laporan')}>View full report <ChevronRight className="reference-chevron" size={18} /></button></div></section>
          <section className="lower-grid"><div className="panel table-panel recent-sales-panel"><div className="panel-heading"><div><h2>Recent sales</h2><p>Latest transactions from Supabase</p></div><button className="text-button" onClick={() => setActive('Laporan')}>View all <ChevronRight className="reference-chevron" size={18} /></button></div><div className="table-wrap"><table><thead><tr><th>Invoice</th><th>Location</th><th>Amount</th><th>Date</th><th>Status</th></tr></thead><tbody>{visibleTransactions.filter((sale) => sale.invoice_no.toLowerCase().includes(query.toLowerCase())).slice(0, 6).map((sale) => <tr key={sale.id}><td><strong>{sale.invoice_no}</strong></td><td>{dashboard.locations.find((item) => item.id === sale.location_id)?.name ?? 'Location'}</td><td><strong>{formatCurrency(Number(sale.grand_total))}</strong></td><td>{new Date(sale.created_at).toLocaleDateString('id-ID')}</td><td><span className="status"><i></i>Paid</span></td></tr>)}</tbody></table>{dashboardState === 'ready' && visibleTransactions.length === 0 && <div className="empty-state">Belum ada transaksi pada scope Anda.</div>}</div></div><div className="panel activity-panel"><div className="panel-heading"><div><h2>Activity</h2><p>Latest stock movements</p></div><button className="more-button" onClick={() => setActive('Stok')}>•••</button></div><div className="activity-list">{visibleMovements.slice(0, 3).map((movement) => <div className="activity-item" key={movement.id}><div className="activity-icon green"><ArrowDownToLine size={16} /></div><div><strong>{movement.movement_type.replace('_', ' ')}</strong><p>{movement.quantity > 0 ? '+' : ''}{movement.quantity} units</p><small>{new Date(movement.created_at).toLocaleString('id-ID')}</small></div></div>)}</div>{dashboardState === 'ready' && visibleMovements.length === 0 && <div className="empty-state">Belum ada activity.</div>}<button className="text-button" onClick={() => setActive('Audit Log')}>View activity log <ChevronRight className="reference-chevron" size={18} /></button></div></section>
          </>}
        </div>
      </main>
      <nav className={`mobile-nav mobile-nav-count-${mobilePrimaryItems.length + (mobileMoreItems.length > 0 ? 1 : 0)}`} aria-label="Navigasi utama mobile">
        {mobilePrimaryItems.map(({ label, icon: Icon, badge }: { label: string; icon: typeof LayoutDashboard; badge?: string }) => <button key={label} className={`mobile-nav-item ${active === label ? 'active' : ''}`} onClick={() => { setActive(label); setMobileMoreOpen(false) }} aria-current={active === label ? 'page' : undefined}><span className="mobile-nav-icon"><Icon size={18} />{badge && <em>{badge}</em>}</span><span>{label}</span></button>)}
        {mobileMoreItems.length > 0 && <button className={`mobile-nav-item ${mobileMoreOpen || !mobilePrimaryItems.some((item) => item.label === active) ? 'active' : ''}`} onClick={() => setMobileMoreOpen((current) => !current)} aria-expanded={mobileMoreOpen}><span className="mobile-nav-icon"><Grid2X2 size={18} /></span><span>Lainnya</span></button>}
      </nav>
      {mobileMoreOpen && <div className="mobile-more-backdrop" onClick={() => setMobileMoreOpen(false)}><section className="mobile-more-sheet" role="dialog" aria-modal="true" aria-label="Menu lainnya" onClick={(event) => event.stopPropagation()}><div className="mobile-sheet-handle"></div><div className="mobile-sheet-heading"><div><p className="eyebrow">NAVIGASI</p><h2>Menu lainnya</h2></div><button className="icon-button" onClick={() => setMobileMoreOpen(false)} aria-label="Tutup menu">×</button></div><div className="mobile-more-grid">{mobileMoreItems.map(({ label, icon: Icon, badge }: { label: string; icon: typeof LayoutDashboard; badge?: string }) => <button key={label} className={`mobile-more-item ${active === label ? 'active' : ''}`} onClick={() => { setActive(label); setMobileMoreOpen(false) }}><span className="mobile-nav-icon"><Icon size={19} />{badge && <em>{badge}</em>}</span><span>{label}</span></button>)}</div></section></div>}
    </div>
  )
}

function PosView({ profile, locations }: { profile: Profile; locations: Array<{ id: string; name: string }> }) {
  const [locationId, setLocationId] = useState(profile.location_id ?? locations[0]?.id ?? '')
  const [products, setProducts] = useState<PosProduct[]>([])
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const savedCart = window.sessionStorage.getItem(`faminis:cart:${profile.id}`)
      const parsedCart = savedCart ? JSON.parse(savedCart) : []
      return Array.isArray(parsedCart)
        ? parsedCart.filter((item): item is CartItem => Boolean(item) && typeof item.id === 'string' && typeof item.name === 'string' && Number.isFinite(item.quantity) && item.quantity > 0 && Number.isFinite(item.unitPrice) && item.unitPrice >= 0)
        : []
    } catch {
      return []
    }
  })
  const [search, setSearch] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<'CASH' | 'QRIS' | 'TRANSFER' | 'DEBIT' | 'CREDIT'>('CASH')
  const [saleType, setSaleType] = useState<'ECER' | 'GROSIR' | 'TIKTOK' | 'SHOPEE'>('ECER')
  const [loading, setLoading] = useState(true)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const client = supabase

  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [selectedCategoryId, setSelectedCategoryId] = useState('all')

  useEffect(() => {
    try {
      const storageKey = `faminis:cart:${profile.id}`
      if (cart.length) window.sessionStorage.setItem(storageKey, JSON.stringify(cart))
      else window.sessionStorage.removeItem(storageKey)
    } catch {
      return
    }
  }, [cart, profile.id])

  useEffect(() => {
    const panel = document.querySelector<HTMLElement>('.pos-page .cart-panel')
    const heading = panel?.querySelector<HTMLElement>('.panel-heading')
    if (!heading) return
    const picker = document.createElement('div')
    picker.className = 'sale-type-picker'
    picker.setAttribute('aria-label', 'Jenis penjualan')
    const label = document.createElement('span')
    label.textContent = 'Jenis penjualan'
    picker.append(label)
    const options = document.createElement('div')
    options.className = 'sale-type-options'
    const allowedTypes: Array<'ECER' | 'GROSIR' | 'TIKTOK' | 'SHOPEE'> =
      profile.role === 'MASTER' || profile.role === 'WAREHOUSE'
        ? ['ECER', 'GROSIR', 'TIKTOK', 'SHOPEE']
        : ['ECER', 'GROSIR']
    for (const type of allowedTypes) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = `sale-type-option ${saleType === type ? 'active' : ''}`
      const labels: Record<typeof type, string> = {
        ECER: 'Ecer',
        GROSIR: 'Grosir',
        TIKTOK: 'TikTok',
        SHOPEE: 'Shopee',
      }
      button.textContent = labels[type]
      button.setAttribute('aria-pressed', String(saleType === type))
      button.addEventListener('click', () => setSaleType(type))
      options.append(button)
    }
    picker.append(options)
    heading.after(picker)
    return () => picker.remove()
  }, [profile.role, saleType])

  useEffect(() => {
    if (!locationId && locations[0]?.id) setLocationId(locations[0].id)
  }, [locationId, locations])

  useEffect(() => {
    if (!client) return
    let mounted = true
    void client.from('categories').select('id, name, active').eq('active', true).order('name').then(({ data, error }) => {
      if (!mounted) return
      if (!error) {
        const approvedCategories = getApprovedCategoryList((data ?? []) as CategoryRecord[])
        setCategories(approvedCategories)
      }
    })
    return () => { mounted = false }
  }, [client])

  useEffect(() => {
    if (!client || !locationId) return
    const activeClient = client
    let mounted = true
    async function loadProducts() {
      setLoading(true)
      const [productResult, stockResult] = await Promise.all([
        fetchAllPages((from, to) => activeClient.from('products').select('id, sku, name, unit, category_id').eq('active', true).order('name').order('id').range(from, to)),
        fetchAllPages((from, to) => activeClient.from('stocks').select('product_id, quantity').eq('location_id', locationId).order('product_id').range(from, to)),
      ])
      if (!mounted) return
      if (productResult.error) { setError('Produk tidak dapat dimuat dari Supabase.'); setLoading(false); return }
      if (stockResult.error) setError('Stok tidak dapat dimuat dari Supabase.')
      const stockMap = new Map((stockResult.data ?? []).map((stock) => [stock.product_id, stock.quantity]))
      const categoryNameMap = new Map((categories ?? []).map((category) => [category.id, category.name]))
      const approvedProducts = filterApprovedProducts(productResult.data ?? [])
      setProducts(approvedProducts.map((product) => {
        const resolvedCategoryId = getProductCategoryId(product, categories ?? [])
        const resolvedCategoryName = resolvedCategoryId ? categoryNameMap.get(resolvedCategoryId) ?? null : null
        return { ...product, category_id: resolvedCategoryId, stock: stockMap.get(product.id) ?? 0, category_name: resolvedCategoryName }
      }))
      setLoading(false)
    }
    void loadProducts()
    window.addEventListener('faminis:data-changed', loadProducts)
    return () => { mounted = false; window.removeEventListener('faminis:data-changed', loadProducts) }
  }, [categories, client, locationId])

  const total = cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
  const cartItemCount = cart.reduce((sum, item) => sum + item.quantity, 0)
  useEffect(() => {
    const page = document.querySelector<HTMLElement>('.pos-page')
    if (!page) return
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'floating-cart-button'
    button.setAttribute('aria-label', `Buka cart, ${cartItemCount} barang`)
    button.innerHTML = `<span>Cart</span><em>${cartItemCount}</em>`
    const panel = page.querySelector<HTMLElement>('.cart-panel')
    const heading = panel?.querySelector<HTMLElement>('.panel-heading')
    const closeButton = document.createElement('button')
    closeButton.type = 'button'
    closeButton.className = 'cart-close-button'
    closeButton.setAttribute('aria-label', 'Tutup cart')
    closeButton.textContent = '×'
    heading?.append(closeButton)
    const closeCart = () => {
      panel?.classList.remove('cart-panel-popup')
      page.querySelector('.floating-cart-backdrop')?.remove()
      document.body.style.overflow = ''
    }
    closeButton?.addEventListener('click', closeCart)
    button.addEventListener('click', () => {
      if (!panel) return
      const existingBackdrop = page.querySelector('.floating-cart-backdrop')
      if (existingBackdrop) {
        closeCart()
        return
      }
      const backdrop = document.createElement('button')
      backdrop.type = 'button'
      backdrop.className = 'floating-cart-backdrop'
      backdrop.setAttribute('aria-label', 'Tutup cart')
      backdrop.addEventListener('click', closeCart)
      panel.classList.add('cart-panel-popup')
      page.append(backdrop)
      document.body.style.overflow = 'hidden'
    })
    page.append(button)
    return () => {
      button.remove()
      closeButton?.removeEventListener('click', closeCart)
      closeButton?.remove()
    }
  }, [cartItemCount])
  useEffect(() => () => { document.body.style.overflow = '' }, [])
  const filteredProducts = products.filter((product) => {
    const productCategoryId = getProductCategoryId(product, categories)
    const matchesCategory = selectedCategoryId === 'all' || productCategoryId === selectedCategoryId
    const matchesText = `${product.name} ${product.sku}`.toLowerCase().includes(search.toLowerCase())
    return product.stock > 0 && matchesCategory && matchesText
  })
  const canChooseLocation = profile.role === 'MASTER' || profile.role === 'OWNER'
  const availableLocations = canChooseLocation ? locations : locations.filter((location) => location.id === profile.location_id)

  function addProduct(product: PosProduct) {
    if (!product.id || !Number.isFinite(product.stock) || product.stock <= 0) {
      setError('Produk ini tidak memiliki stok yang valid pada lokasi yang dipilih.')
      return
    }
    setError('')
    setCart((current) => {
      const existing = current.find((item) => item.id === product.id)
      if (existing) {
        return current.map((item) => item.id === product.id
          ? { ...item, quantity: Math.min(item.quantity + 1, product.stock) }
          : item)
      }
      return [...current, {
        id: product.id,
        sku: product.sku ?? '',
        name: product.name ?? 'Produk tanpa nama',
        unit: product.unit ?? 'pcs',
        stock: product.stock,
        quantity: 1,
        unitPrice: 0,
      }]
    })
  }

  async function checkout() {
    if (!client || !locationId || !cart.length) return
    if (cart.some((item) => item.unitPrice <= 0)) { setError('Masukkan harga manual untuk setiap produk.'); return }
    setCheckoutLoading(true); setError(''); setMessage('')
    const { error: rpcError } = await client.rpc('record_sale', { p_location_id: locationId, p_items: cart.map((item) => ({ product_id: item.id, quantity: item.quantity, unit_price: item.unitPrice })), p_discount: 0, p_method: paymentMethod, p_paid_amount: total, p_idempotency_key: crypto.randomUUID(), p_sale_type: saleType })
    setCheckoutLoading(false)
    if (rpcError) { setError(rpcError.message.includes('INSUFFICIENT_STOCK') ? 'Stok tidak mencukupi.' : 'Transaksi gagal disimpan. Periksa koneksi dan coba lagi.'); return }
    setCart([]); setMessage('Transaksi berhasil disimpan ke Supabase.')
    window.dispatchEvent(new Event('faminis:data-changed'))
  }

  return <section className="pos-page"><div className="pos-toolbar"><div><p className="eyebrow">POINT OF SALE</p><h1>New sale</h1><p className="subtitle">Harga jual dimasukkan manual saat checkout.</p></div><label className="pos-location">Location<select value={locationId} onChange={(event) => setLocationId(event.target.value)} disabled={!canChooseLocation}>{availableLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label></div><div className="pos-layout"><div className="panel product-picker"><div className="filter-search pos-search"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari SKU atau produk..." /></div><div className="category-pills" aria-label="Filter kategori produk">{[{ id: 'all', name: 'Semua' }, ...categories].map((category) => <button key={category.id} type="button" className={`category-pill ${selectedCategoryId === category.id ? 'active' : ''}`} onClick={() => setSelectedCategoryId(category.id)}>{category.name}</button>)}</div>{loading ? <div className="empty-state">Loading products...</div> : <div className="product-grid">{filteredProducts.map((product) => <button type="button" className="product-tile" key={product.id} onClick={() => addProduct(product)} disabled={!product.stock}><span className="product-tile-icon"><Package size={18} /></span><strong>{product.name}</strong><small>{product.sku} · {product.category_name ?? 'Tanpa kategori'} · {product.stock} {product.unit} tersedia</small></button>)}{!filteredProducts.length && <div className="empty-state">No products found.</div>}</div>}</div><div className="panel cart-panel"><div className="panel-heading"><div><h2>Cart</h2><p>{cart.length} product line{cart.length === 1 ? '' : 's'}</p></div></div><div className="cart-lines">{cart.map((item) => <div className="cart-line" key={item.id}><div><strong>{item.name}</strong><small><label className="cart-field">Qty<input aria-label={`Quantity for ${item.name}`} type="number" min="1" max={item.stock} value={item.quantity} onChange={(event) => { const nextQuantity = Math.max(1, Math.min(item.stock, Number(event.target.value) || 1)); setCart((current) => current.map((line) => line.id === item.id ? { ...line, quantity: nextQuantity } : line)) }} /></label><span>x</span><input aria-label={`Price for ${item.name}`} type="number" min="0" value={item.unitPrice || ''} onChange={(event) => setCart((current) => current.map((line) => line.id === item.id ? { ...line, unitPrice: Number(event.target.value) } : line))} placeholder="Selling price" /></small></div><button type="button" className="remove-line" onClick={() => setCart((current) => current.filter((line) => line.id !== item.id))}>×</button></div>)}{!cart.length && <div className="empty-state">Cart is empty. Select a product to begin.</div>}</div><div className="checkout-box"><div className="total-row"><span>Total</span><strong>{formatCurrency(total)}</strong></div><label>Payment method<select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as typeof paymentMethod)}>{['CASH', 'QRIS', 'TRANSFER', 'DEBIT', 'CREDIT'].map((method) => <option key={method}>{method}</option>)}</select></label>{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}<button type="button" className="button button-primary login-submit" onClick={() => void checkout()} disabled={checkoutLoading || !cart.length}>{checkoutLoading ? 'Saving...' : 'Pay and save sale'}</button></div></div></div></section>
}

function ProductsView({ profile }: { profile: Profile }) {
  const [products, setProducts] = useState<ProductRecord[]>([])
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [query, setQuery] = useState('')
  const [selectedCategoryId, setSelectedCategoryId] = useState('')
  const [sku, setSku] = useState('')
  const [name, setName] = useState('')
  const [variant, setVariant] = useState('')
  const [unit, setUnit] = useState('pcs')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editingProductId, setEditingProductId] = useState<string | null>(null)
  const [editedProductName, setEditedProductName] = useState('')
  const [savingName, setSavingName] = useState(false)
  const [nameEditError, setNameEditError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const client = supabase
  const canManage = profile.role === 'MASTER'

  const loadCategories = useCallback(async () => {
    if (!client) return
    const { data, error: categoryError } = await client.from('categories').select('id, name, active').eq('active', true).order('name')
    if (!categoryError) {
      const nextCategories = getApprovedCategoryList((data ?? []) as CategoryRecord[])
      setCategories(nextCategories)
      setSelectedCategoryId((current) => {
        if (current && nextCategories.some((category) => category.id === current)) return current
        return nextCategories[0]?.id ?? ''
      })
    }
  }, [client])

  const loadProducts = useCallback(async () => {
    if (!client) return
    setLoading(true)
    const { data, error: loadError } = await client.from('products').select('id, sku, name, unit, variant, active, category_id').order('name')
    if (loadError) setError('Produk tidak dapat dimuat dari Supabase.')
    else setProducts(filterApprovedProducts((data ?? []) as ProductRecord[]))
    setLoading(false)
  }, [client])

  useEffect(() => { void loadCategories(); void loadProducts() }, [loadCategories, loadProducts])

  async function saveProduct(event: FormEvent) {
    event.preventDefault()
    if (!client || !canManage) return
    if (!selectedCategoryId) { setError('Pilih kategori produk terlebih dahulu.'); return }
    const selectedCategory = categories.find((category) => category.id === selectedCategoryId)
    if (!sku.trim() || !name.trim() || !unit.trim()) { setError('SKU, nama, dan unit wajib diisi.'); return }
    const normalizedSku = sku.trim().toUpperCase()
    if (!isValidCategorySku(normalizedSku, selectedCategory?.name ?? null)) { setError(`SKU harus diawali dengan ${getCategoryPrefix(selectedCategory?.name ?? null)}- dan memakai format baru yang benar.`); return }
    setSaving(true); setError(''); setMessage('')
    const { error: saveError } = await client.from('products').insert({ sku: normalizedSku, name: name.trim(), category_id: selectedCategoryId, variant: variant.trim() || null, unit: unit.trim() })
    setSaving(false)
    if (saveError) { setError(saveError.message.includes('duplicate') ? 'SKU sudah digunakan.' : 'Produk gagal disimpan.'); return }
    setSku(''); setName(''); setVariant(''); setUnit('pcs'); setMessage('Produk berhasil dibuat.'); void loadProducts()
  }

  async function toggleProduct(product: ProductRecord) {
    if (!client || !canManage) return
    const { error: updateError } = await client.from('products').update({ active: !product.active }).eq('id', product.id)
    if (updateError) setError('Status produk gagal diubah.')
    else void loadProducts()
  }

  async function saveProductName(product: ProductRecord) {
    if (!client || !canManage || savingName) return
    const nextName = editedProductName.trim()
    if (!nextName) { setNameEditError('Nama produk wajib diisi.'); return }
    setSavingName(true)
    setNameEditError('')
    const { data: updatedProduct, error: updateError } = await client.from('products').update({ name: nextName }).eq('id', product.id).select('id, name').maybeSingle()
    setSavingName(false)
    if (updateError || !updatedProduct) { setNameEditError('Nama produk gagal diubah. Coba lagi.'); return }
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, name: updatedProduct.name } : item))
    setEditingProductId(null)
    window.dispatchEvent(new CustomEvent('faminis:data-changed', { detail: { productId: updatedProduct.id, productName: updatedProduct.name } }))
  }

  const filtered = products.filter((product) => {
    const productCategoryId = getProductCategoryId(product, categories)
    const matchesCategory = !selectedCategoryId || productCategoryId === selectedCategoryId
    const matchesQuery = `${product.sku} ${product.name} ${product.variant ?? ''}`.toLowerCase().includes(query.toLowerCase())
    return matchesCategory && matchesQuery
  })
  if (!canManage) return <AccessRestricted title="Produk" message="Hanya MASTER yang dapat mengelola katalog produk." />
  return <section className="module-page">
    <div className="module-heading"><div><p className="eyebrow">PRODUCT CATALOG</p><h1>Produk</h1><p className="subtitle">Kelola katalog tanpa menyimpan harga jual permanen.</p></div></div>
    <div className="operation-grid">
      <form className="panel operation-form" onSubmit={saveProduct}>
        <div className="panel-heading"><div><h2>Tambah produk</h2><p>Harga dimasukkan saat transaksi kasir.</p></div></div>
        <label>Kategori<select value={selectedCategoryId} onChange={(event) => setSelectedCategoryId(event.target.value)}><option value="">Pilih kategori</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <label>SKU<input value={sku} onChange={(event) => setSku(event.target.value.toUpperCase())} placeholder="MKN-PRM" /></label>
        <label>Nama produk<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Mukena Premium" /></label>
        <label>Varian<input value={variant} onChange={(event) => setVariant(event.target.value)} placeholder="Premium / Polos / Batik" /></label>
        <label>Unit<input value={unit} onChange={(event) => setUnit(event.target.value)} placeholder="pcs" /></label>
        {error && <p className="form-error">{error}</p>}
        {message && <p className="form-success">{message}</p>}
        <button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan produk'}</button>
      </form>
      <div className="panel table-panel">
        <div className="panel-heading"><div><h2>Daftar produk</h2><p>{products.length} produk terdaftar</p></div><input className="table-search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari SKU atau nama" /></div>
        <div className="category-pills compact" aria-label="Filter daftar produk">{categories.map((category) => <button key={category.id} type="button" className={`category-pill ${selectedCategoryId === category.id ? 'active' : ''}`} onClick={() => setSelectedCategoryId((current) => current === category.id ? '' : category.id)}>{category.name}</button>)}</div>
        {loading ? <div className="empty-state">Memuat produk...</div> : <div className="table-wrap"><table><thead><tr><th>SKU</th><th>Nama</th><th>Kategori</th><th>Varian</th><th>Unit</th><th>Status</th><th></th></tr></thead><tbody>{filtered.map((product) => {
          const isEditingName = editingProductId === product.id
          return <tr key={product.id}>
            <td><strong>{product.sku}</strong></td>
            <td>{isEditingName ? <form onSubmit={(event) => { event.preventDefault(); void saveProductName(product) }}><input aria-label={`Nama produk ${product.sku}`} autoFocus value={editedProductName} onChange={(event) => setEditedProductName(event.target.value)} disabled={savingName} />{nameEditError && <p className="form-error">{nameEditError}</p>}</form> : product.name}</td>
            <td>{categories.find((category) => category.id === product.category_id)?.name ?? 'Tanpa kategori'}</td>
            <td>{product.variant ?? '-'}</td>
            <td>{product.unit}</td>
            <td><span className={`status ${product.active ? '' : 'status-off'}`}><i></i>{product.active ? 'Aktif' : 'Nonaktif'}</span></td>
            <td>{isEditingName ? <><button className="text-button" type="button" onClick={() => void saveProductName(product)} disabled={savingName}>{savingName ? 'Menyimpan...' : 'Simpan'}</button><button className="text-button" type="button" onClick={() => { setEditingProductId(null); setNameEditError('') }} disabled={savingName}>Batal</button></> : <><button className="text-button" type="button" onClick={() => { setEditedProductName(product.name); setNameEditError(''); setEditingProductId(product.id) }} disabled={editingProductId !== null}>Edit nama</button><button className="text-button" type="button" onClick={() => void toggleProduct(product)}>{product.active ? 'Nonaktifkan' : 'Aktifkan'}</button></>}</td>
          </tr>
        })}</tbody></table>{!filtered.length && <div className="empty-state">Produk tidak ditemukan.</div>}</div>}
      </div>
    </div>
  </section>
}

function StockView({ profile, locations }: { profile: Profile; locations: LocationOption[] }) {
  const [locationId, setLocationId] = useState(profile.location_id ?? locations[0]?.id ?? '')
  const [products, setProducts] = useState<ProductRecord[]>([])
  const [stocks, setStocks] = useState<StockRecord[]>([])
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [query, setQuery] = useState('')
  const [selectedCategoryId, setSelectedCategoryId] = useState('all')
  const [selected, setSelected] = useState<StockRow | null>(null)
  const [physical, setPhysical] = useState('')
  const [reason, setReason] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [resetting, setResetting] = useState(false)
  const [resetConfirmationOpen, setResetConfirmationOpen] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const client = supabase
  const canAdjust = profile.role === 'MASTER' || profile.role === 'WAREHOUSE'
  const allowedLocations = profile.role === 'MASTER' || profile.role === 'OWNER' ? locations : locations.filter((location) => location.id === profile.location_id)
  const showAllLocations = profile.role === 'MASTER' && locationId === 'all'

  const loadStock = useCallback(async () => {
    if (!client || !locationId) return
    setLoading(true)
    const stockQuery = client.from('stocks').select('product_id, location_id, quantity').order('product_id').order('location_id')
    const [productResult, stockResult] = await Promise.all([
      fetchAllPages((from, to) => client.from('products').select('id, sku, name, unit, variant, active, category_id').eq('active', true).order('name').order('id').range(from, to)),
      fetchAllPages((from, to) => (showAllLocations ? stockQuery : stockQuery.eq('location_id', locationId)).range(from, to)),
    ])
    if (productResult.error || stockResult.error) setError('Stok tidak dapat dimuat dari Supabase.')
    else {
      setProducts(filterApprovedProducts((productResult.data ?? []) as ProductRecord[]))
      setStocks((stockResult.data ?? []) as StockRecord[])
    }
    setLoading(false)
  }, [client, locationId, showAllLocations])

  useEffect(() => {
    if (!client) return
    void client.from('categories').select('id, name, active').eq('active', true).order('name').then(({ data, error }) => {
      if (!error) {
        const nextCategories = getApprovedCategoryList((data ?? []) as CategoryRecord[])
        setCategories(nextCategories)
        setSelectedCategoryId((current) => {
          if (current !== 'all' && nextCategories.some((category) => category.id === current)) return current
          return 'all'
        })
      }
    })
  }, [client])

  useEffect(() => { void loadStock() }, [loadStock])
  useEffect(() => { if (!locationId && allowedLocations[0]?.id) setLocationId(allowedLocations[0].id) }, [locationId, allowedLocations])
  useEffect(() => {
    if (!resetConfirmationOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !resetting) setResetConfirmationOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [resetConfirmationOpen, resetting])

  async function adjustStock(event: FormEvent) {
    event.preventDefault()
    if (!client || !selected || !canAdjust) return
    const quantity = Number(physical)
    if (!Number.isInteger(quantity) || quantity < 0 || !reason.trim()) { setError('Jumlah fisik dan alasan wajib diisi.'); return }
    setSaving(true); setError(''); setMessage('')
    const { error: adjustmentError } = await client.rpc('adjust_stock', { p_product_id: selected.product_id, p_location_id: selected.location_id, p_physical_quantity: quantity, p_reason: reason.trim() })
    setSaving(false)
    if (adjustmentError) { setError(adjustmentError.message); return }
    setMessage('Adjustment stok berhasil disimpan.'); setSelected(null); setPhysical(''); setReason(''); void loadStock(); window.dispatchEvent(new Event('faminis:data-changed'))
  }

  async function resetLocationStock() {
    if (!client || !locationId || locationId === 'all' || !canAdjust) return
    setResetting(true); setError(''); setMessage('')
    const { error: resetError } = await client.rpc('reset_location_stock', { p_location_id: locationId })
    setResetting(false)
    if (resetError) { setError(resetError.message); return }
    setMessage('Semua stok di lokasi ini berhasil diatur ke 0.')
    void loadStock()
    window.dispatchEvent(new Event('faminis:data-changed'))
  }

  async function confirmResetLocationStock() {
    await resetLocationStock()
    setResetConfirmationOpen(false)
  }

  const selectedLocationIds = showAllLocations ? allowedLocations.map((location) => location.id) : [locationId]
  const rows: StockRow[] = selectedLocationIds
    .flatMap((selectedLocationId) => products.map((product) => {
      const stockValue = stocks.find((stock) => stock.product_id === product.id && stock.location_id === selectedLocationId)
      return {
        product_id: product.id,
        location_id: selectedLocationId,
        quantity: Number(stockValue?.quantity ?? 0),
        product,
      }
    }))
    .filter((row) => {
      const productCategoryId = getProductCategoryId(row.product, categories)
      const matchesCategory = selectedCategoryId === 'all' || productCategoryId === selectedCategoryId
      const matchesQuery = `${row.product?.sku ?? ''} ${row.product?.name ?? ''}`.toLowerCase().includes(query.toLowerCase())
      return matchesCategory && matchesQuery
    })

  const totalStock = rows.reduce((sum, row) => sum + row.quantity, 0)
  const totalProductCount = new Set(rows.map((row) => row.product_id)).size
  const lowStockCount = rows.filter((row) => row.quantity <= 5).length
  const resetLocationName = allowedLocations.find((location) => location.id === locationId)?.name ?? 'lokasi ini'

  return <section className="module-page">
    <div className="module-heading"><div><p className="eyebrow">INVENTORY</p><h1>Stok</h1><p className="subtitle">Saldo per lokasi dan penyesuaian stok tercatat di audit log.</p></div>{canAdjust && <button className="button button-secondary" type="button" disabled={resetting || locationId === 'all'} title={locationId === 'all' ? 'Pilih satu lokasi untuk mereset stok.' : undefined} onClick={() => setResetConfirmationOpen(true)}>{resetting ? 'Mereset...' : 'Reset stok ke 0'}</button>}</div>
    <div className="filter-bar"><div className="filter-search"><Search size={17} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari SKU atau produk..." /></div><label className="pos-location">Lokasi<select value={locationId} onChange={(event) => setLocationId(event.target.value)} disabled={profile.role !== 'MASTER' && allowedLocations.length < 2}>{profile.role === 'MASTER' && <option value="all">Semua lokasi</option>}{allowedLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label></div>
    <div className="stock-summary" aria-label="Ringkasan stok"><div className="stock-summary-card"><span>Total item</span><strong>{formatNumber(totalProductCount)}</strong><small>SKU aktif</small></div><div className="stock-summary-card"><span>Saldo total</span><strong>{formatNumber(totalStock)}</strong><small>Unit tercatat</small></div><div className="stock-summary-card warning"><span>Low stock</span><strong>{formatNumber(lowStockCount)}</strong><small>Perlu perhatian</small></div></div>
    <div className="category-pills compact" aria-label="Filter kategori stok">{[{ id: 'all', name: 'Semua' }, ...categories].map((category) => <button key={category.id} type="button" className={`category-pill ${selectedCategoryId === category.id ? 'active' : ''}`} onClick={() => setSelectedCategoryId(category.id)}>{category.name}</button>)}</div>
    {error && <div className="data-error">{error}</div>}{message && <div className="form-success operation-message">{message}</div>}
    <div className="panel table-panel">{loading ? <div className="empty-state">Memuat stok...</div> : <div className="table-wrap"><table><thead><tr><th>SKU</th><th>Produk</th>{showAllLocations && <th>Lokasi</th>}<th>Unit</th><th>Saldo</th><th>Aksi</th></tr></thead><tbody>{rows.map((row) => <tr key={`${row.location_id}:${row.product_id}`}><td><strong>{row.product?.sku}</strong></td><td>{row.product?.name}</td>{showAllLocations && <td>{allowedLocations.find((location) => location.id === row.location_id)?.name}</td>}<td>{row.product?.unit}</td><td><strong className={row.quantity <= 5 ? 'stock-low' : ''}>{formatNumber(row.quantity)}</strong></td><td><button className="text-button" type="button" disabled={!canAdjust} onClick={() => { setSelected(row); setPhysical(String(row.quantity)); setReason('') }}>Adjustment</button></td></tr>)}</tbody></table>{!rows.length && <div className="empty-state">{showAllLocations ? 'Belum ada saldo stok di lokasi aktif.' : 'Belum ada saldo stok di lokasi ini.'}</div>}</div>}</div>
    {selected && <div className="operation-dialog"><form className="panel operation-form" onSubmit={adjustStock}><div className="panel-heading"><div><h2>Adjustment stok</h2><p>{selected.product?.sku} · {allowedLocations.find((location) => location.id === selected.location_id)?.name} · Sistem {selected.quantity} unit</p></div><button className="more-button" type="button" onClick={() => setSelected(null)} aria-label="Tutup">×</button></div><label>Jumlah fisik<input type="number" min="0" value={physical} onChange={(event) => setPhysical(event.target.value)} /></label><label>Alasan<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Stock opname, rusak, atau koreksi lainnya" /></label><button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan adjustment'}</button></form></div>}
    {resetConfirmationOpen && <div className="operation-dialog" role="presentation"><section className="panel operation-form reset-confirmation" role="alertdialog" aria-modal="true" aria-labelledby="reset-stock-title" aria-describedby="reset-stock-description"><div className="reset-confirmation-copy"><h2 id="reset-stock-title">Reset stok di {resetLocationName}?</h2><p id="reset-stock-description">Semua saldo stok di lokasi ini akan diatur menjadi 0. Pastikan lokasi yang dipilih sudah benar.</p></div><div className="reset-confirmation-actions"><button className="button button-secondary" type="button" autoFocus disabled={resetting} onClick={() => setResetConfirmationOpen(false)}>Tidak</button><button className="button button-primary" type="button" disabled={resetting} onClick={() => void confirmResetLocationStock()}>{resetting ? 'Mereset...' : 'Iya, reset stok ke 0'}</button></div></section></div>}
  </section>
}

function TransfersView({ profile, locations }: { profile: Profile; locations: LocationOption[] }) {
  const [transfers, setTransfers] = useState<TransferRecord[]>([])
  const [transferItems, setTransferItems] = useState<TransferItemRecord[]>([])
  const [allTransferProducts, setAllTransferProducts] = useState<ProductRecord[]>([])
  const isLocationUser = profile.role !== 'MASTER' && profile.role !== 'OWNER'
  const isOperationalUser = true
  const [transferTab, setTransferTab] = useState<'incoming' | 'outgoing'>('outgoing')
  const [transferPeriod, setTransferPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'custom'>('daily')
  const [transferCustomFrom, setTransferCustomFrom] = useState('')
  const [transferCustomTo, setTransferCustomTo] = useState('')
  const [source, setSource] = useState(profile.location_id ?? locations[0]?.id ?? '')
  const [destination, setDestination] = useState('')
  const [productId, setProductId] = useState('')
  const [sourceStocks, setSourceStocks] = useState<Array<{ product_id: string; quantity: number }>>([])
  const [sourceStocksLocationId, setSourceStocksLocationId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [note, setNote] = useState('')
  const [receiptDrafts, setReceiptDrafts] = useState<Record<string, { quantity: string; note: string }>>({})
  const [editingTransferId, setEditingTransferId] = useState<string | null>(null)
  const [draftEditor, setDraftEditor] = useState<{ productId: string; quantity: string; note: string }>({ productId: '', quantity: '1', note: '' })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const client = supabase
  const canChooseSource = profile.role === 'MASTER' || profile.role === 'OWNER'
  const allowedSources = canChooseSource ? locations : locations.filter((location) => location.id === profile.location_id)
  const products = sourceStocksLocationId === source
    ? allTransferProducts.flatMap((product) => {
      const stock = sourceStocks.find((item) => item.product_id === product.id)
      const quantity = Number(stock?.quantity ?? 0)
      return quantity > 0 ? [{ ...product, name: `${product.name} (Stok: ${quantity} ${product.unit ?? 'unit'})` }] : []
    })
    : []

  async function sendTransferPush(transferId: string, status: string) {
    if (!client) return
    const { error: pushError } = await client.functions.invoke('send-transfer-push', { body: { transfer_id: transferId, status } })
    if (pushError) console.warn('Transfer push could not be sent', pushError)
  }

  const loadTransfers = useCallback(async () => {
    if (!client) return
    setLoading(true)
    const [transferResult, productResult, itemResult] = await Promise.all([
      client.from('stock_transfers').select('id, source_location_id, destination_location_id, status, notes, created_at, requested_by').order('created_at', { ascending: false }).limit(50),
      client.from('products').select('id, sku, name, unit, variant, active, category_id').eq('active', true).order('name'),
      client.from('stock_transfer_items').select('id, transfer_id, product_id, shipped_quantity, received_quantity, discrepancy_reason'),
    ])
    if (transferResult.error || productResult.error || itemResult.error) setError('Data transfer tidak dapat dimuat dari Supabase.')
    else {
      const nextItems = (itemResult.data ?? []) as TransferItemRecord[]
      const loadedProducts = (productResult.data ?? []) as ProductRecord[]
      setTransfers((transferResult.data ?? []) as TransferRecord[])
      setAllTransferProducts(loadedProducts)
      setTransferItems(nextItems)
      setReceiptDrafts((current) => {
        const nextDrafts = { ...current }
        for (const item of nextItems) {
          nextDrafts[item.id] = nextDrafts[item.id] ?? {
            quantity: String(item.received_quantity ?? item.shipped_quantity),
            note: item.discrepancy_reason ?? '',
          }
        }
        return nextDrafts
      })
    }
    setLoading(false)
  }, [client])

  useEffect(() => { void loadTransfers() }, [loadTransfers])

  useEffect(() => {
    if (!client || !source) {
      setSourceStocks([])
      setSourceStocksLocationId('')
      return
    }
    let mounted = true
    void client.from('stocks').select('product_id, quantity').eq('location_id', source).then(({ data, error: stockError }) => {
      if (!mounted) return
      if (stockError) setError('Stok lokasi sumber tidak dapat dimuat.')
      setSourceStocks((data ?? []) as Array<{ product_id: string; quantity: number }>)
      setSourceStocksLocationId(source)
    })
    return () => { mounted = false }
  }, [client, source])

  useEffect(() => {
    if (!client) return
    const channel = client.channel('transfer-live-updates')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_transfers' }, () => {
        void loadTransfers()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_transfer_items' }, () => {
        void loadTransfers()
      })
      .subscribe()

    return () => {
      void client.removeChannel(channel)
    }
  }, [client, loadTransfers])
  useEffect(() => { if (!destination) setDestination(locations.find((location) => location.id !== source)?.id ?? '') }, [destination, locations, source])

  async function createTransfer(event: FormEvent) {
    event.preventDefault()
    if (!client) return
    const amount = Number(quantity)
    if (!source || !destination || source === destination || !productId || !Number.isInteger(amount) || amount <= 0) { setError('Source, tujuan, produk, dan quantity wajib diisi.'); return }
    const availableStock = sourceStocksLocationId === source
      ? Number(sourceStocks.find((stock) => stock.product_id === productId)?.quantity ?? 0)
      : 0
    if (availableStock <= 0) { setError('Produk ini tidak memiliki stok di lokasi sumber.'); return }
    if (amount > availableStock) { setError(`Quantity transfer tidak boleh melebihi stok tersedia (${availableStock}).`); return }
    setSaving(true); setError(''); setMessage('')
    const { data: createdTransfer, error: createError } = await client.rpc('create_transfer', { p_source_location_id: source, p_destination_location_id: destination, p_items: [{ product_id: productId, quantity: amount }], p_notes: note.trim() || null })
    setSaving(false)
    if (createError) { setError(createError.message); return }
    if (createdTransfer?.id) void sendTransferPush(createdTransfer.id, 'DRAFT')
    setMessage('Transfer DRAFT berhasil dibuat.'); setQuantity('1'); setNote(''); void loadTransfers()
  }

  async function transition(transfer: TransferRecord, nextStatus: string) {
    if (!client) return
    setSaving(true); setError(''); setMessage('')
    const { error: transitionError } = await client.rpc('transition_transfer', { p_transfer_id: transfer.id, p_next_status: nextStatus, p_note: note.trim() || null })
    setSaving(false)
    if (transitionError) { setError(transitionError.message); return }
    void sendTransferPush(transfer.id, nextStatus)
    setMessage(`Transfer berhasil menjadi ${nextStatus}.`); setNote(''); void loadTransfers(); window.dispatchEvent(new Event('faminis:data-changed'))
  }

  async function receiveTransfer(transfer: TransferRecord) {
    if (!client) return
    const items = transferItems.filter((item) => item.transfer_id === transfer.id)
    if (!items.length) { setError('Detail transfer tidak tersedia untuk penerimaan.'); return }
    const payload: Array<{ product_id: string; received_quantity: number; discrepancy_reason?: string | null }> = []

    for (const item of items) {
      const draft = receiptDrafts[item.id] ?? { quantity: String(item.received_quantity ?? item.shipped_quantity), note: item.discrepancy_reason ?? '' }
      const receivedQuantity = Number(draft.quantity)
      if (!Number.isInteger(receivedQuantity) || receivedQuantity < 0 || receivedQuantity > item.shipped_quantity) {
        setError(`Jumlah terima untuk ${transferProductName(item.product_id)} harus antara 0 dan ${item.shipped_quantity}.`)
        return
      }
      if (receivedQuantity < item.shipped_quantity && !draft.note.trim()) {
        setError('Wajib isi alasan ketika jumlah yang diterima kurang dari kiriman.')
        return
      }
      payload.push({
        product_id: item.product_id,
        received_quantity: receivedQuantity,
        discrepancy_reason: receivedQuantity < item.shipped_quantity ? draft.note.trim() || null : null,
      })
    }

    setSaving(true); setError(''); setMessage('')
    const { error: receiveError } = await client.rpc('receive_transfer', {
      p_transfer_id: transfer.id,
      p_items: payload,
      p_note: payload.some((item) => item.discrepancy_reason) ? payload.map((item) => item.discrepancy_reason ?? '').filter(Boolean).join('; ') : null,
    })
    setSaving(false)
    if (receiveError) { setError(receiveError.message); return }

    void sendTransferPush(transfer.id, 'RECEIVED')
    setMessage('Penerimaan transfer berhasil dicatat.')
    void loadTransfers()
    window.dispatchEvent(new Event('faminis:data-changed'))
  }

  const locationName = (id: string) => locations.find((location) => location.id === id)?.name ?? 'Lokasi'
  const transferProductName = (id: string) => allTransferProducts.find((product) => product.id === id)?.name ?? products.find((product) => product.id === id)?.name ?? 'Produk'
  const actionFor = (transfer: TransferRecord, tab = transferTab) => {
    const canActAsSource = !isLocationUser || transfer.source_location_id === profile.location_id
    const canActAsDestination = !isLocationUser || transfer.destination_location_id === profile.location_id
    if (tab === 'outgoing') {
      if (transfer.status === 'APPROVED' && canActAsSource) return 'SHIPPED'
      return null
    }
    if (transfer.status === 'DRAFT' && canActAsDestination) return 'APPROVED'
    if (transfer.status === 'REQUESTED' && canActAsDestination) return 'APPROVED'
    if (transfer.status === 'SHIPPED' && canActAsDestination) return 'RECEIVED'
    if (transfer.status === 'RECEIVED' && canActAsDestination) return 'COMPLETED'
    return null
  }
  async function updateDraftTransfer(transfer: TransferRecord) {
    if (!client || transfer.status !== 'DRAFT') return
    const productIdValue = draftEditor.productId || transferItems.find((item) => item.transfer_id === transfer.id)?.product_id
    const quantityValue = Number(draftEditor.quantity)
    if (!productIdValue || !Number.isInteger(quantityValue) || quantityValue <= 0) {
      setError('Pilih produk dan jumlah transfer yang valid sebelum menyimpan draft.')
      return
    }
    setSaving(true); setError(''); setMessage('')
    const { error: updateError } = await client.rpc('update_transfer_draft', {
      p_transfer_id: transfer.id,
      p_product_id: productIdValue,
      p_quantity: quantityValue,
      p_notes: draftEditor.note.trim() || null,
    })
    setSaving(false)
    if (updateError) { setError(updateError.message); return }
    setEditingTransferId(null)
    setDraftEditor({ productId: '', quantity: '1', note: '' })
    setMessage('Draft transfer berhasil diperbarui.')
    void loadTransfers()
  }

  async function deleteDraftTransfer(transfer: TransferRecord) {
    if (!client || transfer.status !== 'DRAFT') return
    if (!window.confirm('Apakah Anda yakin ingin membatalkan draft transfer ini?')) return
    setSaving(true); setError(''); setMessage('')
    const { error: deleteError } = await client.rpc('delete_transfer_draft', { p_transfer_id: transfer.id })
    setSaving(false)
    if (deleteError) { setError(deleteError.message); return }
    setEditingTransferId(null)
    setDraftEditor({ productId: '', quantity: '1', note: '' })
    setMessage('Draft transfer berhasil dibatalkan.')
    void loadTransfers()
  }

  const startDraftEdit = (transfer: TransferRecord) => {
    const item = transferItems.find((entry) => entry.transfer_id === transfer.id)
    const product = item ? allTransferProducts.find((candidate) => candidate.id === item.product_id) ?? products.find((candidate) => candidate.id === item.product_id) : undefined
    setEditingTransferId(transfer.id)
    setDraftEditor({
      productId: item?.product_id ?? product?.id ?? '',
      quantity: String(item?.shipped_quantity ?? 1),
      note: transfer.notes ?? '',
    })
  }

  const canManageDraft = (transfer: TransferRecord) => {
    if (transfer.status !== 'DRAFT') return false
    return !isLocationUser || profile.location_id === transfer.destination_location_id
  }

  const renderDraftControls = (transfer: TransferRecord) => {
    if (transferTab !== 'incoming') return <span className="muted-text">-</span>
    if (transfer.status !== 'DRAFT') return <span className="muted-text">-</span>
    if (!canManageDraft(transfer)) return <span className="muted-text">-</span>
    if (editingTransferId === transfer.id) {
      return <div style={{ display: 'grid', gap: 8, minWidth: 190 }}><label style={{ display: 'grid', gap: 5, fontSize: 10, color: '#7f736b', fontWeight: 600 }}>Produk<select value={draftEditor.productId} onChange={(event) => setDraftEditor((current) => ({ ...current, productId: event.target.value }))}>{allTransferProducts.map((product) => <option key={product.id} value={product.id}>{product.sku} - {product.name}</option>)}</select></label><label style={{ display: 'grid', gap: 5, fontSize: 10, color: '#7f736b', fontWeight: 600 }}>Qty<input type="number" min="1" value={draftEditor.quantity} onChange={(event) => setDraftEditor((current) => ({ ...current, quantity: event.target.value }))} /></label><label style={{ display: 'grid', gap: 5, fontSize: 10, color: '#7f736b', fontWeight: 600 }}>Catatan<input value={draftEditor.note} onChange={(event) => setDraftEditor((current) => ({ ...current, note: event.target.value }))} placeholder="Opsional" /></label><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button className="text-button" type="button" disabled={saving} onClick={() => void updateDraftTransfer(transfer)}>Simpan</button><button className="text-button" type="button" disabled={saving} onClick={() => setEditingTransferId(null)}>Batal</button></div></div>
    }
    return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button className="text-button" type="button" disabled={saving} onClick={() => startDraftEdit(transfer)}>Edit</button><button className="text-button" type="button" disabled={saving} onClick={() => void deleteDraftTransfer(transfer)}>Hapus</button></div>
  }

  const renderTransferAction = (transfer: TransferRecord) => {
    const nextAction = actionFor(transfer)
    if (!nextAction) return <span className="muted-text">Menunggu tahap lanjut</span>
    const actionLabels: Record<string, string> = {
      APPROVED: 'Setujui permintaan',
      SHIPPED: 'Kirim barang',
      RECEIVED: 'Terima barang',
      COMPLETED: 'Selesaikan transfer',
    }
    const actionLabel = actionLabels[nextAction] ?? nextAction
    if (transfer.status === 'DRAFT') {
      return <button className="text-button" type="button" disabled={saving} onClick={() => void transition(transfer, nextAction)}>{actionLabel}</button>
    }
    const buttonAction = nextAction === 'RECEIVED'
      ? <button className="text-button" type="button" disabled={saving} onClick={() => void receiveTransfer(transfer)}>{actionLabel}</button>
      : <button className="text-button" type="button" disabled={saving} onClick={() => void transition(transfer, nextAction)}>{actionLabel}</button>
    return buttonAction
  }

  const now = new Date()
  const periodStart = new Date(now)
  let periodEnd = now
  if (transferPeriod === 'daily') {
    periodStart.setHours(0, 0, 0, 0)
  } else if (transferPeriod === 'weekly') {
    const dayFromMonday = (now.getDay() + 6) % 7
    periodStart.setDate(now.getDate() - dayFromMonday)
    periodStart.setHours(0, 0, 0, 0)
  } else if (transferPeriod === 'monthly') {
    periodStart.setDate(1)
    periodStart.setHours(0, 0, 0, 0)
  } else if (transferCustomFrom && transferCustomTo) {
    periodStart.setTime(new Date(`${transferCustomFrom}T00:00:00`).getTime())
    periodEnd = new Date(`${transferCustomTo}T23:59:59.999`)
  }

  const isInSelectedPeriod = (createdAt: string) => {
    if (transferPeriod === 'custom' && (!transferCustomFrom || !transferCustomTo)) return false
    const transferDate = new Date(createdAt)
    return transferDate >= periodStart && transferDate <= periodEnd
  }

  const visibleTransfers = (isLocationUser
    ? transfers.filter((transfer) => {
        const isIncoming = transfer.destination_location_id === profile.location_id
        const isOutgoing = transfer.source_location_id === profile.location_id
        const canReceiveIncoming = isIncoming
        return transferTab === 'incoming' ? canReceiveIncoming : isOutgoing
      })
    : transfers).filter((transfer) => isInSelectedPeriod(transfer.created_at))

  const incomingTransferCount = transfers.filter((transfer) => Boolean(actionFor(transfer, 'incoming'))).length
  const outgoingTransferCount = transfers.filter((transfer) => Boolean(actionFor(transfer, 'outgoing'))).length

  const transferStatusClass = (status: string) => {
    if (status === 'DRAFT') return 'transfer-badge draft'
    if (['REQUESTED', 'APPROVED', 'SHIPPED'].includes(status)) return 'transfer-badge in-progress'
    if (status === 'RECEIVED') return 'transfer-badge received'
    if (status === 'COMPLETED') return 'transfer-badge completed'
    return 'transfer-badge'
  }

  const transferSnapshot = {
    draft: transfers.filter((transfer) => transfer.status === 'DRAFT').length,
    active: transfers.filter((transfer) => ['REQUESTED', 'APPROVED', 'SHIPPED', 'RECEIVED'].includes(transfer.status)).length,
    received: transfers.filter((transfer) => transfer.status === 'COMPLETED').length,
  }

  return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">STOCK TRANSFERS</p><h1>Transfer</h1><p className="subtitle">Pindahkan stok melalui status DRAFT sampai COMPLETED.</p></div></div><div className="transfer-summary" aria-label="Ringkasan transfer"><div className="transfer-summary-card"><span>Draft</span><strong>{transferSnapshot.draft}</strong><small>Belum diproses</small></div><div className="transfer-summary-card"><span>Proses</span><strong>{transferSnapshot.active}</strong><small>Dalam alur antar lokasi</small></div><div className="transfer-summary-card warning"><span>Received</span><strong>{transferSnapshot.received}</strong><small>Menunggu finalisasi</small></div></div>{isOperationalUser && <div className="report-mode-tabs"><button type="button" className={`report-mode-tab ${transferTab === 'incoming' ? 'active' : ''}`} onClick={() => setTransferTab('incoming')}>Transfer Masuk<em className="transfer-tab-count">{incomingTransferCount}</em></button><button type="button" className={`report-mode-tab ${transferTab === 'outgoing' ? 'active' : ''}`} onClick={() => setTransferTab('outgoing')}>Transfer Keluar<em className="transfer-tab-count">{outgoingTransferCount}</em></button></div>}<div className="operation-grid"><form className="panel operation-form" onSubmit={createTransfer}><div className="panel-heading"><div><h2>Buat transfer</h2><p>Stok belum berubah sampai tahap SHIPPED.</p></div></div><label>Dari<select value={source} onChange={(event) => setSource(event.target.value)} disabled={!canChooseSource}>{allowedSources.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label><label>Ke<select value={destination} onChange={(event) => setDestination(event.target.value)}>{locations.filter((location) => location.id !== source).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label><label>Produk<select value={productId} onChange={(event) => setProductId(event.target.value)}><option value="">Pilih produk</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} - {product.name}</option>)}</select></label><label>Quantity<input type="number" min="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label><label>Catatan<input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Opsional, wajib untuk selisih saat menerima" /></label><button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Menyimpan...' : 'Buat transfer'}</button></form><div className="panel table-panel transfer-list-panel"><div className="panel-heading"><div><h2>Daftar transfer</h2><p>{visibleTransfers.length} transfer pada periode ini</p></div><div className="transfer-period-filter"><label><span>Periode</span><select value={transferPeriod} onChange={(event) => setTransferPeriod(event.target.value as typeof transferPeriod)}><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option><option value="custom">Custom tanggal</option></select></label>{transferPeriod === 'custom' && <div className="transfer-custom-dates"><label><span>Dari</span><input type="date" value={transferCustomFrom} onChange={(event) => setTransferCustomFrom(event.target.value)} /></label><label><span>Sampai</span><input type="date" value={transferCustomTo} onChange={(event) => setTransferCustomTo(event.target.value)} /></label></div>}</div></div>{loading ? <div className="empty-state">Memuat transfer...</div> : <div className="table-wrap"><table className="transfer-list-table"><thead><tr><th>Rute</th><th>Produk & Qty</th><th>Status</th><th>Tanggal</th><th>Kelola Draft</th><th>Aksi</th></tr></thead><tbody>{visibleTransfers.map((transfer) => { const items = transferItems.filter((item) => item.transfer_id === transfer.id); return <tr key={transfer.id}><td><strong>{locationName(transfer.source_location_id)} → {locationName(transfer.destination_location_id)}</strong><small className="table-subline">{transfer.notes ?? 'Tanpa catatan'}</small></td><td>{!items.length ? '—' : <div style={{ display: 'grid', gap: 4 }}>{items.map((item) => { const product = products.find((candidate) => candidate.id === item.product_id); return <div key={item.id}><strong>{product?.name ?? 'Produk'} </strong><span className="table-subline">{item.shipped_quantity} {product?.unit ?? 'unit'}</span></div> })}</div>}</td><td><span className={transferStatusClass(transfer.status)}>{transfer.status}</span></td><td>{new Date(transfer.created_at).toLocaleDateString('id-ID')}</td><td>{renderDraftControls(transfer)}</td><td>{renderTransferAction(transfer)}</td></tr> })}</tbody></table>{!visibleTransfers.length && <div className="empty-state">Belum ada transfer pada periode ini.</div>}</div>}</div></div>{error && <div className="data-error">{error}</div>}{message && <div className="form-success operation-message">{message}</div>}</section>
}

function AccessRestricted({ title, message }: { title: string; message: string }) {
  return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">ACCESS CONTROL</p><h1>{title}</h1><p className="subtitle">{message}</p></div></div></section>
}

type EditableTransferLine = {
  key: string
  product_id: string
  shipped_quantity: string
  received_quantity: string
  discrepancy_reason: string
}

type TransferReportRecord = TransferRecord & { edited_at: string | null }

function TransferReportView({ profile }: { profile: Profile }) {
  const [transfers, setTransfers] = useState<TransferReportRecord[]>([])
  const [items, setItems] = useState<TransferItemRecord[]>([])
  const [products, setProducts] = useState<ProductRecord[]>([])
  const [locations, setLocations] = useState<LocationOption[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [search, setSearch] = useState('')
  const [locationId, setLocationId] = useState('all')
  const [status, setStatus] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [editing, setEditing] = useState<{
    transfer: TransferReportRecord
    lines: EditableTransferLine[]
    notes: string
    correctionNote: string
  } | null>(null)
  const editDialogRef = useRef<HTMLFormElement | null>(null)
  const editTriggerRef = useRef<HTMLButtonElement | null>(null)
  const client = supabase
  const editingTransferId = editing?.transfer.id ?? null

  const loadReport = useCallback(async () => {
    if (!client || profile.role !== 'MASTER') {
      setLoading(false)
      setLoadError('Laporan transfer hanya tersedia untuk MASTER.')
      return
    }
    setLoading(true)
    setLoadError('')
    try {
      const [transferResult, itemResult, productResult, locationResult] = await Promise.all([
        fetchAllPages((from, to) => client.from('stock_transfers')
          .select('id, source_location_id, destination_location_id, status, notes, created_at, requested_by, edited_at')
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to)),
        fetchAllPages((from, to) => client.from('stock_transfer_items')
          .select('id, transfer_id, product_id, shipped_quantity, received_quantity, discrepancy_reason')
          .order('transfer_id')
          .order('id')
          .range(from, to)),
        fetchAllPages((from, to) => client.from('products')
          .select('id, sku, name, unit, variant, active, category_id')
          .order('name')
          .order('id')
          .range(from, to)),
        fetchAllPages((from, to) => client.from('locations')
          .select('id, name, kind')
          .order('name')
          .order('id')
          .range(from, to)),
      ])
      const failedResult = [transferResult, itemResult, productResult, locationResult].find((result) => result.error)
      if (failedResult?.error) throw new Error(failedResult.error.message)
      setTransfers((transferResult.data ?? []) as TransferReportRecord[])
      setItems((itemResult.data ?? []) as TransferItemRecord[])
      setProducts((productResult.data ?? []) as ProductRecord[])
      setLocations((locationResult.data ?? []) as LocationOption[])
    } catch (loadFailure) {
      setTransfers([])
      setItems([])
      setLoadError(`Laporan transfer gagal dimuat: ${loadFailure instanceof Error ? loadFailure.message : 'koneksi gagal.'}`)
    } finally {
      setLoading(false)
    }
  }, [client, profile.role])

  useEffect(() => {
    const initialLoad = window.setTimeout(() => { void loadReport() }, 0)
    window.addEventListener('faminis:data-changed', loadReport)
    return () => {
      window.clearTimeout(initialLoad)
      window.removeEventListener('faminis:data-changed', loadReport)
    }
  }, [loadReport])

  useEffect(() => {
    if (!client || profile.role !== 'MASTER') return
    const channel = client.channel('master-transfer-report')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_transfers' }, () => { void loadReport() })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_transfer_items' }, () => { void loadReport() })
      .subscribe()
    return () => { void client.removeChannel(channel) }
  }, [client, loadReport, profile.role])

  const closeEditor = useCallback(() => {
    if (saving) return
    setEditing(null)
    window.requestAnimationFrame(() => editTriggerRef.current?.focus())
  }, [saving])

  useEffect(() => {
    if (!editingTransferId) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusFrame = window.requestAnimationFrame(() => editDialogRef.current?.querySelector<HTMLElement>('select, input, textarea, button')?.focus())
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.body.style.overflow = previousOverflow
    }
  }, [editingTransferId])

  useEffect(() => {
    if (!editingTransferId) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) closeEditor()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [closeEditor, editingTransferId, saving])

  const locationName = (id: string) => locations.find((location) => location.id === id)?.name ?? 'Lokasi tidak ditemukan'
  const productById = new Map(products.map((product) => [product.id, product]))
  const itemsByTransfer = new Map<string, TransferItemRecord[]>()
  for (const item of items) {
    const transferItems = itemsByTransfer.get(item.transfer_id) ?? []
    transferItems.push(item)
    itemsByTransfer.set(item.transfer_id, transferItems)
  }
  const normalizedSearch = search.trim().toLocaleLowerCase('id-ID')
  const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null
  const toTime = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null
  const visibleTransfers = transfers.filter((transfer) => {
    const transferItems = itemsByTransfer.get(transfer.id) ?? []
    const transferLocationIds = [transfer.source_location_id, transfer.destination_location_id]
    const matchesLocation = locationId === 'all' || transferLocationIds.includes(locationId)
    const matchesStatus = status === 'all' || transfer.status === status
    const transferTime = new Date(transfer.created_at).getTime()
    const matchesDate = (fromTime === null || transferTime >= fromTime) && (toTime === null || transferTime <= toTime)
    const searchText = [
      transfer.id,
      transfer.status,
      transfer.notes ?? '',
      ...transferLocationIds.map(locationName),
      ...transferItems.flatMap((item) => [productById.get(item.product_id)?.name ?? '', productById.get(item.product_id)?.sku ?? '']),
    ].join(' ').toLocaleLowerCase('id-ID')
    return matchesLocation && matchesStatus && matchesDate && (!normalizedSearch || searchText.includes(normalizedSearch))
  })

  function startEdit(transfer: TransferReportRecord, trigger: HTMLButtonElement) {
    const transferItems = itemsByTransfer.get(transfer.id) ?? []
    if (!transferItems.length) {
      setError('Detail item transfer tidak tersedia, transfer ini belum dapat dikoreksi.')
      return
    }
    editTriggerRef.current = trigger
    setError('')
    setMessage('')
    setEditing({
      transfer,
      lines: transferItems.map((item) => ({
        key: item.id,
        product_id: item.product_id,
        shipped_quantity: String(item.shipped_quantity),
        received_quantity: String(item.received_quantity ?? item.shipped_quantity),
        discrepancy_reason: item.discrepancy_reason ?? '',
      })),
      notes: transfer.notes ?? '',
      correctionNote: '',
    })
  }

  function updateLine(key: string, field: keyof Omit<EditableTransferLine, 'key'>, value: string) {
    setEditing((current) => current
      ? { ...current, lines: current.lines.map((line) => line.key === key ? { ...line, [field]: value } : line) }
      : current)
  }

  function addLine() {
    const availableProduct = products.find((product) => product.active && !editing?.lines.some((line) => line.product_id === product.id))
    if (!availableProduct) {
      setError('Tidak ada produk aktif lain yang dapat ditambahkan.')
      return
    }
    setError('')
    setEditing((current) => current ? {
      ...current,
      lines: [...current.lines, { key: crypto.randomUUID(), product_id: availableProduct.id, shipped_quantity: '1', received_quantity: '1', discrepancy_reason: '' }],
    } : current)
  }

  function trapEditorFocus(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.key !== 'Tab') return
    const focusable = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])'))
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (!first || !last) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  async function saveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client || !editing || profile.role !== 'MASTER') return
    if (!editing.correctionNote.trim()) {
      setError('Alasan koreksi wajib diisi untuk audit.')
      return
    }
    if (!editing.lines.length) {
      setError('Transfer selesai harus memiliki setidaknya satu item.')
      return
    }
    const normalizedItems = editing.lines.map((line) => ({
      product_id: line.product_id,
      shipped_quantity: Number(line.shipped_quantity),
      received_quantity: Number(line.received_quantity),
      discrepancy_reason: line.discrepancy_reason.trim() || null,
    }))
    if (normalizedItems.some((item) => !item.product_id
      || !Number.isInteger(item.shipped_quantity)
      || item.shipped_quantity <= 0
      || !Number.isInteger(item.received_quantity)
      || item.received_quantity < 0
      || item.received_quantity > item.shipped_quantity)) {
      setError('Pastikan jumlah kirim lebih dari 0 dan jumlah terima berada di antara 0 sampai jumlah kirim.')
      return
    }
    if (new Set(normalizedItems.map((item) => item.product_id)).size !== normalizedItems.length) {
      setError('Produk yang sama tidak boleh dimasukkan lebih dari satu kali.')
      return
    }
    if (normalizedItems.some((item) => item.received_quantity < item.shipped_quantity && !item.discrepancy_reason)) {
      setError('Alasan selisih wajib diisi jika jumlah diterima lebih sedikit dari jumlah kirim.')
      return
    }
    setSaving(true)
    setError('')
    let saveError = ''
    try {
      const { error: rpcError } = await client.rpc('edit_completed_transfer', {
        p_transfer_id: editing.transfer.id,
        p_expected_edited_at: editing.transfer.edited_at,
        p_items: normalizedItems,
        p_notes: editing.notes.trim() || null,
        p_correction_note: editing.correctionNote.trim(),
      })
      saveError = rpcError?.message ?? ''
    } catch (failure) {
      saveError = failure instanceof Error ? failure.message : 'Koneksi gagal saat menyimpan koreksi.'
    } finally {
      setSaving(false)
    }
    if (saveError) {
      const messages: Record<string, string> = {
        PERMISSION_DENIED: 'Hanya akun MASTER yang dapat mengoreksi transfer selesai.',
        TRANSFER_NOT_FOUND: 'Transfer tidak ditemukan.',
        TRANSFER_NOT_COMPLETED: 'Hanya transfer berstatus COMPLETED yang dapat dikoreksi.',
        TRANSFER_CHANGED: 'Transfer telah diubah oleh pengguna lain. Muat ulang data sebelum mencoba lagi.',
        INVALID_TRANSFER_ITEM: 'Item transfer tidak valid.',
        DUPLICATE_PRODUCT: 'Produk yang sama tidak boleh dimasukkan lebih dari satu kali.',
        PRODUCT_NOT_FOUND: 'Produk yang dipilih tidak lagi tersedia.',
        DISCREPANCY_REASON_REQUIRED: 'Alasan selisih wajib diisi jika jumlah diterima lebih sedikit dari jumlah kirim.',
        INSUFFICIENT_STOCK: 'Koreksi ini akan membuat stok tersedia kurang dari jumlah yang sudah dicadangkan atau dipakai.',
        STOCK_QUANTITY_OVERFLOW: 'Jumlah stok setelah koreksi melewati batas yang diizinkan.',
      }
      setError(messages[saveError] ?? saveError)
      if (saveError === 'TRANSFER_CHANGED') void loadReport()
      return
    }
    setEditing(null)
    setMessage('Koreksi transfer tersimpan. Perubahan stok dan riwayat audit telah dicatat.')
    await loadReport()
    window.dispatchEvent(new Event('faminis:data-changed'))
  }

  if (profile.role !== 'MASTER') return <AccessRestricted title="Akses dibatasi" message="Laporan dan koreksi transfer hanya tersedia untuk MASTER." />

  return <section className="module-page transfer-report-page">
    <div className="module-heading"><div><p className="eyebrow">RIWAYAT INVENTARIS</p><h1>Laporan Transfer</h1><p className="subtitle">Seluruh riwayat transfer, termasuk data lama. Koreksi transfer selesai akan menyesuaikan stok dan mencatat alasan.</p></div></div>
    <div className="transfer-report-filters" aria-label="Filter laporan transfer">
      <label>Cari transfer, lokasi, atau produk<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ID, catatan, nama produk..." /></label>
      <label>Lokasi<select value={locationId} onChange={(event) => setLocationId(event.target.value)}><option value="all">Semua lokasi</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
      <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">Semua status</option>{['DRAFT', 'REQUESTED', 'APPROVED', 'SHIPPED', 'RECEIVED', 'COMPLETED', 'REJECTED', 'CANCELLED'].map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
      <label>Dari tanggal<input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label>
      <label>Sampai tanggal<input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label>
    </div>
    {error && <div className="data-error" role="alert">{error}</div>}
    {message && <div className="form-success operation-message" role="status">{message}</div>}
    {loadError && <div className="data-error" role="alert">{loadError} <button className="text-button" type="button" onClick={() => void loadReport()}>Coba lagi</button></div>}
    <div className="panel table-panel">
      <div className="panel-heading"><div><h2>Riwayat transfer</h2><p>{loading ? 'Memuat semua data transfer...' : `${visibleTransfers.length} dari ${transfers.length} transfer`}</p></div><button className="button button-secondary" type="button" onClick={() => void loadReport()} disabled={loading}>Muat ulang</button></div>
      {loading ? <div className="empty-state" role="status">Memuat riwayat transfer lama dan terbaru...</div> : !loadError && <div className="table-wrap">
        <table className="transfer-report-table"><thead><tr><th>Transfer</th><th>Rute</th><th>Produk dan jumlah</th><th>Status</th><th>Tanggal</th><th>Aksi</th></tr></thead>
          <tbody>{visibleTransfers.map((transfer) => {
            const transferItems = itemsByTransfer.get(transfer.id) ?? []
            return <tr key={transfer.id}>
              <td><strong>{transfer.id.replace(/-/g, '').slice(0, 8).toUpperCase()}</strong>{transfer.notes && <small className="table-subline">{transfer.notes}</small>}</td>
              <td>{locationName(transfer.source_location_id)}<span className="transfer-route-separator">ke</span>{locationName(transfer.destination_location_id)}</td>
              <td>{transferItems.length ? <div className="transfer-report-lines">{transferItems.map((item) => {
                const product = productById.get(item.product_id)
                return <div key={item.id}><strong>{product?.name ?? 'Produk tidak ditemukan'}</strong><span>{item.shipped_quantity} {product?.unit ?? 'unit'} dikirim, {item.received_quantity ?? item.shipped_quantity} diterima</span></div>
              })}</div> : <span className="muted-text">Detail produk tidak tersedia</span>}</td>
              <td><span className={`transfer-badge ${transfer.status.toLowerCase()}`}>{transfer.status}</span></td>
              <td>{new Date(transfer.created_at).toLocaleString('id-ID')}</td>
              <td>{transfer.status === 'COMPLETED' ? <button className="text-button" type="button" aria-label={`Edit transfer ${transfer.id.slice(0, 8)}`} disabled={saving} onClick={(event) => startEdit(transfer, event.currentTarget)}>Edit</button> : <span className="muted-text">Tidak tersedia</span>}</td>
            </tr>
          })}</tbody>
        </table>
        {!visibleTransfers.length && <div className="empty-state">Tidak ada transfer yang cocok dengan filter. Kosongkan filter untuk melihat seluruh riwayat.</div>}
      </div>}
    </div>
    {editing && <div className="operation-dialog transfer-edit-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditor() }}>
      <form className="panel operation-form transfer-edit-dialog" ref={editDialogRef} role="dialog" aria-modal="true" aria-labelledby="transfer-edit-title" onSubmit={(event) => void saveEdit(event)} onKeyDown={trapEditorFocus}>
        <div className="panel-heading"><div><h2 id="transfer-edit-title">Koreksi transfer selesai</h2><p>{locationName(editing.transfer.source_location_id)} ke {locationName(editing.transfer.destination_location_id)} · {editing.transfer.id.slice(0, 8).toUpperCase()}</p></div><button className="more-button" type="button" aria-label="Tutup koreksi" disabled={saving} onClick={closeEditor}>×</button></div>
        <p className="transfer-edit-warning">Perubahan jumlah akan menyesuaikan saldo stok di kedua lokasi. Lokasi dan tanggal transfer tetap.</p>
        <div className="transfer-edit-lines">{editing.lines.map((line) => <div className="transfer-edit-line" key={line.key}>
          <label>Produk<select value={line.product_id} onChange={(event) => updateLine(line.key, 'product_id', event.target.value)}>{products.filter((product) => product.active || product.id === line.product_id).map((product) => <option key={product.id} value={product.id}>{product.sku} - {product.name}</option>)}</select></label>
          <label>Dikirim<input type="number" min="1" step="1" value={line.shipped_quantity} onChange={(event) => updateLine(line.key, 'shipped_quantity', event.target.value)} /></label>
          <label>Diterima<input type="number" min="0" step="1" value={line.received_quantity} onChange={(event) => updateLine(line.key, 'received_quantity', event.target.value)} /></label>
          <label>Alasan selisih<input value={line.discrepancy_reason} onChange={(event) => updateLine(line.key, 'discrepancy_reason', event.target.value)} placeholder="Wajib jika jumlah berbeda" /></label>
          <button className="text-button danger" type="button" aria-label={`Hapus ${productById.get(line.product_id)?.name ?? 'item'}`} disabled={saving || editing.lines.length <= 1} onClick={() => setEditing((current) => current ? { ...current, lines: current.lines.filter((entry) => entry.key !== line.key) } : current)}>Hapus item</button>
        </div>)}</div>
        <button className="text-button" type="button" disabled={saving} onClick={addLine}>Tambah produk</button>
        <label>Catatan transfer<textarea value={editing.notes} onChange={(event) => setEditing((current) => current ? { ...current, notes: event.target.value } : current)} /></label>
        <label>Alasan koreksi (wajib)<textarea required value={editing.correctionNote} onChange={(event) => setEditing((current) => current ? { ...current, correctionNote: event.target.value } : current)} placeholder="Jelaskan kesalahan yang dikoreksi" /></label>
        {error && <div className="data-error" role="alert">{error}</div>}
        <div className="transfer-edit-actions"><button className="button button-secondary" type="button" disabled={saving} onClick={closeEditor}>Batal</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan koreksi'}</button></div>
      </form>
    </div>}
  </section>
}

function ReportsView({ data, profile, onDownloadCsv, onDownloadPdf }: { data: DashboardData; profile: Profile; onDownloadCsv: (exportFilter: ReportExportFilter, salesSnapshot: ReportSalesSnapshot) => void; onDownloadPdf: (exportFilter: ReportExportFilter, salesSnapshot: ReportSalesSnapshot) => void }) {
  const isOperationalUser = profile.role !== 'MASTER'
  const canSelectReportLocation = profile.role === 'MASTER' || profile.role === 'OWNER'
  const reportLocations = canSelectReportLocation ? data.locations : data.locations.filter((item) => item.id === profile.location_id)
  const stockReportLocations = data.locations
  const [location, setLocation] = useState(isOperationalUser ? profile.location_id ?? 'all' : 'all')
  const [reportMode, setReportMode] = useState<'penjualan' | 'transfer-masuk' | 'transfer-keluar' | 'stok'>('penjualan')
  const [reportPeriod, setReportPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'custom'>('daily')
  const [reportMonth, setReportMonth] = useState(() => {
    const today = new Date()
    return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`
  })
  const [reportCustomFrom, setReportCustomFrom] = useState('')
  const [reportCustomTo, setReportCustomTo] = useState('')
  const [stockCategory, setStockCategory] = useState('all')
  const [monthlySalesSnapshot, setMonthlySalesSnapshot] = useState<ReportSalesSnapshot | null>(null)
  const [monthlyLoadState, setMonthlyLoadState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [monthlyLoadedMonth, setMonthlyLoadedMonth] = useState('')
  const [monthlyErrorMonth, setMonthlyErrorMonth] = useState('')
  const [monthlyLoadError, setMonthlyLoadError] = useState('')
  const [monthlyRefreshKey, setMonthlyRefreshKey] = useState(0)
  const locationName = (id: string) => data.locations.find((item) => item.id === id)?.name ?? 'Tidak diketahui'
  const now = new Date()
  const periodStart = new Date(now)
  let periodEnd = now
  if (reportPeriod === 'daily') {
    periodStart.setHours(0, 0, 0, 0)
  } else if (reportPeriod === 'weekly') {
    const dayFromMonday = (now.getDay() + 6) % 7
    periodStart.setDate(now.getDate() - dayFromMonday)
    periodStart.setHours(0, 0, 0, 0)
  } else if (reportPeriod === 'monthly') {
    const selectedMonth = new Date(`${reportMonth}-01T00:00:00`)
    if (!Number.isNaN(selectedMonth.getTime())) {
      periodStart.setTime(selectedMonth.getTime())
      periodEnd = new Date(selectedMonth)
      periodEnd.setMonth(periodEnd.getMonth() + 1)
      periodEnd.setMilliseconds(periodEnd.getMilliseconds() - 1)
    }
  } else if (reportCustomFrom && reportCustomTo) {
    periodStart.setTime(new Date(`${reportCustomFrom}T00:00:00`).getTime())
    periodEnd = new Date(`${reportCustomTo}T23:59:59.999`)
  }
  useEffect(() => {
    if (reportPeriod !== 'monthly' || reportMode !== 'penjualan') return
    const client = supabase
    const selectedMonth = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(reportMonth)
    if (!client || !selectedMonth) {
      setMonthlySalesSnapshot(null)
      setMonthlyLoadedMonth('')
      setMonthlyErrorMonth(reportMonth)
      setMonthlyLoadError('Bulan laporan tidak valid atau koneksi laporan tidak tersedia.')
      setMonthlyLoadState('error')
      return
    }
    const activeClient = client
    const start = new Date(Number(selectedMonth[1]), Number(selectedMonth[2]) - 1, 1)
    const end = new Date(start)
    end.setMonth(end.getMonth() + 1)
    let mounted = true
    setMonthlySalesSnapshot(null)
    setMonthlyLoadedMonth('')
    setMonthlyErrorMonth('')
    setMonthlyLoadError('')
    setMonthlyLoadState('loading')
    async function loadMonthlySales() {
      try {
        const transactionResult = await fetchAllPages((from, to) => activeClient
          .from('transactions')
          .select('id, invoice_no, location_id, grand_total, created_at, cancelled_at, sale_type, payments(method)')
          .gte('created_at', start.toISOString())
          .lt('created_at', end.toISOString())
          .order('created_at', { ascending: false })
          .order('id')
          .range(from, to))
        if (transactionResult.error) throw new Error(transactionResult.error.message)
        const transactions = (transactionResult.data ?? []).map((transaction) => {
          const payment = Array.isArray(transaction.payments) ? transaction.payments[0] : transaction.payments
          return { ...transaction, payment_method: payment?.method ?? null }
        })
        const transactionItems: DashboardData['transactionItems'] = []
        for (let offset = 0; offset < transactions.length; offset += 100) {
          const transactionIds = transactions.slice(offset, offset + 100).map((transaction) => transaction.id)
          const itemResult = await fetchAllPages((from, to) => activeClient
            .from('transaction_items')
            .select('transaction_id, product_id, quantity')
            .in('transaction_id', transactionIds)
            .order('transaction_id')
            .range(from, to))
          if (itemResult.error) throw new Error(itemResult.error.message)
          transactionItems.push(...(itemResult.data ?? []))
        }
        if (!mounted) return
        setMonthlySalesSnapshot({ transactions, transactionItems })
        setMonthlyLoadedMonth(reportMonth)
        setMonthlyLoadState('ready')
      } catch {
        if (!mounted) return
        setMonthlyErrorMonth(reportMonth)
        setMonthlyLoadError('Laporan bulan ini gagal dimuat. Periksa koneksi, lalu coba lagi.')
        setMonthlyLoadState('error')
      }
    }
    void loadMonthlySales()
    return () => { mounted = false }
  }, [reportPeriod, reportMode, reportMonth, monthlyRefreshKey])
  const isInReportPeriod = (createdAt: string) => reportPeriod === 'custom' && (!reportCustomFrom || !reportCustomTo) ? false : new Date(createdAt) >= periodStart && new Date(createdAt) <= periodEnd
  const formatReportDate = (date: Date) => date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
  const selectedMonthLabel = periodStart.toLocaleDateString('id-ID', { month: 'long', year: 'numeric' })
  const reportPeriodLabel = reportPeriod === 'custom'
    ? reportCustomFrom && reportCustomTo
      ? `Custom: ${formatReportDate(new Date(`${reportCustomFrom}T00:00:00`))} - ${formatReportDate(new Date(`${reportCustomTo}T00:00:00`))}`
      : 'Custom (tanggal belum lengkap)'
    : reportPeriod === 'monthly'
      ? `Bulanan: ${selectedMonthLabel}`
      : `${{ daily: 'Harian', weekly: 'Mingguan' }[reportPeriod]}: ${formatReportDate(periodStart)}${reportPeriod === 'daily' ? '' : ` - ${formatReportDate(periodEnd)}`}`
  const hasValidExportPeriod = reportPeriod === 'monthly'
    ? /^(\d{4})-(0[1-9]|1[0-2])$/.test(reportMonth)
    : reportPeriod !== 'custom' || Boolean(reportCustomFrom && reportCustomTo)
  const reportPdfFilter: ReportExportFilter = {
    periodLabel: reportPeriodLabel,
    startTime: hasValidExportPeriod ? periodStart.getTime() : null,
    endTime: hasValidExportPeriod ? periodEnd.getTime() : null,
    locationIds: location === 'all' ? data.locations.map((item) => item.id) : [location],
    hasValidPeriod: hasValidExportPeriod,
  }
  const paymentMethodLabel = (method: string | null | undefined) => ({ CASH: 'Tunai', QRIS: 'QRIS', TRANSFER: 'Transfer', DEBIT: 'Debit', CREDIT: 'Kredit' }[method ?? ''] ?? 'Tidak diketahui')
  const salesSnapshot = reportPeriod === 'monthly'
    ? monthlySalesSnapshot
    : { transactions: data.transactions, transactionItems: data.transactionItems }
  const reportTransactions = salesSnapshot?.transactions ?? []
  const reportTransactionItems = salesSnapshot?.transactionItems ?? []
  const saleTypeLabels: Record<NonNullable<DashboardData['transactions'][number]['sale_type']>, string> = {
    ECER: 'Ecer',
    GROSIR: 'Grosir',
    TIKTOK: 'TikTok',
    SHOPEE: 'Shopee',
  }
  const transactions = reportTransactions.filter((item) => !item.cancelled_at && (location === 'all' || item.location_id === location) && isInReportPeriod(item.created_at)).map((item) => ({ ...item, invoice_no: `${item.invoice_no} · ${saleTypeLabels[item.sale_type ?? 'ECER']} · ${paymentMethodLabel(item.payment_method)}` }))
  const transactionIds = new Set(transactions.map((transaction) => transaction.id))
  const reportItemsByTransaction = new Map<string, DashboardData['transactionItems']>()
  for (const item of reportTransactionItems) {
    const items = reportItemsByTransaction.get(item.transaction_id) ?? []
    items.push(item)
    reportItemsByTransaction.set(item.transaction_id, items)
  }
  const revenue = transactions.reduce((sum, item) => sum + Number(item.grand_total), 0)
  const productName = (productId: string) => data.products.find((product) => product.id === productId)?.name ?? 'Produk'
  const soldQuantityByProduct = new Map<string, number>()
  for (const item of reportTransactionItems) {
    if (!transactionIds.has(item.transaction_id)) continue
    soldQuantityByProduct.set(item.product_id, (soldQuantityByProduct.get(item.product_id) ?? 0) + Number(item.quantity))
  }
  const bestSellingProduct = [...soldQuantityByProduct.entries()].sort((left, right) => right[1] - left[1])[0]
  const bestSellingProductName = bestSellingProduct ? productName(bestSellingProduct[0]) : 'Belum ada data'
  const bestSellingProductChange = bestSellingProduct ? `${formatNumber(bestSellingProduct[1])} unit terjual` : 'Belum ada penjualan'
  useEffect(() => {
    if (reportMode !== 'penjualan') return
    const cards = document.querySelector<HTMLElement>('.module-page .report-cards')
    if (!cards || cards.querySelector('.report-best-selling-card')) return
    const card = document.createElement('article')
    card.className = 'metric-card report-best-selling-card'
    card.innerHTML = `<div class="metric-icon orange"><span aria-hidden="true">TOP</span></div><p>Produk terlaris</p><strong></strong><span class="metric-change">${bestSellingProductChange}</span>`
    const value = card.querySelector('strong')
    if (value) value.textContent = bestSellingProductName
    cards.append(card)
    return () => card.remove()
  }, [bestSellingProductChange, bestSellingProductName, reportMode])
  const reportModes: Array<{ key: 'penjualan' | 'transfer-masuk' | 'transfer-keluar' | 'stok'; label: string }> = isOperationalUser ? [
    { key: 'penjualan', label: 'Penjualan' },
    { key: 'stok', label: 'Stok' },
  ] : []
  const stockCategories = [{ id: 'all', name: 'Semua' }, { id: 'MKN', name: 'Mukena' }, { id: 'SRG', name: 'Sarung' }, { id: 'SJD', name: 'Sajadah' }, { id: 'DST', name: 'Daster' }, { id: 'BSW', name: 'Busana Wanita' }, { id: 'BSP', name: 'Busana Pria' }]
  const renderReportModeTabs = () => isOperationalUser && <><div className="report-mode-tabs">{reportModes.map((mode) => <button key={mode.key} type="button" className={`report-mode-tab ${reportMode === mode.key ? 'active' : ''}`} onClick={() => setReportMode(mode.key)}>{mode.label}</button>)}</div>{reportMode === 'stok' && <div className="category-pills report-stock-categories" aria-label="Filter kategori stok">{stockCategories.map((category) => <button key={category.id} type="button" className={`category-pill ${stockCategory === category.id ? 'active' : ''}`} onClick={() => setStockCategory(category.id)}>{category.name}</button>)}</div>}</>
  const scopedLocation = location === 'all' ? profile.location_id : location
  const transferDetailText = (transferId: string) => data.transferItems.filter((item) => item.transfer_id === transferId).map((item) => `${productName(item.product_id)} x${item.shipped_quantity}`).join(', ') || 'Detail produk belum tersedia'
  const modeTransfers = data.transfers.filter((transfer) => {
    const matchesLocation = !scopedLocation || transfer.source_location_id === scopedLocation || transfer.destination_location_id === scopedLocation
    const matchesMode = reportMode === 'transfer-masuk' ? transfer.destination_location_id === profile.location_id : transfer.source_location_id === profile.location_id
    return matchesLocation && matchesMode && isInReportPeriod(transfer.created_at)
  }).map((transfer) => ({ ...transfer, status: `${transfer.status} · ${transferDetailText(transfer.id)}` }))
  const stockByLocationAndProduct = new Map(data.stock.map((stock) => [`${stock.location_id}:${stock.product_id}`, Number(stock.quantity)]))
  const selectedStockLocations = location === 'all'
    ? stockReportLocations
    : stockReportLocations.filter((item) => item.id === location)
  const modeStock = selectedStockLocations.flatMap((stockLocation) => data.products
    .filter((product) => product.active && (stockCategory === 'all' || (product.sku ?? '').toUpperCase().startsWith(`${stockCategory}-`)))
    .map((product) => ({
      product_id: product.id,
      location_id: stockLocation.id,
      quantity: stockByLocationAndProduct.get(`${stockLocation.id}:${product.id}`) ?? 0,
      product,
    })))
  const selectedLocationStock = data.stock.filter((stock) => location === 'all' || stock.location_id === location)
  const stockSkuCount = data.products.filter((product) => product.active).length
  const stockTotalQuantity = selectedLocationStock.reduce((sum, stock) => sum + Number(stock.quantity), 0)
  useEffect(() => {
    if (reportMode !== 'stok') return
    const panel = document.querySelector<HTMLElement>('.reports-page .table-panel')
    const parent = panel?.parentElement
    if (!panel || !parent || parent.querySelector('.stock-report-cards')) return
    const cards = document.createElement('div')
    cards.className = 'report-cards stock-report-cards'
    cards.innerHTML = `<article class="metric-card"><div class="metric-icon brown"><span aria-hidden="true">SKU</span></div><p>Jumlah SKU</p><strong>${formatNumber(stockSkuCount)}</strong><span class="metric-change">Lokasi terpilih</span></article><article class="metric-card"><div class="metric-icon green"><span aria-hidden="true">QTY</span></div><p>Total stok</p><strong>${formatNumber(stockTotalQuantity)}</strong><span class="metric-change">Semua stok dijumlahkan</span></article>`
    parent.insertBefore(cards, panel)
    return () => cards.remove()
  }, [reportMode, stockSkuCount, stockTotalQuantity])
  const renderStockLocationFilter = () => reportMode === 'stok' && <label className="report-stock-location-filter"><span>Lokasi stok</span><select value={location} onChange={(event) => setLocation(event.target.value)}><option value="all">Semua lokasi</option>{stockReportLocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
  const renderReportPeriodFilter = () => {
    if (reportMode === 'stok') return renderStockLocationFilter()
    return <div className="report-period-filter"><label><span>{isOperationalUser ? 'Periode penjualan' : 'Periode laporan'}</span><select value={reportPeriod} onChange={(event) => setReportPeriod(event.target.value as typeof reportPeriod)}><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option><option value="custom">Custom tanggal</option></select></label>{reportPeriod === 'monthly' && <label><span>Bulan laporan</span><input aria-label="Bulan laporan" type="month" max={`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`} value={reportMonth} onChange={(event) => setReportMonth(event.target.value)} /></label>}{reportPeriod === 'custom' && <><label><span>Dari</span><input type="date" value={reportCustomFrom} onChange={(event) => setReportCustomFrom(event.target.value)} /></label><label><span>Sampai</span><input type="date" value={reportCustomTo} onChange={(event) => setReportCustomTo(event.target.value)} /></label></>}</div>
  }
  if (isOperationalUser && reportMode !== 'penjualan') {
    const isStockReport = reportMode === 'stok'
    const title = isStockReport ? 'Laporan stok' : reportMode === 'transfer-masuk' ? 'Transfer masuk' : 'Transfer keluar'
    return <section className="module-page reports-page"><div className="module-heading"><div><p className="eyebrow">REPORTS</p><h1>{title}</h1><p className="subtitle">Data operasional sesuai lokasi Anda.</p></div>{renderReportPeriodFilter()}</div>{renderReportModeTabs()}<div className="panel table-panel"><div className="panel-heading"><div><h2>{isStockReport ? 'Stok per lokasi' : title}</h2><p>{isStockReport ? `${modeStock.length} baris stok` : `${modeTransfers.length} transfer tercatat`}</p></div></div><div className="table-wrap">{isStockReport ? <table><thead><tr><th>Produk</th><th>Lokasi</th><th>Jumlah</th><th>Status</th></tr></thead><tbody>{modeStock.map((stock) => <tr key={`${stock.location_id}:${stock.product_id}`}><td><strong>{productName(stock.product_id)}</strong></td><td>{locationName(stock.location_id)}</td><td>{formatNumber(Number(stock.quantity))}</td><td><span className={Number(stock.quantity) <= 5 ? 'status negative' : 'status positive'}>{Number(stock.quantity) <= 5 ? 'Menipis' : 'Aman'}</span></td></tr>)}</tbody></table> : <table><thead><tr><th>Transfer</th><th>Dari</th><th>Ke</th><th>Status</th><th>Tanggal</th></tr></thead><tbody>{modeTransfers.map((transfer) => <tr key={transfer.id}><td><strong>{transfer.id.replace(/-/g, '').slice(0, 8).toUpperCase()}</strong></td><td>{locationName(transfer.source_location_id)}</td><td>{locationName(transfer.destination_location_id)}</td><td><span className="transfer-badge">{transfer.status}</span></td><td>{new Date(transfer.created_at).toLocaleString('id-ID')}</td></tr>)}</tbody></table>}{(isStockReport ? !modeStock.length : !modeTransfers.length) && <div className="empty-state">Belum ada data untuk mode laporan ini.</div>}</div></div></section>
  }
  const monthlySalesReady = reportMode === 'penjualan' && reportPeriod === 'monthly' && monthlyLoadState === 'ready' && monthlyLoadedMonth === reportMonth
  const monthlySalesLoading = reportMode === 'penjualan' && reportPeriod === 'monthly' && !monthlySalesReady && monthlyErrorMonth !== reportMonth
  const monthlySalesError = reportMode === 'penjualan' && reportPeriod === 'monthly' && monthlyErrorMonth === reportMonth
  const exportDisabled = (reportPeriod === 'monthly' && !monthlySalesReady) || !hasValidExportPeriod
  const exportSnapshot = salesSnapshot ?? { transactions: [], transactionItems: [] }
  return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">REPORTS</p><h1>{isOperationalUser ? 'Laporan operasional' : 'Sales report'}</h1><p className="subtitle">{isOperationalUser ? 'Data yang relevan sesuai lokasi dan peran Anda.' : 'Data langsung dari transaksi Supabase.'}</p></div><div className="reports-actions" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>{renderReportPeriodFilter()}<label className="pos-location">Location<select value={location} onChange={(event) => setLocation(event.target.value)} disabled={!canSelectReportLocation}>{canSelectReportLocation && <option value="all">Semua lokasi</option>}{reportLocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><button className="button button-secondary" type="button" disabled={exportDisabled} onClick={() => onDownloadCsv(reportPdfFilter, exportSnapshot)}><ArrowDownToLine size={16} /> CSV</button><button className="button button-secondary" type="button" disabled={exportDisabled} onClick={() => onDownloadPdf(reportPdfFilter, exportSnapshot)}><ArrowDownToLine size={16} /> PDF</button></div></div>{isOperationalUser && <div className="report-mode-tabs">{reportModes.map((mode) => <button key={mode.key} type="button" className={`report-mode-tab ${reportMode === mode.key ? 'active' : ''}`} onClick={() => setReportMode(mode.key)}>{mode.label}</button>)}</div>}{monthlySalesLoading && <div className="empty-state" role="status">Memuat laporan {selectedMonthLabel}...</div>}{monthlySalesError && <div className="data-error" role="alert">{monthlyLoadError} <button type="button" className="text-button" onClick={() => setMonthlyRefreshKey((current) => current + 1)}>Coba lagi</button></div>}<div className="report-cards"><MetricCard label="Omzet" value={monthlySalesLoading ? 'Memuat...' : formatCurrency(revenue)} change={reportPeriod === 'monthly' ? selectedMonthLabel : 'Periode dipilih'} tone="brown" icon={CircleDollarSign} /><MetricCard label="Transaksi" value={monthlySalesLoading ? 'Memuat...' : formatNumber(transactions.length)} change={reportPeriod === 'monthly' ? selectedMonthLabel : 'Periode dipilih'} tone="green" icon={ShoppingCart} /></div><div className="panel table-panel"><div className="panel-heading"><div><h2>Sales transactions</h2><p>{monthlySalesLoading ? 'Memuat transaksi...' : `${transactions.length} transaksi`}</p></div></div><div className="table-wrap"><table><thead><tr><th>Invoice</th><th>Produk & Qty</th><th>Location</th><th>Total</th><th>Created</th></tr></thead><tbody>{!monthlySalesLoading && !monthlySalesError && transactions.map((item) => { const details = reportItemsByTransaction.get(item.id) ?? []; return <tr key={item.id}><td><strong>{item.invoice_no}</strong></td><td>{!details.length ? <span className="muted-text">—</span> : <div className="invoice-detail-list">{details.map((entry) => <span key={`${item.id}-${entry.product_id}`} className="invoice-detail-item"><span className="invoice-detail-name">{productName(entry.product_id)}</span><span className="invoice-detail-qty">Qty {entry.quantity}</span></span>)}</div>}</td><td>{locationName(item.location_id)}</td><td><strong>{formatCurrency(Number(item.grand_total))}</strong></td><td>{new Date(item.created_at).toLocaleString('id-ID')}</td></tr> })}</tbody></table>{!monthlySalesLoading && !monthlySalesError && !transactions.length && <div className="empty-state">{reportPeriod === 'monthly' ? `Belum ada transaksi pada ${selectedMonthLabel}.` : 'Belum ada transaksi untuk filter ini.'}</div>}</div></div><SalesHistoryPanel profile={profile} locations={reportLocations} locationId={location} products={data.products} /></section>
}

function SalesHistoryPanel({ profile, locations, locationId, products }: { profile: Profile; locations: LocationOption[]; locationId: string; products: DashboardData['products'] }) {
  const pageSize = 25
  const canEdit = profile.role === 'MASTER'
  const [rows, setRows] = useState<SaleHistoryRecord[]>([])
  const [totalRows, setTotalRows] = useState(0)
  const [page, setPage] = useState(0)
  const [query, setQuery] = useState('')
  const [loadedRequestKey, setLoadedRequestKey] = useState('')
  const [loadError, setLoadError] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [editingSale, setEditingSale] = useState<SaleHistoryRecord | null>(null)
  const [editItems, setEditItems] = useState<EditableSaleItem[]>([])
  const [editProducts, setEditProducts] = useState<SaleEditProduct[]>([])
  const [productsLoading, setProductsLoading] = useState(false)
  const [productsError, setProductsError] = useState('')
  const [productRefreshKey, setProductRefreshKey] = useState(0)
  const [editMethod, setEditMethod] = useState<PaymentMethod>('CASH')
  const [editPaidAmount, setEditPaidAmount] = useState('')
  const [editTransactionDate, setEditTransactionDate] = useState('')
  const [editError, setEditError] = useState('')
  const [editConflict, setEditConflict] = useState(false)
  const [saving, setSaving] = useState(false)
  const [cancellingSaleId, setCancellingSaleId] = useState<string | null>(null)
  const [cancelError, setCancelError] = useState('')
  const [message, setMessage] = useState('')
  const editTriggerRef = useRef<HTMLButtonElement | null>(null)
  const historySearchRef = useRef<HTMLInputElement | null>(null)
  const editDialogRef = useRef<HTMLFormElement | null>(null)
  const client = supabase
  const requestKey = JSON.stringify([locationId, page, query, refreshKey])
  const loading = Boolean(client) && loadedRequestKey !== requestKey

  const closeEditor = useCallback(() => {
    if (saving) return
    setEditingSale(null)
    window.requestAnimationFrame(() => editTriggerRef.current?.focus())
  }, [saving])

  useEffect(() => {
    if (!client) return
    const activeClient = client
    let mounted = true
    async function loadHistory() {
      let request = activeClient.from('transactions')
        .select('id, invoice_no, location_id, edited_at, cancelled_at, subtotal, discount, grand_total, created_at, transaction_items(product_id, quantity, unit_price, products(name, sku, active)), payments(method, paid_amount, change_amount)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
      if (locationId !== 'all') request = request.eq('location_id', locationId)
      if (query.trim()) request = request.ilike('invoice_no', `%${query.trim()}%`)
      try {
        const { data, error, count } = await request.range(page * pageSize, (page + 1) * pageSize - 1)
        if (!mounted) return
        if (error) {
          setLoadError(`Riwayat transaksi gagal dimuat: ${error.message}`)
          setRows([])
          setTotalRows(0)
        } else if (page > 0 && page * pageSize >= (count ?? 0)) {
          setTotalRows(count ?? 0)
          setPage(0)
        } else {
          setRows((data ?? []) as unknown as SaleHistoryRecord[])
          setTotalRows(count ?? 0)
          setLoadError('')
        }
      } catch (error) {
        if (!mounted) return
        setLoadError(`Riwayat transaksi gagal dimuat: ${error instanceof Error ? error.message : 'koneksi gagal.'}`)
        setRows([])
        setTotalRows(0)
      } finally {
        if (mounted) setLoadedRequestKey(requestKey)
      }
    }
    void loadHistory()
    return () => { mounted = false }
  }, [client, locationId, page, query, refreshKey, requestKey])

  useEffect(() => {
    if (!editingSale || !client) return
    const activeClient = client
    let mounted = true
    async function loadProducts() {
      try {
        const result = await fetchAllPages((from, to) => activeClient
          .from('products')
          .select('id, sku, name, unit, active')
          .eq('active', true)
          .order('name')
          .order('id')
          .range(from, to))
        if (!mounted) return
        if (result.error) setProductsError(`Daftar produk gagal dimuat: ${result.error.message}`)
        else setEditProducts(result.data ?? [])
      } catch (error) {
        if (mounted) setProductsError(`Daftar produk gagal dimuat: ${error instanceof Error ? error.message : 'koneksi gagal.'}`)
      } finally {
        if (mounted) setProductsLoading(false)
      }
    }
    void loadProducts()
    return () => { mounted = false }
  }, [client, editingSale, productRefreshKey])

  useEffect(() => {
    if (!editingSale) return
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const focusFrame = window.requestAnimationFrame(() => {
      const firstField = editDialogRef.current?.querySelector<HTMLElement>('.sale-edit-line select, .sale-edit-line input, .sale-edit-payment select, .sale-edit-payment input')
      if (firstField) firstField.focus()
      else editDialogRef.current?.querySelector<HTMLElement>('button:not([disabled])')?.focus()
    })
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.body.style.overflow = previousOverflow
    }
  }, [editingSale])

  useEffect(() => {
    if (!editingSale) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) closeEditor()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [closeEditor, editingSale, saving])

  const editSubtotalCents = editItems.reduce((sum, item) => sum + (Number(item.quantity) || 0) * Math.round((Number(item.unit_price) || 0) * 100), 0)
  const editSubtotal = editSubtotalCents / 100
  const editTotalCents = Math.max(0, editSubtotalCents - Math.round(Number(editingSale?.discount ?? 0) * 100))
  const editTotal = editTotalCents / 100
  const editPaidNumber = Math.round(Number(editPaidAmount) * 100) / 100
  const editChange = Math.max(0, Math.round(editPaidNumber * 100) - editTotalCents) / 100
  const paymentFor = (sale: SaleHistoryRecord) => Array.isArray(sale.payments) ? sale.payments[0] : sale.payments
  const historyProductName = (productId: string) => products.find((product) => product.id === productId)?.name ?? 'Produk tidak ditemukan'
  const visibleLoadError = client ? loadError : 'Koneksi Supabase belum tersedia, riwayat transaksi tidak dapat dimuat.'

  function openEditor(sale: SaleHistoryRecord, trigger: HTMLButtonElement) {
    if (!canEdit) return
    const payment = paymentFor(sale)
    if (!payment) {
      setLoadError(`Pembayaran untuk ${sale.invoice_no} tidak ditemukan, transaksi tidak dapat diedit.`)
      return
    }
    editTriggerRef.current = trigger
    setEditingSale(sale)
    setEditItems(sale.transaction_items.map((item, index) => ({
      key: `${sale.id}-${index}`,
      product_id: item.product_id,
      product_name: item.products?.name ?? historyProductName(item.product_id),
      product_active: item.products?.active ?? false,
      quantity: String(item.quantity),
      unit_price: String(item.unit_price),
    })))
    setEditProducts([])
    setEditMethod(payment.method)
    setEditPaidAmount(String(payment.paid_amount))
    setEditTransactionDate(getLocalDateInputValue(sale.created_at))
    setEditError('')
    setEditConflict(false)
    setProductsLoading(Boolean(client))
    setProductsError('')
    setMessage('')
  }

  function trapDialogFocus(event: ReactKeyboardEvent<HTMLFormElement>) {
    if (event.key !== 'Tab') return
    const dialog = event.currentTarget
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])'))
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (!first || !last) return
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  function addEditItem() {
    const product = editProducts.find((candidate) => !editItems.some((item) => item.product_id === candidate.id))
    if (!product) return
    setEditItems((current) => [...current, {
      key: crypto.randomUUID(),
      product_id: product.id,
      product_name: product.name,
      product_active: product.active,
      quantity: '1',
      unit_price: '',
    }])
  }

  async function saveSaleEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client || !editingSale || !canEdit) return
    const normalizedItems = editItems.map((item) => ({
      product_id: item.product_id,
      quantity: Number(item.quantity),
      unit_price: Math.round(Number(item.unit_price) * 100) / 100,
    }))
    if (!normalizedItems.length || normalizedItems.some((item) => !item.product_id || !Number.isInteger(item.quantity) || item.quantity <= 0 || !Number.isFinite(item.unit_price) || item.unit_price <= 0)) {
      setEditError('Pastikan setiap item memiliki produk, jumlah bulat di atas 0, dan harga di atas 0.')
      return
    }
    if (new Set(normalizedItems.map((item) => item.product_id)).size !== normalizedItems.length) {
      setEditError('Produk yang sama tidak boleh dimasukkan lebih dari satu kali.')
      return
    }
    if (!Number.isFinite(editPaidNumber) || editPaidNumber < editTotal) {
      setEditError('Jumlah uang diterima tidak boleh kurang dari total transaksi.')
      return
    }
    const updatedCreatedAt = getCreatedAtForLocalDate(editingSale.created_at, editTransactionDate)
    if (!updatedCreatedAt) {
      setEditError('Pilih tanggal transaksi yang valid.')
      return
    }
    setSaving(true)
    setEditError('')
    let rpcError: string | null = null
    try {
      const { error } = await client.rpc('edit_sale_with_date', {
        p_transaction_id: editingSale.id,
        p_expected_edited_at: editingSale.edited_at,
        p_items: normalizedItems,
        p_method: editMethod,
        p_paid_amount: editPaidNumber,
        p_created_at: updatedCreatedAt,
      })
      rpcError = error?.message ?? null
    } catch (error) {
      rpcError = error instanceof Error ? error.message : 'Koneksi gagal saat menyimpan transaksi.'
    } finally {
      setSaving(false)
    }
    if (rpcError) {
      setEditConflict(rpcError.includes('TRANSACTION_CHANGED'))
      const knownErrors: Record<string, string> = {
        INSUFFICIENT_STOCK: 'Stok tidak mencukupi untuk perubahan jumlah atau produk ini.',
        INSUFFICIENT_PAYMENT: 'Jumlah pembayaran kurang dari total transaksi.',
        INVALID_TRANSACTION_DATE: 'Pilih tanggal transaksi yang valid.',
        PERMISSION_DENIED: 'Akun ini tidak memiliki izin untuk mengedit transaksi. Hanya MASTER yang dapat melakukan koreksi.',
        TRANSACTION_NOT_FOUND: 'Transaksi tidak ditemukan. Muat ulang riwayat lalu coba lagi.',
        PAYMENT_NOT_FOUND: 'Data pembayaran transaksi tidak ditemukan, perubahan tidak disimpan.',
        PRODUCT_NOT_ACTIVE: 'Produk pengganti sudah tidak aktif.',
        DUPLICATE_PRODUCT: 'Produk yang sama tidak boleh dimasukkan lebih dari satu kali.',
        TRANSACTION_CHANGED: 'Transaksi ini telah diedit pengguna lain. Muat ulang riwayat dan periksa data terbarunya.',
      }
      const knownError = Object.entries(knownErrors).find(([code]) => rpcError.includes(code))?.[1]
      setEditError(knownError ?? `Transaksi gagal disimpan: ${rpcError}`)
      return
    }
    setMessage(`Transaksi ${editingSale.invoice_no} berhasil diperbarui.`)
    setEditingSale(null)
    setLoadError('')
    setRefreshKey((current) => current + 1)
    window.dispatchEvent(new Event('faminis:data-changed'))
    window.requestAnimationFrame(() => editTriggerRef.current?.focus())
  }

  async function cancelSale(sale: SaleHistoryRecord) {
    if (!client || !canEdit || sale.cancelled_at || cancellingSaleId) return
    if (!window.confirm(`Batalkan transaksi ${sale.invoice_no}? Stok produk akan dikembalikan ke lokasi transaksi.`)) return

    setCancellingSaleId(sale.id)
    setCancelError('')
    setMessage('')
    let rpcError: string | null = null
    try {
      const { error } = await client.rpc('cancel_sale', { p_transaction_id: sale.id })
      rpcError = error?.message ?? null
    } catch (error) {
      rpcError = error instanceof Error ? error.message : 'Koneksi gagal saat membatalkan transaksi.'
    } finally {
      setCancellingSaleId(null)
    }

    if (rpcError) {
      const knownErrors: Record<string, string> = {
        PERMISSION_DENIED: 'Hanya MASTER yang dapat membatalkan transaksi.',
        TRANSACTION_NOT_FOUND: 'Transaksi tidak ditemukan. Muat ulang riwayat lalu coba lagi.',
        SALE_ALREADY_CANCELLED: 'Transaksi ini sudah dibatalkan oleh pengguna lain.',
        TRANSACTION_ITEMS_NOT_FOUND: 'Rincian produk transaksi tidak tersedia, stok tidak dapat dikembalikan.',
        TRANSACTION_CANCELLED: 'Transaksi yang sudah dibatalkan tidak dapat diedit.',
        STOCK_QUANTITY_OVERFLOW: 'Jumlah stok melewati batas yang dapat disimpan. Transaksi tidak dibatalkan.',
      }
      const knownError = Object.entries(knownErrors).find(([code]) => rpcError.includes(code))?.[1]
      setCancelError(knownError ?? `Transaksi gagal dibatalkan: ${rpcError}`)
      return
    }

    setMessage(`Transaksi ${sale.invoice_no} dibatalkan. Stok sudah dikembalikan.`)
    historySearchRef.current?.focus()
    setRefreshKey((current) => current + 1)
    window.dispatchEvent(new Event('faminis:data-changed'))
  }

  const pageCount = Math.ceil(totalRows / pageSize)
  const availableProducts = editProducts.filter((product) => !editItems.some((item) => item.product_id === product.id))
  const editPaymentOptions: Array<{ value: PaymentMethod; label: string }> = [
    { value: 'CASH', label: 'Tunai' },
    { value: 'QRIS', label: 'QRIS' },
    { value: 'TRANSFER', label: 'Transfer' },
    { value: 'DEBIT', label: 'Debit' },
    { value: 'CREDIT', label: 'Kredit' },
  ]

  return <>
    <div className="panel table-panel sale-history-panel">
      <div className="panel-heading">
        <div><h2>Riwayat transaksi</h2><p>Semua transaksi, termasuk catatan lama. Cari nomor invoice bila perlu.</p></div>
        <label className="sale-history-search">Cari invoice<input ref={historySearchRef} type="search" value={query} onChange={(event) => { setLoadError(''); setQuery(event.target.value); setPage(0) }} placeholder="Nomor invoice" /></label>
      </div>
      {message && <div className="form-success operation-message" role="status">{message}</div>}
      {cancelError && <div className="data-error" role="alert">{cancelError}</div>}
      {visibleLoadError && <div className="data-error" role="alert">{visibleLoadError}{client && <button className="text-button" type="button" onClick={() => { setLoadError(''); setRefreshKey((current) => current + 1) }}>Coba lagi</button>}</div>}
      {loading ? <div className="empty-state" role="status">Memuat riwayat transaksi...</div> : <div className="table-wrap sale-history-table-wrap">
        <table className="sale-history-table">
          <thead><tr><th>Invoice</th><th>Produk dan jumlah</th><th>Lokasi</th><th>Total</th><th>Tanggal</th><th>Status</th>{canEdit && <th>Aksi</th>}</tr></thead>
          <tbody>{rows.map((sale) => {
            const payment = paymentFor(sale)
            return <tr key={sale.id}>
              <td data-label="Invoice"><strong>{sale.invoice_no}</strong></td>
              <td data-label="Produk dan jumlah"><div className="invoice-detail-list">{sale.transaction_items.map((item) => <span key={`${sale.id}-${item.product_id}`} className="invoice-detail-item"><span className="invoice-detail-name">{item.products?.name ?? historyProductName(item.product_id)}</span><span className="invoice-detail-qty">Qty {item.quantity}</span></span>)}{!sale.transaction_items.length && <span className="muted-text">Detail item tidak tersedia</span>}</div></td>
              <td data-label="Lokasi">{locations.find((location) => location.id === sale.location_id)?.name ?? 'Tidak diketahui'}</td>
              <td data-label="Total"><strong>{formatCurrency(Number(sale.grand_total))}</strong>{payment && <small className="table-subline">{payment.method === 'CASH' ? 'Tunai' : payment.method} · Dibayar {formatCurrency(Number(payment.paid_amount))}</small>}</td>
              <td data-label="Tanggal">{new Date(sale.created_at).toLocaleString('id-ID')}</td>
              <td data-label="Status"><span className={`status ${sale.cancelled_at ? 'negative' : 'positive'}`}>{sale.cancelled_at ? 'Dibatalkan' : 'Selesai'}</span></td>
              {canEdit && <td data-label="Aksi">{sale.cancelled_at ? <span className="muted-text">Tidak ada tindakan</span> : <div className="sale-history-actions"><button type="button" className="text-button" disabled={!payment || Boolean(cancellingSaleId)} title={!payment ? 'Data pembayaran transaksi tidak ditemukan.' : undefined} onClick={(event) => openEditor(sale, event.currentTarget)}>Edit transaksi</button><button type="button" className="text-button danger" disabled={Boolean(cancellingSaleId)} onClick={() => void cancelSale(sale)}>{cancellingSaleId === sale.id ? 'Membatalkan...' : 'Batalkan'}</button></div>}</td>}
            </tr>
          })}</tbody>
        </table>
        {!rows.length && !visibleLoadError && <div className="empty-state">{query.trim() ? 'Tidak ada invoice yang cocok dengan pencarian.' : 'Belum ada transaksi di lokasi ini.'}</div>}
      </div>}
      {pageCount > 1 && <nav className="sale-history-pagination" aria-label="Halaman riwayat transaksi"><span>{page * pageSize + 1}-{Math.min((page + 1) * pageSize, totalRows)} dari {formatNumber(totalRows)} transaksi</span><div><button type="button" className="button button-secondary" disabled={page === 0 || loading} onClick={() => setPage((current) => current - 1)}>Sebelumnya</button><button type="button" className="button button-secondary" disabled={page + 1 >= pageCount || loading} onClick={() => setPage((current) => current + 1)}>Berikutnya</button></div></nav>}
    </div>
    {editingSale && canEdit && <div className="operation-dialog sale-edit-backdrop" role="presentation"><form ref={editDialogRef} className="panel operation-form sale-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="sale-edit-title" onKeyDown={trapDialogFocus} onSubmit={(event) => void saveSaleEdit(event)}>
      <div className="panel-heading"><div><h2 id="sale-edit-title">Edit transaksi</h2><p>{editingSale.invoice_no}</p></div><button type="button" className="more-button sale-edit-close" aria-label="Tutup editor" disabled={saving} onClick={closeEditor}>×</button></div>
      <div className="sale-edit-lines">
        {editItems.map((item) => {
          const choices = editProducts.filter((product) => product.id === item.product_id || !editItems.some((other) => other.key !== item.key && other.product_id === product.id))
          return <div className="sale-edit-line" key={item.key}>
            <label>Produk<select aria-label="Produk transaksi" value={item.product_id} onChange={(event) => setEditItems((current) => current.map((line) => line.key === item.key ? { ...line, product_id: event.target.value, product_name: editProducts.find((product) => product.id === event.target.value)?.name ?? line.product_name, product_active: true } : line))}><option value={item.product_id}>{item.product_name}{!item.product_active ? ' (nonaktif)' : ''}</option>{choices.filter((product) => product.id !== item.product_id).map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</select></label>
            <label>Jumlah<input aria-label="Jumlah produk" type="number" min="1" step="1" value={item.quantity} onChange={(event) => setEditItems((current) => current.map((line) => line.key === item.key ? { ...line, quantity: event.target.value } : line))} /></label>
            <label>Harga satuan<input aria-label="Harga satuan" type="number" min="0.01" step="0.01" value={item.unit_price} onChange={(event) => setEditItems((current) => current.map((line) => line.key === item.key ? { ...line, unit_price: event.target.value } : line))} /></label>
            <strong className="sale-edit-line-total">{formatCurrency((Number(item.quantity) || 0) * Math.round((Number(item.unit_price) || 0) * 100) / 100)}</strong>
            <button type="button" className="text-button danger" aria-label={`Hapus ${item.product_name || 'produk'} dari transaksi`} onClick={() => setEditItems((current) => current.filter((line) => line.key !== item.key))}>Hapus</button>
          </div>
        })}
        {productsError && <div className="sale-edit-product-error"><p className="form-error" role="alert">{productsError}</p><button type="button" className="button button-secondary" onClick={() => { setProductsError(''); setProductsLoading(true); setProductRefreshKey((current) => current + 1) }}>Coba muat produk lagi</button></div>}
        <button type="button" className="button button-secondary sale-edit-add" disabled={productsLoading || !availableProducts.length} onClick={addEditItem}>{productsLoading ? 'Memuat produk...' : availableProducts.length ? 'Tambah produk' : 'Tidak ada produk aktif lain'}</button>
      </div>
      <div className="sale-edit-payment">
        <label className="sale-edit-date">Tanggal transaksi<input type="date" required value={editTransactionDate} onChange={(event) => setEditTransactionDate(event.target.value)} /></label>
        <div className="sale-edit-totals"><span>Subtotal baru<strong>{formatCurrency(editSubtotal)}</strong></span><span>Diskon tetap<strong>{formatCurrency(Number(editingSale.discount))}</strong></span><span>Total transaksi<strong>{formatCurrency(editTotal)}</strong></span><span>Kembalian<strong>{formatCurrency(editChange)}</strong></span></div>
        <div className="two-col">
          <label>Metode pembayaran<select value={editMethod} onChange={(event) => setEditMethod(event.target.value as PaymentMethod)}>{editPaymentOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
          <label>Uang diterima<input type="number" min={editTotal} step="0.01" value={editPaidAmount} onChange={(event) => setEditPaidAmount(event.target.value)} /></label>
        </div>
        <p className="sale-edit-note">Tanggal baru akan digunakan pada laporan transaksi. Jam transaksi tetap mengikuti waktu semula. Stok dan kembalian dihitung ulang saat perubahan disimpan.</p>
      </div>
      {editError && <p className="form-error" role="alert">{editError}</p>}
      {editConflict && <button type="button" className="button button-secondary sale-edit-reload" onClick={() => { closeEditor(); setRefreshKey((current) => current + 1) }}>Tutup dan muat data terbaru</button>}
      <div className="inline-actions sale-edit-actions"><button type="button" className="button button-secondary" disabled={saving} onClick={closeEditor}>Batal</button><button type="submit" className="button button-primary" disabled={saving || !editItems.length}>{saving ? 'Menyimpan...' : 'Simpan perubahan'}</button></div>
    </form></div>}
  </>
}

function PurchasesView({ profile, locations }: { profile: Profile; locations: Array<{ id: string; name: string }> }) {
  const [locationId, setLocationId] = useState(profile.location_id ?? locations[0]?.id ?? '')
  const [supplier, setSupplier] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [productId, setProductId] = useState('')
  const [selectedCategoryId, setSelectedCategoryId] = useState('all')
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [products, setProducts] = useState<ProductRecord[]>([])
  const [productsLoading, setProductsLoading] = useState(true)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const client = supabase
  const canPurchase = profile.role === 'MASTER' || profile.role === 'WAREHOUSE'
  const purchaseLocations = profile.role === 'MASTER' ? locations : locations.filter((location) => location.id === profile.location_id)

  useEffect(() => {
    if (!client) return
    let mounted = true
    setProductsLoading(true)
    void Promise.all([
      client.from('categories').select('id, name, active').eq('active', true).order('name'),
      client.from('products').select('id, sku, name, unit, variant, active, category_id').eq('active', true).order('name'),
    ]).then(([categoryResult, productResult]) => {
      if (!mounted) return
      if (categoryResult.error || productResult.error) setError('Produk dan kategori tidak dapat dimuat dari Supabase.')
      else {
        setCategories(getApprovedCategoryList((categoryResult.data ?? []) as CategoryRecord[]))
        setProducts((productResult.data ?? []) as ProductRecord[])
        setError('')
      }
      setProductsLoading(false)
    })
    return () => { mounted = false }
  }, [client])
  useEffect(() => { if (!locationId && locations[0]?.id) setLocationId(locations[0].id) }, [locationId, locations])
  const visibleProducts = products.filter((product) => selectedCategoryId === 'all' || getProductCategoryId(product, categories) === selectedCategoryId)

  async function savePurchase() {
    if (!client || !canPurchase) return
    if (!supplier.trim() || !productId || Number(quantity) <= 0) { setError('Supplier, produk, dan quantity wajib diisi.'); return }
    setLoading(true); setError(''); setMessage('')
    const { error: rpcError } = await client.rpc('record_purchase', { p_location_id: locationId, p_supplier: supplier.trim(), p_items: [{ product_id: productId, quantity: Number(quantity) }] })
    setLoading(false)
    if (rpcError) { setError('Purchase gagal disimpan. Pastikan role Anda WAREHOUSE atau MASTER.'); return }
    setMessage('Purchase berhasil disimpan dan stok bertambah.'); setSupplier(''); setProductId(''); setQuantity('1')
  }
  if (!canPurchase) return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">PURCHASES</p><h1>Akses terbatas</h1><p className="subtitle">Hanya MASTER dan WAREHOUSE yang dapat mencatat penerimaan barang.</p></div></div></section>
  return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">PURCHASES</p><h1>Receive stock</h1><p className="subtitle">Catat barang masuk melalui transaksi database atomic.</p></div><label className="pos-location">Location<select value={locationId} onChange={(event) => setLocationId(event.target.value)} disabled={profile.role !== 'MASTER'}>{purchaseLocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div><div className="panel purchase-form"><label>Supplier<input value={supplier} onChange={(event) => setSupplier(event.target.value)} placeholder="Nama supplier" /></label><label>Kategori<select value={selectedCategoryId} onChange={(event) => { setSelectedCategoryId(event.target.value); setProductId('') }} disabled={productsLoading}><option value="all">Semua kategori</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label><label>Product<select value={productId} onChange={(event) => setProductId(event.target.value)} disabled={productsLoading || !visibleProducts.length}><option value="">{productsLoading ? 'Memuat produk...' : visibleProducts.length ? 'Pilih produk' : 'Tidak ada produk'}</option>{visibleProducts.map((product) => <option key={product.id} value={product.id}>{product.sku} - {product.name}</option>)}</select></label><label>Quantity<input type="number" min="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}<button className="button button-primary" onClick={() => void savePurchase()} disabled={loading || productsLoading}>{loading ? 'Saving...' : 'Save purchase'}</button></div></section>
}

type CustomerRecord = {
  id: string
  full_name: string
  segment: string
  phone: string | null
  email: string | null
  address: string | null
  status: string
  notes: string | null
  active: boolean
  created_at?: string
}

type TeamMemberRecord = {
  id: string
  full_name: string
  role: Profile['role']
  location_id: string | null
  active: boolean
}

const DEFAULT_SETTINGS = {
  low_stock_threshold: '5',
  default_unit: 'pcs',
  currency: 'IDR',
  store_address: 'Jl. Raya Barokah No. 12',
} as const

function CustomersView({ profile }: { profile: Profile }) {
  const client = supabase
  const canManageCustomers = profile.role === 'MASTER' || profile.role === 'WAREHOUSE'
  const [customers, setCustomers] = useState<Array<CustomerRecord>>([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(false)
  const [form, setForm] = useState({ id: '', full_name: '', segment: 'Retail', phone: '', email: '', address: '', status: 'Aktif', notes: '', active: true })

  const loadCustomers = useCallback(async () => {
    if (!client) return
    const { data, error: fetchError } = await client.from('customers').select('id, full_name, segment, phone, email, address, status, notes, active, created_at').order('full_name')
    if (fetchError) setError(`Data pelanggan tidak dapat dibaca: ${fetchError.message}`)
    else setCustomers((data ?? []) as Array<CustomerRecord>)
  }, [client])

  useEffect(() => {
    void loadCustomers()
  }, [loadCustomers])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client || !canManageCustomers) return
    if (!form.full_name.trim()) {
      setError('Nama pelanggan wajib diisi.')
      return
    }

    setLoading(true)
    setError('')
    setMessage('')

    const payload = {
      full_name: form.full_name.trim(),
      segment: form.segment,
      phone: form.phone.trim() || null,
      email: form.email.trim() || null,
      address: form.address.trim() || null,
      status: form.status,
      notes: form.notes.trim() || null,
      active: form.active,
      created_by: profile.id,
      updated_at: new Date().toISOString(),
    }

    const request = form.id
      ? client.from('customers').update(payload).eq('id', form.id)
      : client.from('customers').insert(payload)

    const { error: saveError } = await request
    setLoading(false)

    if (saveError) {
      setError(`Data pelanggan gagal disimpan: ${saveError.message}`)
      return
    }

    setMessage(form.id ? 'Data pelanggan berhasil diperbarui.' : 'Pelanggan baru berhasil ditambahkan.')
    setForm({ id: '', full_name: '', segment: 'Retail', phone: '', email: '', address: '', status: 'Aktif', notes: '', active: true })
    void loadCustomers()
  }

  async function handleDelete(id: string) {
    if (!client || !canManageCustomers) return
    const { error: deleteError } = await client.from('customers').delete().eq('id', id)
    if (deleteError) {
      setError(`Pelanggan gagal dihapus: ${deleteError.message}`)
      return
    }
    setMessage('Pelanggan berhasil dihapus.')
    void loadCustomers()
  }

  return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">CUSTOMERS</p><h1>Pelanggan</h1><p className="subtitle">Kelola daftar pelanggan dari Supabase.</p></div></div>{canManageCustomers ? <div className="panel"><div className="panel-heading"><div><h2>{form.id ? 'Edit pelanggan' : 'Tambah pelanggan baru'}</h2><p>Hanya MASTER atau WAREHOUSE yang dapat mengelola data pelanggan.</p></div></div><form className="customer-form" onSubmit={handleSubmit}><div className="two-col"><label>Nama lengkap<input value={form.full_name} onChange={(event) => setForm((current) => ({ ...current, full_name: event.target.value }))} placeholder="Nama pelanggan" /></label><label>Segmen<select value={form.segment} onChange={(event) => setForm((current) => ({ ...current, segment: event.target.value }))}><option value="Retail">Retail</option><option value="Reseller">Reseller</option><option value="B2B">B2B</option><option value="UMKM">UMKM</option></select></label></div><div className="two-col"><label>Telepon<input value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} placeholder="08xxxxxxxxxx" /></label><label>Status<select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}><option value="Aktif">Aktif</option><option value="Potensial">Potensial</option><option value="VIP">VIP</option><option value="Nonaktif">Nonaktif</option></select></label></div><div className="two-col"><label>Email<input type="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} placeholder="nama@email.com" /></label><label>Alamat<textarea rows={2} value={form.address} onChange={(event) => setForm((current) => ({ ...current, address: event.target.value }))} placeholder="Alamat lengkap pelanggan" /></label></div><label>Catatan<textarea rows={3} value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Catatan pelanggan, preferensi, atau histori transaksi" /></label><div className="toggle-row"><span>Status aktif</span><button type="button" className={`toggle-control ${form.active ? 'enabled' : 'disabled'}`} onClick={() => setForm((current) => ({ ...current, active: !current.active }))}><span className="toggle-thumb" /></button></div>{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}<div className="inline-actions"><button className="button button-primary" type="submit" disabled={loading}>{loading ? 'Menyimpan...' : form.id ? 'Simpan perubahan' : 'Tambah pelanggan'}</button>{form.id && <button type="button" className="button button-secondary" onClick={() => setForm({ id: '', full_name: '', segment: 'Retail', phone: '', email: '', address: '', status: 'Aktif', notes: '', active: true })}>Batal</button>}</div></form></div> : <div className="panel"><div className="panel-heading"><div><h2>Mode baca</h2><p>Hanya MASTER atau WAREHOUSE yang dapat mengedit pelanggan.</p></div></div></div>}<div className="panel table-panel"><div className="panel-heading"><div><h2>Daftar pelanggan</h2><p>{customers.length} pelanggan terdaftar</p></div></div><div className="table-wrap"><table><thead><tr><th>Nama</th><th>Segmen</th><th>Alamat</th><th>Kontak</th><th>Status</th>{canManageCustomers && <th>Aksi</th>}</tr></thead><tbody>{customers.map((customer) => <tr key={customer.id}><td><strong>{customer.full_name}</strong>{customer.notes && <div className="muted-text">{customer.notes}</div>}</td><td>{customer.segment}</td><td>{customer.address ?? '-'}</td><td>{customer.phone ?? '-'}<br />{customer.email ?? '-'}</td><td><span className={`status ${customer.active ? 'positive' : 'negative'}`}><i></i>{customer.status || (customer.active ? 'Aktif' : 'Nonaktif')}</span></td>{canManageCustomers && <td><div className="inline-actions compact"><button type="button" className="text-button" onClick={() => setForm({ id: customer.id, full_name: customer.full_name, segment: customer.segment, phone: customer.phone ?? '', email: customer.email ?? '', address: customer.address ?? '', status: customer.status || 'Aktif', notes: customer.notes ?? '', active: customer.active })}>Edit</button><button type="button" className="text-button danger" onClick={() => void handleDelete(customer.id)}>Hapus</button></div></td>}</tr>)}</tbody></table></div></div></section>
}

function TeamAccessView({ profile, locations }: { profile: Profile; locations: LocationOption[] }) {
  const client = supabase
  const canManageTeam = profile.role === 'MASTER'
  const [members, setMembers] = useState<Array<TeamMemberRecord>>([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  const loadMembers = useCallback(async () => {
    if (!client) return
    const { data, error: fetchError } = await client.from('profiles').select('id, full_name, role, location_id, active').order('full_name')
    if (fetchError) setError(`Data akses tim tidak dapat dibaca: ${fetchError.message}`)
    else setMembers((data ?? []) as Array<TeamMemberRecord>)
  }, [client])

  useEffect(() => {
    void loadMembers()
  }, [loadMembers])

  async function updateMember(member: TeamMemberRecord) {
    if (!client || !canManageTeam) return
    const { error: updateError } = await client.from('profiles').update({
      full_name: member.full_name.trim(),
      role: member.role,
      location_id: member.location_id || null,
      active: member.active,
      updated_at: new Date().toISOString(),
    }).eq('id', member.id)

    if (updateError) {
      setError(`Perubahan akses tim gagal disimpan: ${updateError.message}`)
      return
    }

    setMessage('Perubahan akses tim berhasil disimpan.')
    void loadMembers()
  }

  function updateMemberRole(memberId: string, role: Profile['role']) {
    setMembers((current) => current.map((item) => {
      if (item.id !== memberId) return item
      const locationIsWarehouse = locations.some((location) => location.id === item.location_id && location.kind === 'WAREHOUSE')
      return { ...item, role, location_id: role === 'WAREHOUSE' && !locationIsWarehouse ? null : item.location_id }
    }))
  }

  return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">TEAM ACCESS</p><h1>Akses tim</h1><p className="subtitle">Kelola role, lokasi, dan status pengguna dari Supabase.</p></div></div>{!canManageTeam ? <div className="panel"><div className="panel-heading"><div><h2>Mode baca</h2><p>Hanya MASTER yang dapat mengedit akses tim.</p></div></div></div> : null}{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}<div className="panel table-panel"><div className="panel-heading"><div><h2>Daftar akses</h2><p>{members.length} anggota</p></div></div><div className="table-wrap"><table><thead><tr><th>Nama</th><th>Role</th><th>Lokasi</th><th>Status</th>{canManageTeam && <th>Aksi</th>}</tr></thead><tbody>{members.map((member) => <tr key={member.id}><td><strong>{member.full_name}</strong></td><td>{canManageTeam ? <select value={member.role} onChange={(event) => updateMemberRole(member.id, event.target.value as Profile['role'])}><option value="MASTER">MASTER</option><option value="OWNER">OWNER</option><option value="WAREHOUSE">WAREHOUSE</option><option value="LIVE">LIVE</option><option value="RUKO">RUKO</option></select> : member.role}</td><td>{canManageTeam ? <select value={member.location_id ?? ''} onChange={(event) => setMembers((current) => current.map((item) => item.id === member.id ? { ...item, location_id: event.target.value || null } : item))}><option value="">{member.role === 'WAREHOUSE' ? 'Pilih gudang' : 'Semua lokasi'}</option>{locations.filter((location) => member.role !== 'WAREHOUSE' || location.kind === 'WAREHOUSE').map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select> : (locations.find((location) => location.id === member.location_id)?.name ?? 'Semua lokasi')}</td><td>{canManageTeam ? <div className="toggle-row compact"><button type="button" className={`toggle-control ${member.active ? 'enabled' : 'disabled'}`} onClick={() => setMembers((current) => current.map((item) => item.id === member.id ? { ...item, active: !item.active } : item))}><span className="toggle-thumb" /></button><span>{member.active ? 'Aktif' : 'Nonaktif'}</span></div> : (member.active ? 'Aktif' : 'Nonaktif')}</td>{canManageTeam && <td><button type="button" className="button button-primary" onClick={() => void updateMember(member)}>Simpan</button></td>}</tr>)}</tbody></table></div></div></section>
}

function SettingsView({ profile }: { profile: Profile }) {
  const client = supabase
  const canManageSettings = profile.role === 'MASTER'
  const [form, setForm] = useState<Record<string, string>>(DEFAULT_SETTINGS)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const loadSettings = useCallback(async () => {
    if (!client) return
    const { data, error: fetchError } = await client.from('settings').select('key, value')
    if (fetchError) {
      setError(`Pengaturan tidak dapat dibaca: ${fetchError.message}`)
      return
    }

    const next: Record<string, string> = { ...DEFAULT_SETTINGS }
    for (const row of data ?? []) {
      const key = String((row as { key?: string }).key ?? '')
      if (!key) continue
      const value = row.value
      if (typeof value === 'number' || typeof value === 'string') next[key] = String(value)
    }
    setForm(next)
  }, [client])

  useEffect(() => {
    void loadSettings()
  }, [loadSettings])

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!client || !canManageSettings) return

    setLoading(true)
    setError('')
    setMessage('')

    try {
      const tasks = Object.entries(form).map(([key, value]) => {
        const payload: { key: string; value: string | number; updated_at?: string; updated_by?: string } = {
          key,
          value: key === 'low_stock_threshold' ? Number(value || 0) : value,
          updated_at: new Date().toISOString(),
          updated_by: profile.id,
        }
        return client.from('settings').upsert(payload, { onConflict: 'key' })
      })

      const results = await Promise.all(tasks)
      const saveErrors = results.filter((result) => result.error)
      if (saveErrors.length > 0) {
        throw new Error(saveErrors[0].error?.message ?? 'Gagal menyimpan pengaturan.')
      }

      setMessage('Pengaturan toko berhasil disimpan.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Pengaturan gagal disimpan.')
    } finally {
      setLoading(false)
    }
  }

  return <section className="module-page"><div className="module-heading"><div><p className="eyebrow">SETTINGS</p><h1>Pengaturan</h1><p className="subtitle">Konfigurasi dasar operasional toko.</p></div></div>{!canManageSettings ? <div className="panel"><div className="panel-heading"><div><h2>Mode baca</h2><p>Hanya MASTER yang dapat mengubah pengaturan.</p></div></div></div> : null}<div className="panel"><div className="panel-heading"><div><h2>Konfigurasi toko</h2><p>{canManageSettings ? 'Ubah pengaturan operasional toko.' : 'Lihat konfigurasi yang berlaku saat ini.'}</p></div></div>{canManageSettings ? <form onSubmit={handleSave} className="settings-form"><div className="two-col"><label>Low stock threshold<input type="number" min="0" value={form.low_stock_threshold ?? '5'} onChange={(event) => setForm((current) => ({ ...current, low_stock_threshold: event.target.value }))} /></label><label>Currency<input value={form.currency ?? 'IDR'} onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value }))} /></label></div><div className="two-col"><label>Default unit<input value={form.default_unit ?? 'pcs'} onChange={(event) => setForm((current) => ({ ...current, default_unit: event.target.value }))} /></label><label>Alamat toko<input value={form.store_address ?? 'Jl. Raya Barokah No. 12'} onChange={(event) => setForm((current) => ({ ...current, store_address: event.target.value }))} /></label></div>{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}<button className="button button-primary" type="submit" disabled={loading}>{loading ? 'Menyimpan...' : 'Simpan pengaturan'}</button></form> : <div className="table-wrap"><table><thead><tr><th>Pengaturan</th><th>Nilai</th></tr></thead><tbody>{Object.entries(form).map(([key, value]) => <tr key={key}><td>{key === 'low_stock_threshold' ? 'Low stock threshold' : key === 'default_unit' ? 'Default unit' : key === 'currency' ? 'Currency' : 'Alamat toko'}</td><td><strong>{value}</strong></td></tr>)}</tbody></table></div>}</div></section>
}

function MetricCard({ label, value, change, tone, icon: Icon }: { label: string; value: string; change: string; tone: string; icon: typeof CircleDollarSign }) {
  return <article className="metric-card"><div className={`metric-icon ${tone}`}><Icon size={19} /></div><p>{label}</p><strong>{value}</strong><span className={`metric-change ${tone === 'red' ? 'attention' : ''}`}>{tone !== 'red' && <ArrowUpRight size={13} />}{change}</span></article>
}

function LocationBar({ name, value, percent, color }: { name: string; value: string; percent: string; color: string }) {
  return <div className="location-bar"><div><span>{name}</span><strong>{value}</strong></div><div className="progress"><i className={color} style={{ width: percent }}></i></div></div>
}

export default App
