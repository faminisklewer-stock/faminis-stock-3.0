import { Component, useCallback, useEffect, useRef, useState } from 'react'
import type { ErrorInfo, FormEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import {
  ArrowDownToLine,
  BookOpen,
  Boxes,
  Camera,
  ClipboardPenLine,
  ClipboardList,
  Grid2X2,
  LayoutDashboard,
  MapPin,
  Package,
  PackagePlus,
  PencilLine,
  ReceiptText,
  Plus,
  Search,
  Settings,
  ScrollText,
  ShoppingCart,
  Tags,
  Truck,
  UserRound,
  Users,
} from 'lucide-react'
import './App.css'
import { supabase } from './lib/supabase'
import type { Profile } from './lib/supabase'
import { DATA_CHANGED_EVENT, STORE_NAME, storageKeys } from './lib/brand'
import {
  fetchAllPages,
  getProductCategoryId,
  isValidSku,
  sortCategories,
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
import { OverviewView } from './components/OverviewView'
import { AddMemberForm, CredentialNotice } from './components/AddMemberForm'
import type { Credentials } from './components/AddMemberForm'
import { ROLE_LABELS } from './lib/roles'
import { ACCEPTED_IMAGE_TYPES, uploadProductImage, useProductImageUrls } from './lib/productImages'
import { ProductThumb } from './components/ProductThumb'
import { BrandLogo, LogoMark, Sidebar, Topbar } from './components/ShellParts'
import type { NavGroup, NotificationRecord } from './components/ShellParts'
import { GuideView } from './components/GuideView'
import { MarketplaceSettings } from './components/MarketplaceSettings'
import { PurchaseReportView } from './components/PurchaseReportView'
import { fetchMarketplaces, hasMarketplaceSupport, useMarketplaceSupport } from './lib/marketplaces'
import { fetchPurchaseLines, lineNominal } from './lib/purchases'
import type { PurchaseLine } from './lib/purchases'
import type { MarketplaceRecord } from './lib/marketplaces'
import { FormDialog } from './components/Dialog'
import { ProductPicker } from './components/ProductPicker'
import { AnswerRequestDialog, RequestTransferDialog } from './components/TransferRequest'
import { requestErrorText } from './lib/transferRequests'
import { downloadReportCsv, downloadReportPdf, reportFileStem } from './lib/reportExport'
import type { ReportDocument, ReportSection, ReportStat as ReportStatData } from './lib/reportExport'
import { MasterAdjustmentsView, MasterAuditLogsView, MasterCategoriesView, MasterLocationsView, MasterOpeningStocksView } from './components/MasterAdminViews'

const masterNavGroups: NavGroup[] = [
  { label: 'Menu', items: [
    { label: 'Ringkasan', icon: LayoutDashboard },
    { label: 'Kasir', icon: ShoppingCart },
    { label: 'Produk', icon: Package },
    { label: 'Kategori', icon: Tags },
    { label: 'Stok', icon: Boxes },
    { label: 'Stok Awal', icon: PackagePlus },
    { label: 'Stok Opname', icon: ClipboardPenLine },
    { label: 'Transfer', icon: Truck },
    { label: 'Pembelian', icon: ClipboardList },
  ] },
  { label: 'Laporan', items: [
    { label: 'Laporan Penjualan', icon: Grid2X2 },
    { label: 'Laporan Pembelian', icon: ReceiptText },
    { label: 'Laporan Transfer', icon: ArrowDownToLine },
    { label: 'Audit Log', icon: ScrollText },
  ] },
  { label: 'Pengaturan', items: [
    { label: 'Lokasi', icon: MapPin },
    { label: 'Pelanggan', icon: Users },
    { label: 'Akses tim', icon: UserRound },
    { label: 'Pengaturan', icon: Settings },
  ] },
  { label: 'Bantuan', items: [{ label: 'Panduan', icon: BookOpen }] },
]
const ownerNavGroups: NavGroup[] = [
  { label: 'Menu', items: [{ label: 'Laporan', icon: Grid2X2 }] },
  { label: 'Bantuan', items: [{ label: 'Panduan', icon: BookOpen }] },
]
const operationalNavGroups: NavGroup[] = [{ label: 'Menu', items: [
  { label: 'Kasir', icon: ShoppingCart },
  { label: 'Transfer', icon: Truck },
  { label: 'Laporan', icon: Grid2X2 },
] }, { label: 'Bantuan', items: [{ label: 'Panduan', icon: BookOpen }] }]
const MASTER_MOBILE_PRIMARY = ['Ringkasan', 'Kasir', 'Stok', 'Transfer']

function getNavGroups(profile: Pick<Profile, 'role'>) {
  return profile.role === 'MASTER' ? masterNavGroups : profile.role === 'OWNER' ? ownerNavGroups : operationalNavGroups
}

type SignInResult = { profile: Profile } | { error: string }

async function loadAccount(client: NonNullable<typeof supabase>, userId: string): Promise<SignInResult> {
  const { data, error } = await client.from('profiles').select('id, full_name, role, location_id, active').eq('id', userId).maybeSingle()
  if (error) return { error: `Profil tidak dapat dibaca: ${error.message}` }
  if (!data) return { error: 'Login berhasil, tetapi profil pengguna belum dibuat. Hubungi Master.' }
  if (!data.active) return { error: 'Akun tidak aktif. Hubungi Master.' }
  return { profile: data as Profile }
}

function getInitialActiveMenu(profile: Profile) {
  const defaultMenu = profile.role === 'MASTER' ? 'Ringkasan' : profile.role === 'OWNER' ? 'Laporan' : 'Kasir'
  const availableMenus = getNavGroups(profile).flatMap((group) => group.items.map((item) => item.label))
  try {
    const savedMenu = window.localStorage.getItem(storageKeys.lastMenu(profile.id))
    return savedMenu && availableMenus.includes(savedMenu) ? savedMenu : defaultMenu
  } catch {
    return defaultMenu
  }
}

type DashboardData = {
  transactions: Array<{ id: string; invoice_no: string; location_id: string; grand_total: number; created_at: string; cancelled_at?: string | null; sale_type?: SaleType; marketplace_id?: string | null; payment_method?: 'CASH' | 'QRIS' | 'TRANSFER' | 'DEBIT' | 'CREDIT' | null }>
  transactionItems: Array<{ transaction_id: string; product_id: string; quantity: number }>
  products: Array<{ id: string; name: string; sku?: string; category_id?: string | null; active: boolean; image_path?: string | null }>
  stock: Array<{ product_id: string; location_id: string; quantity: number }>
  movements: Array<{ id: string; movement_type: string; quantity: number; location_id: string; created_at: string }>
  locations: LocationOption[]
  transfers: Array<{ id: string; source_location_id: string; destination_location_id: string; status: string; notes: string | null; created_at: string; requested_by: string | null }>
  transferItems: Array<{ id: string; transfer_id: string; product_id: string; shipped_quantity: number; received_quantity: number | null; discrepancy_reason: string | null }>
  purchases: Array<{ id: string; supplier_name: string | null; location_id: string; received_at: string; created_by: string | null }>
  purchaseItems: Array<{ id: string; receipt_id: string; product_id: string; quantity: number; purchase_cost: number | null }>
  lowStockThreshold: number
  marketplaces: MarketplaceRecord[]
}

type ReportSalesSnapshot = Pick<DashboardData, 'transactions' | 'transactionItems'>
type SummaryPeriod = 'daily' | 'weekly' | 'monthly'
type ReportExportFilter = { periodLabel: string; startTime: number | null; endTime: number | null; locationIds: string[]; hasValidPeriod: boolean }
type PaymentMethod = 'CASH' | 'QRIS' | 'TRANSFER' | 'DEBIT' | 'CREDIT'
type SaleType = 'ECER' | 'GROSIR' | 'MARKETPLACE' | 'FREE_SAMPLE' | 'TIKTOK' | 'SHOPEE'
type StockStatus = 'empty' | 'low' | 'safe'
const STOCK_STATUS_LABELS: Record<StockStatus, string> = { empty: 'Habis', low: 'Stok menipis', safe: 'Aman' }
function stockStatus(quantity: number, threshold: number): StockStatus {
  return quantity <= 0 ? 'empty' : quantity <= threshold ? 'low' : 'safe'
}
const TRANSFER_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draf',
  REQUESTED: 'Diminta',
  APPROVED: 'Disetujui',
  SHIPPED: 'Dikirim',
  RECEIVED: 'Diterima',
  COMPLETED: 'Selesai',
  REJECTED: 'Ditolak',
  CANCELLED: 'Dibatalkan',
}
const MOVEMENT_LABELS: Record<string, string> = {
  PURCHASE: 'Pembelian',
  SALE: 'Penjualan',
  TRANSFER_OUT: 'Transfer keluar',
  TRANSFER_IN: 'Transfer masuk',
  ADJUSTMENT: 'Koreksi stok',
  RETURN: 'Retur',
}
function transferStatusLabel(status: string) {
  return TRANSFER_STATUS_LABELS[status] ?? status
}
const SALE_TYPE_LABELS: Record<SaleType, string> = { ECER: 'Ecer', GROSIR: 'Grosir', MARKETPLACE: 'Marketplace', FREE_SAMPLE: 'Free sample', TIKTOK: 'TikTok', SHOPEE: 'Shopee' }
// "Marketplace · Shopee", "Free sample · TikTok": the marketplace name follows the sale type when there is one.
function saleTypeLabel(saleType: SaleType | null | undefined, marketplaceId: string | null | undefined, marketplaces: MarketplaceRecord[]) {
  // Sales recorded before the marketplace list keep their old type; show them under the same name.
  if (saleType === 'TIKTOK' || saleType === 'SHOPEE') return `Marketplace · ${SALE_TYPE_LABELS[saleType]}`
  const base = SALE_TYPE_LABELS[saleType ?? 'ECER'] ?? 'Ecer'
  const marketplace = marketplaceId ? marketplaces.find((item) => item.id === marketplaceId)?.name : undefined
  return marketplace ? `${base} · ${marketplace}` : base
}
const PAYMENT_METHOD_LABELS: Record<string, string> = { CASH: 'Tunai', QRIS: 'QRIS', TRANSFER: 'Transfer bank', DEBIT: 'Kartu debit', CREDIT: 'Kartu kredit' }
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
  sale_type?: SaleType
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
    if (registration?.showNotification) await registration.showNotification(title, { body: message, icon: '/icons/faminis-192.png', tag: 'faminis-transfer' })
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
      return <div className="auth-state"><div className="login-card"><BrandLogo className="login-brand" /><h1>Kasir perlu dimuat ulang.</h1><p className="subtitle">Data produk tidak dapat ditampilkan. Muat ulang halaman lalu coba lagi.</p><button className="button button-primary" type="button" onClick={() => window.location.reload()}>Muat ulang</button></div></div>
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

const SALE_COLUMNS = 'id, invoice_no, location_id, grand_total, created_at, cancelled_at, sale_type, marketplace_id, payments(method)'
// Without marketplace_id, for a database that has not received migration 0037.
async function saleColumns() {
  return (await hasMarketplaceSupport() ? SALE_COLUMNS : SALE_COLUMNS.replace(' marketplace_id,', '')) as typeof SALE_COLUMNS
}

// Every sale in the range with its lines, page by page, so report totals never stop at the API row limit.
async function fetchSalesSnapshot(client: NonNullable<typeof supabase>, from: string, to: string): Promise<ReportSalesSnapshot> {
  const columns = await saleColumns()
  const transactionResult = await fetchAllPages((first, last) => client
    .from('transactions')
    .select(columns)
    .gte('created_at', from)
    .lte('created_at', to)
    .order('created_at', { ascending: false })
    .order('id')
    .range(first, last))
  if (transactionResult.error) throw new Error(transactionResult.error.message)
  const transactions = (transactionResult.data ?? []).map((transaction) => {
    const payment = Array.isArray(transaction.payments) ? transaction.payments[0] : transaction.payments
    return { ...transaction, payment_method: payment?.method ?? null }
  })
  const transactionItems: DashboardData['transactionItems'] = []
  for (let offset = 0; offset < transactions.length; offset += 100) {
    const transactionIds = transactions.slice(offset, offset + 100).map((transaction) => transaction.id)
    const itemResult = await fetchAllPages((first, last) => client
      .from('transaction_items')
      .select('id, transaction_id, product_id, quantity')
      .in('transaction_id', transactionIds)
      .order('id')
      .range(first, last))
    if (itemResult.error) throw new Error(itemResult.error.message)
    transactionItems.push(...(itemResult.data ?? []))
  }
  return { transactions, transactionItems }
}

function App() {
  const [sessionReady, setSessionReady] = useState(!supabase)
    const [session, setSession] = useState<{ user: { id: string; email?: string } } | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [profileError, setProfileError] = useState('')

  const applyAccount = useCallback((result: SignInResult) => {
    if ('error' in result) setProfileError(result.error)
    else setProfile(result.profile)
  }, [])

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
        const result = await loadAccount(client, data.session.user.id)
        if (mounted) applyAccount(result)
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
  }, [applyAccount])

  if (!sessionReady) return <div className="auth-state"><LogoMark size={56} /><p>Memeriksa sesi login...</p></div>
  const client = supabase
  if (!client) return <ConfigurationState />
  if (!session || !profile) return profileError
    ? <ProfileErrorScreen message={profileError} onRetry={() => { window.location.reload() }} onLogout={() => { void client.auth.signOut() }} />
    : <LoginScreen onLogin={async (nextSession) => {
      setSession(nextSession)
      applyAccount(await loadAccount(client, nextSession.user.id))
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
    if (authError || !data.session) setError('Gagal masuk. Periksa email dan kata sandi Anda.')
    else onLogin({ user: { id: data.session.user.id, email: data.session.user.email } })
    setLoading(false)
  }

  return <div className="auth-state"><div className="login-card"><BrandLogo className="login-brand" /><h1>Selamat datang.</h1><p className="subtitle">Masuk untuk mengelola operasional toko dengan aman.</p><form onSubmit={submit}><label>Email<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required /></label><label>Kata sandi<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required /></label>{error && <p className="form-error">{error}</p>}<button className="button button-primary login-submit" disabled={loading}>{loading ? 'Sedang masuk...' : 'Masuk'}</button></form></div></div>
}

function ProfileErrorScreen({ message, onRetry, onLogout }: { message: string; onRetry: () => void; onLogout: () => void }) {
  return <div className="auth-state"><div className="login-card"><BrandLogo className="login-brand" /><h1>Profil belum siap.</h1><p className="subtitle">{message}</p><div className="profile-help"><code>public.profiles</code> harus memiliki row dengan <code>id</code> yang sama dengan user Supabase.</div><div className="login-actions"><button className="button button-primary" onClick={onRetry}>Coba lagi</button><button className="button button-secondary" onClick={onLogout}>Keluar</button></div></div></div>
}


function ConfigurationState() {
  return <div className="auth-state"><div className="login-card"><BrandLogo className="login-brand" /><h1>Hubungkan Supabase.</h1><p className="subtitle">Tambahkan VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY ke .env.local, lalu jalankan ulang server.</p></div></div>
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
      window.localStorage.setItem(storageKeys.lastMenu(profile.id), active)
    } catch {
      return
    }
  }, [active, profile.id])
  const [location, setLocation] = useState('all')
  const summaryPeriodRange = getSummaryPeriodRange(summaryPeriod)
  const summaryPeriodStart = summaryPeriodRange.start.toISOString()
  const summaryPeriodEnd = summaryPeriodRange.end.toISOString()
  const summaryPeriodLast = new Date(summaryPeriodRange.end.getTime() - 1).toISOString()
  const navGroups = getNavGroups(profile)
  const allNavItems = navGroups.flatMap((group) => group.items)
  const mobilePrimaryItems = isMasterUser ? allNavItems.filter((item) => MASTER_MOBILE_PRIMARY.includes(item.label)) : allNavItems
  const mobileMoreItems = isMasterUser ? allNavItems.filter((item) => !MASTER_MOBILE_PRIMARY.includes(item.label)) : []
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
    marketplaces: [],
  })
  const [dashboardState, setDashboardState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [summarySales, setSummarySales] = useState<ReportSalesSnapshot>({ transactions: [], transactionItems: [] })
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
    if (!supabase) return
    const client = supabase
    let mounted = true
    async function loadDashboard() {
      setDashboardState('loading')
      const columns = await saleColumns()
      const transfersRequest = Promise.resolve(client.from('stock_transfers').select('id, source_location_id, destination_location_id, status, notes, created_at, requested_by').order('created_at', { ascending: false }).limit(100))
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
        marketplacesResult,
      ] = await Promise.allSettled([
        client.from('transactions').select(columns).order('created_at', { ascending: false }).limit(100),
        client.from('transaction_items').select('transaction_id, product_id, quantity').order('transaction_id'),
        client.from('products').select('id, name, sku, category_id, active, image_path').order('name'),
        client.rpc('get_stock_report'),
        client.from('stock_movements').select('id, movement_type, quantity, location_id, created_at').order('created_at', { ascending: false }).limit(8),
        client.from('locations').select('id, name, kind').eq('active', true).order('name'),
        transfersRequest,
        // Only the lines of those transfers: asking for the whole table stops at the API row limit.
        transfersRequest.then(({ data }) => client.from('stock_transfer_items').select('id, transfer_id, product_id, shipped_quantity, received_quantity, discrepancy_reason').in('transfer_id', (data ?? []).map((transfer) => transfer.id))),
        client.from('purchase_receipts').select('id, supplier_name, location_id, received_at, created_by').order('received_at', { ascending: false }).limit(100),
        client.from('purchase_receipt_items').select('id, receipt_id, product_id, quantity, purchase_cost'),
        client.from('settings').select('value').eq('key', 'low_stock_threshold').maybeSingle(),
        fetchMarketplaces(),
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
        marketplaces: marketplacesResult.status === 'fulfilled' ? marketplacesResult.value.marketplaces : [],
      })
      setDashboardState('ready')
    }
    void loadDashboard()
    const refresh = () => { void loadDashboard() }
    window.addEventListener(DATA_CHANGED_EVENT, refresh)
    return () => { mounted = false; window.removeEventListener(DATA_CHANGED_EVENT, refresh) }
  }, [profile.id, active])

  useEffect(() => {
    const refreshSummary = () => setSummaryRefreshKey((current) => current + 1)
    window.addEventListener(DATA_CHANGED_EVENT, refreshSummary)
    return () => window.removeEventListener(DATA_CHANGED_EVENT, refreshSummary)
  }, [])

  useEffect(() => {
    if (!supabase || !isMasterUser || active !== 'Ringkasan') return
    let mounted = true
    const client = supabase
    void Promise.all([
      fetchSalesSnapshot(client, summaryPeriodStart, summaryPeriodLast),
      fetchAllPages((from, to) => client.from('stock_movements').select('id, movement_type, quantity, location_id, created_at').gte('created_at', summaryPeriodStart).lt('created_at', summaryPeriodEnd).order('created_at', { ascending: false }).order('id').range(from, to)),
    ]).then(([sales, movementsResult]) => {
      if (!mounted) return
      if (movementsResult.error) {
        setSummaryState('error')
        setDashboardState('error')
        return
      }
      setSummarySales(sales)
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
  }, [active, isMasterUser, summaryPeriodStart, summaryPeriodEnd, summaryPeriodLast, summaryRefreshKey])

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
          REJECTED: 'Permintaan barang ditolak. Alasannya ada di menu Transfer.',
          CANCELLED: 'Permintaan barang dibatalkan oleh peminta.',
        }
        const statusTitles: Record<string, string> = {
          DRAFT: 'Transfer baru',
          REQUESTED: 'Transfer menunggu persetujuan',
          APPROVED: 'Transfer disetujui',
          SHIPPED: 'Transfer sedang dikirim',
          RECEIVED: 'Transfer sudah diterima',
          COMPLETED: 'Transfer selesai',
          REJECTED: 'Permintaan ditolak',
          CANCELLED: 'Permintaan dibatalkan',
        }
        const title = statusTitles[transfer.status] ?? 'Pembaruan transfer'
        const message = statusMessages[transfer.status] ?? 'Ada perubahan pada transfer yang terkait dengan lokasi Anda.'
        setTransferAlert({ title, message, status: transfer.status })
        void showDeviceNotification(title, message)
        window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
      })
      .subscribe()
    return () => { void client.removeChannel(channel) }
  }, [profile.id, profile.location_id, profile.role])

  const summaryPeriodLabels: Record<SummaryPeriod, string> = { daily: 'Harian', weekly: 'Mingguan', monthly: 'Bulanan' }
  const summaryStartLabel = summaryPeriodRange.start.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
  const summaryEndDate = new Date(summaryPeriodRange.end)
  summaryEndDate.setDate(summaryEndDate.getDate() - 1)
  const summaryEndLabel = summaryEndDate.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
  const summaryRangeLabel = summaryPeriod === 'daily' ? summaryStartLabel : `${summaryStartLabel} - ${summaryEndLabel}`
  const enableDeviceNotifications = async () => {
    const permission = await requestDeviceNotifications()
    if (permission === 'denied') return 'denied' as const
    if (permission !== 'granted') return 'unavailable' as const
    return (await registerPushSubscription(profile.id)) ? 'granted' as const : 'unavailable' as const
  }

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
    const reportTransactions = (periodScoped ? summarySales.transactions : salesSnapshot?.transactions ?? dashboard.transactions)
      .filter((item) => !item.cancelled_at && scopeLocationIds.includes(item.location_id) && isInReportDateScope(item.created_at))
    const reportTransactionItems = periodScoped ? summarySales.transactionItems : salesSnapshot?.transactionItems ?? dashboard.transactionItems
    const productName = (productId: string) => dashboard.products.find((product) => product.id === productId)?.name ?? 'Produk'
    const locationName = (locationId: string | null | undefined) => dashboard.locations.find((item) => item.id === locationId)?.name ?? 'Tidak diketahui'
    const formatTransferId = (id: string) => id.replace(/-/g, '').slice(0, 8).toUpperCase()

    const transferRows = dashboard.transfers
      .filter((item) => isInReportDateScope(item.created_at) && (scopeLocationIds.includes(item.source_location_id) || scopeLocationIds.includes(item.destination_location_id)))
      .flatMap((item) => {
        const details = dashboard.transferItems.filter((entry) => entry.transfer_id === item.id)
        if (!details.length) {
          return [{
            transfer_id: formatTransferId(item.id),
            source: locationName(item.source_location_id),
            destination: locationName(item.destination_location_id),
            status: transferStatusLabel(item.status),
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
          status: transferStatusLabel(item.status),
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
            supplier: item.supplier_name ?? 'Tanpa pemasok',
            location: locationName(item.location_id),
            product_name: 'Produk',
            quantity: 0,
            created_at: new Date(item.received_at).toISOString(),
          }]
        }
        return details.map((entry) => ({
          supplier: item.supplier_name ?? 'Tanpa pemasok',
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
        movement_type: MOVEMENT_LABELS[item.movement_type] ?? item.movement_type,
        location: locationName(item.location_id),
        quantity: Number(item.quantity),
        created_at: new Date(item.created_at).toISOString(),
      }))

    const itemsByTransaction = new Map<string, DashboardData['transactionItems']>()
    for (const entry of reportTransactionItems) {
      const list = itemsByTransaction.get(entry.transaction_id) ?? []
      list.push(entry)
      itemsByTransaction.set(entry.transaction_id, list)
    }

    return {
      locationName,
      productName,
      scopeLocationIds,
      transactions: [...reportTransactions].sort((left, right) => right.created_at.localeCompare(left.created_at)),
      itemsByTransaction,
      transferRows,
      purchaseRows,
      stockRows,
      movementRows,
      locationScope: scopeLocationIds.length === allLocationIds.length && allLocationIds.length > 1
        ? 'Semua lokasi'
        : scopeLocationIds.length ? scopeLocationIds.map((id) => locationName(id)).join(', ') : 'Tidak ada lokasi',
    }
  }

  type OperationalReport = ReturnType<typeof getOperationalReportData>

  type ReportTransaction = OperationalReport['transactions'][number]
  const isFreeSample = (item: ReportTransaction) => item.sale_type === 'FREE_SAMPLE'
  const reportSaleType = (item: ReportTransaction) => saleTypeLabel(item.sale_type, item.marketplace_id, dashboard.marketplaces)
  const productsText = (report: OperationalReport, item: ReportTransaction) => (report.itemsByTransaction.get(item.id) ?? []).map((entry) => `${report.productName(entry.product_id)} x${entry.quantity}`).join(', ') || '-'

  // Paid sales only: free samples are listed in their own section.
  function transactionListSection(report: OperationalReport): ReportSection {
    return {
      title: 'Daftar transaksi',
      columns: [{ label: 'Waktu', format: 'datetime', width: 32 }, { label: 'Invoice', width: 36 }, { label: 'Lokasi' }, { label: 'Jenis' }, { label: 'Bayar' }, { label: 'Produk' }, { label: 'Total', format: 'currency', width: 26 }],
      rows: report.transactions.filter((item) => !isFreeSample(item)).map((item) => [
        item.created_at,
        item.invoice_no,
        report.locationName(item.location_id),
        reportSaleType(item),
        PAYMENT_METHOD_LABELS[item.payment_method ?? ''] ?? '-',
        productsText(report, item),
        Number(item.grand_total),
      ]),
      emptyText: 'Tidak ada transaksi pada periode ini.',
    }
  }

  function freeSampleSection(report: OperationalReport): ReportSection {
    const samples = report.transactions.filter(isFreeSample)
    const units = samples.reduce((sum, item) => sum + (report.itemsByTransaction.get(item.id) ?? []).reduce((total, entry) => total + Number(entry.quantity), 0), 0)
    return {
      title: 'Free sample affiliate',
      note: samples.length ? `${formatNumber(units)} barang keluar tanpa pembayaran` : undefined,
      columns: [{ label: 'Waktu', format: 'datetime', width: 32 }, { label: 'Invoice', width: 36 }, { label: 'Affiliate dari' }, { label: 'Lokasi' }, { label: 'Produk' }],
      rows: samples.map((item) => [item.created_at, item.invoice_no, dashboard.marketplaces.find((marketplace) => marketplace.id === item.marketplace_id)?.name ?? '-', report.locationName(item.location_id), productsText(report, item)]),
      emptyText: 'Tidak ada free sample pada periode ini.',
    }
  }

  function groupedSalesSection(transactions: ReportTransaction[], title: string, firstColumn: string, keyOf: (transaction: ReportTransaction) => string, emptyText: string): ReportSection {
    const groups = new Map<string, { count: number; revenue: number }>()
    for (const item of transactions) {
      const key = keyOf(item)
      const group = groups.get(key) ?? { count: 0, revenue: 0 }
      group.count += 1
      group.revenue += Number(item.grand_total)
      groups.set(key, group)
    }
    return {
      title,
      columns: [{ label: firstColumn }, { label: 'Transaksi', format: 'number', width: 28 }, { label: 'Omzet', format: 'currency', width: 36 }],
      rows: [...groups.entries()].sort((left, right) => right[1].revenue - left[1].revenue).map(([key, group]) => [key, group.count, group.revenue]),
      emptyText,
    }
  }

  // Omzet of each location in the report, including locations that sold nothing.
  function salesByLocation(report: OperationalReport) {
    return report.scopeLocationIds.map((id) => {
      const transactions = report.transactions.filter((item) => item.location_id === id && !isFreeSample(item))
      return { id, name: report.locationName(id), transactions, revenue: transactions.reduce((sum, item) => sum + Number(item.grand_total), 0) }
    }).sort((left, right) => right.revenue - left.revenue || left.name.localeCompare(right.name, 'id'))
  }

  // Master reports never add the locations together: every omzet figure belongs to one location.
  function locationRevenueStats(report: OperationalReport): ReportStatData[] {
    return salesByLocation(report).map((entry) => ({ label: `Omzet ${entry.name}`, value: entry.revenue, format: 'currency', note: `${formatNumber(entry.transactions.length)} transaksi` }))
  }

  function perLocationSection(report: OperationalReport, title: string, column: string, keyOf: (transaction: ReportTransaction) => string, emptyText: string): ReportSection {
    return {
      title: `${title} per lokasi`,
      columns: [{ label: 'Lokasi' }, { label: column }, { label: 'Transaksi', format: 'number', width: 28 }, { label: 'Omzet', format: 'currency', width: 36 }],
      rows: salesByLocation(report).flatMap((entry) => groupedSalesSection(entry.transactions, title, column, keyOf, '').rows.map((row) => [entry.name, ...row])),
      emptyText,
    }
  }

  function transactionSections(report: OperationalReport): ReportSection[] {
    if (!isMasterUser) return [transactionListSection(report)]
    const active = salesByLocation(report).filter((entry) => entry.transactions.length)
    if (!active.length) return [transactionListSection(report)]
    return active.map((entry) => ({
      columns: [{ label: 'Waktu', format: 'datetime', width: 32 }, { label: 'Invoice', width: 36 }, { label: 'Jenis', width: 24 }, { label: 'Bayar', width: 20 }, { label: 'Produk' }, { label: 'Total', format: 'currency', width: 26 }],
      rows: entry.transactions.map((item) => [item.created_at, item.invoice_no, reportSaleType(item), PAYMENT_METHOD_LABELS[item.payment_method ?? ''] ?? '-', productsText(report, item), Number(item.grand_total)]),
      emptyText: 'Tidak ada transaksi pada periode ini.',
      title: `Transaksi ${entry.name}`,
      note: `${formatNumber(entry.transactions.length)} transaksi, omzet ${formatCurrency(entry.revenue).replace(/\u00a0/g, ' ')}`,
    }))
  }

  function buildSalesReport(report: OperationalReport, periodLabel?: string): ReportDocument {
    const paid = report.transactions.filter((item) => !isFreeSample(item))
    const sampleCount = report.transactions.length - paid.length
    const sampleNote = sampleCount ? `${formatNumber(sampleCount)} free sample tidak dihitung` : undefined
    const revenue = paid.reduce((sum, item) => sum + Number(item.grand_total), 0)
    const soldByProduct = new Map<string, number>()
    for (const item of paid) {
      for (const entry of report.itemsByTransaction.get(item.id) ?? []) soldByProduct.set(entry.product_id, (soldByProduct.get(entry.product_id) ?? 0) + Number(entry.quantity))
    }
    const unitsSold = [...soldByProduct.values()].reduce((sum, value) => sum + value, 0)
    const topProducts = [...soldByProduct.entries()].sort((left, right) => right[1] - left[1])
    const skuOf = (productId: string) => dashboard.products.find((product) => product.id === productId)?.sku ?? '-'
    const paymentLabel = (item: ReportTransaction) => PAYMENT_METHOD_LABELS[item.payment_method ?? ''] ?? 'Tidak tercatat'
    return {
      title: 'Laporan penjualan',
      storeName: STORE_NAME,
      periodLabel,
      scopeLabel: report.locationScope,
      preparedBy: `${profile.full_name} (${ROLE_LABELS[profile.role]})`,
      generatedAt: new Date(),
      stats: isMasterUser ? locationRevenueStats(report) : [
        { label: 'Omzet', value: revenue, format: 'currency', note: 'Transaksi batal tidak dihitung' },
        { label: 'Transaksi', value: paid.length, format: 'number', note: sampleNote },
        { label: 'Barang terjual', value: unitsSold, format: 'number', note: `${formatNumber(soldByProduct.size)} produk berbeda` },
      ],
      sections: [
        ...(isMasterUser ? [
          perLocationSection(report, 'Metode pembayaran', 'Metode', paymentLabel, 'Belum ada pembayaran.'),
          perLocationSection(report, 'Jenis penjualan', 'Jenis', reportSaleType, 'Belum ada penjualan.'),
        ] : [
          groupedSalesSection(paid, 'Penjualan per lokasi', 'Lokasi', (item) => report.locationName(item.location_id), 'Belum ada penjualan di lokasi mana pun.'),
          groupedSalesSection(paid, 'Metode pembayaran', 'Metode', paymentLabel, 'Belum ada pembayaran.'),
          groupedSalesSection(paid, 'Jenis penjualan', 'Jenis', reportSaleType, 'Belum ada penjualan.'),
        ]),
        {
          title: 'Produk terlaris',
          note: topProducts.length > 10 ? `10 teratas dari ${formatNumber(topProducts.length)} produk` : undefined,
          columns: [{ label: 'Produk' }, { label: 'SKU', width: 34 }, { label: 'Terjual', format: 'number', width: 26 }],
          rows: topProducts.slice(0, 10).map(([productId, quantity]) => [report.productName(productId), skuOf(productId), quantity]),
          emptyText: 'Belum ada produk terjual.',
        },
        ...transactionSections(report),
        ...(dashboard.marketplaces.length ? [freeSampleSection(report)] : []),
      ],
      fileStem: reportFileStem('laporan-penjualan', STORE_NAME, periodLabel ?? new Date().toISOString().slice(0, 10)),
    }
  }

  function buildOperationalReport(report: OperationalReport, periodLabel?: string): ReportDocument {
    const threshold = dashboard.lowStockThreshold
    return {
      title: 'Laporan operasional',
      storeName: STORE_NAME,
      periodLabel,
      scopeLabel: report.locationScope,
      preparedBy: `${profile.full_name} (${ROLE_LABELS[profile.role]})`,
      generatedAt: new Date(),
      stats: locationRevenueStats(report),
      sections: [
        ...transactionSections(report),
        ...(dashboard.marketplaces.length ? [freeSampleSection(report)] : []),
        {
          title: 'Transfer',
          columns: [{ label: 'Waktu', format: 'datetime', width: 32 }, { label: 'Nomor', width: 20 }, { label: 'Asal' }, { label: 'Tujuan' }, { label: 'Status' }, { label: 'Produk' }, { label: 'Kirim', format: 'number', width: 14 }, { label: 'Terima', format: 'number', width: 15 }],
          rows: report.transferRows.map((row) => [row.created_at, row.transfer_id, row.source, row.destination, row.status, row.product_name, row.shipped_quantity, row.received_quantity]),
          emptyText: 'Tidak ada transfer pada periode ini.',
        },
        {
          title: 'Penerimaan barang',
          columns: [{ label: 'Waktu', format: 'datetime', width: 32 }, { label: 'Pemasok' }, { label: 'Lokasi' }, { label: 'Produk' }, { label: 'Jumlah', format: 'number', width: 20 }],
          rows: report.purchaseRows.map((row) => [row.created_at, row.supplier, row.location, row.product_name, row.quantity]),
          emptyText: 'Tidak ada barang masuk pada periode ini.',
        },
        {
          title: 'Stok per lokasi',
          note: 'Saldo saat laporan dibuat',
          columns: [{ label: 'Lokasi' }, { label: 'Produk' }, { label: 'Saldo', format: 'number', width: 22 }, { label: 'Status', width: 28 }],
          rows: report.stockRows.map((row) => [row.location, row.product, row.quantity, STOCK_STATUS_LABELS[stockStatus(row.quantity, threshold)]]),
          emptyText: 'Belum ada produk aktif.',
        },
        {
          title: 'Pergerakan stok',
          columns: [{ label: 'Waktu', format: 'datetime', width: 32 }, { label: 'Jenis' }, { label: 'Lokasi' }, { label: 'Jumlah', format: 'number', width: 22 }],
          rows: report.movementRows.map((row) => [row.created_at, row.movement_type, row.location, row.quantity]),
          emptyText: 'Tidak ada pergerakan stok pada periode ini.',
        },
      ],
      fileStem: reportFileStem('laporan-operasional', STORE_NAME, periodLabel ?? new Date().toISOString().slice(0, 10)),
    }
  }

  // Ringkasan exports the operational report for its period; Laporan Penjualan exports the sales report for its filter.
  function exportReport(format: 'csv' | 'pdf', exportFilter?: ReportExportFilter, salesSnapshot?: ReportSalesSnapshot) {
    const fromSummary = !exportFilter
    const report = getOperationalReportData(fromSummary ? 'selected' : 'all', fromSummary, exportFilter, salesSnapshot)
    const document = fromSummary
      ? buildOperationalReport(report, `${summaryPeriodLabels[summaryPeriod]}: ${summaryRangeLabel}`)
      : buildSalesReport(report, exportFilter.periodLabel)
    if (format === 'csv') downloadReportCsv(document)
    else downloadReportPdf(document)
  }

  const changeSummaryPeriod = (period: SummaryPeriod) => {
    if (period === summaryPeriod) return
    setSummaryState('loading')
    setSummarySales({ transactions: [], transactionItems: [] })
    setSummaryMovements([])
    setSummaryPeriod(period)
  }

  return (
    <div className="app-shell" aria-busy={active === 'Ringkasan' && summaryState === 'loading' ? true : undefined}>
      <Sidebar profile={profile} groups={navGroups} active={active} onSelect={setActive} onLogout={onLogout} />
      <main className="main-content">
        {transferAlert && <div className="transfer-alert" role="status"><div><strong>{transferAlert.title}</strong><p>{transferAlert.message}</p></div><button type="button" className="button button-secondary" onClick={() => { setActive('Transfer'); setTransferAlert(null) }}>Buka transfer</button><button className="icon-button" type="button" aria-label="Tutup notifikasi transfer" onClick={() => setTransferAlert(null)}>×</button></div>}
        <Topbar title={active} notifications={notifications} onEnableDevice={enableDeviceNotifications} onLogout={onLogout} />
        <div className="page-content">
          {active === 'Kasir' ? <PosView profile={profile} locations={dashboard.locations} /> : active === 'Produk' ? <ProductsView profile={profile} /> : active === 'Kategori' ? <MasterCategoriesView /> : active === 'Stok' ? <StockView profile={profile} locations={dashboard.locations} lowStockThreshold={dashboard.lowStockThreshold} /> : active === 'Stok Awal' ? <MasterOpeningStocksView /> : active === 'Stok Opname' ? <MasterAdjustmentsView profile={profile} /> : active === 'Transfer' ? <TransfersView profile={profile} locations={dashboard.locations} /> : active === 'Laporan Transfer' && isMasterUser ? <TransferReportView profile={profile} /> : active === 'Laporan' || active === 'Laporan Penjualan' ? <ReportsView data={dashboard} profile={profile} onDownloadCsv={(filter, snapshot) => exportReport('csv', filter, snapshot)} onDownloadPdf={(filter, snapshot) => exportReport('pdf', filter, snapshot)} /> : active === 'Laporan Pembelian' && isMasterUser ? <PurchaseReportView profile={profile} locations={dashboard.locations} products={dashboard.products} /> : active === 'Panduan' ? <GuideView role={profile.role} menus={navGroups.flatMap((group) => group.items.map((item) => item.label))} onOpenMenu={setActive} /> : active === 'Pembelian' ? <PurchasesView profile={profile} locations={dashboard.locations} /> : active === 'Lokasi' ? <MasterLocationsView onLocationRenamed={(locationId, name) => setDashboard((current) => ({ ...current, locations: current.locations.map((item) => item.id === locationId ? { ...item, name } : item) }))} /> : active === 'Audit Log' ? <MasterAuditLogsView /> : active === 'Pelanggan' ? <CustomersView profile={profile} /> : active === 'Akses tim' ? <TeamAccessView profile={profile} locations={dashboard.locations} /> : active === 'Pengaturan' ? <SettingsView profile={profile} /> : <OverviewView
            profile={profile}
            data={dashboard}
            dataState={dashboardState}
            location={location}
            onLocationChange={setLocation}
            period={summaryPeriod}
            onPeriodChange={changeSummaryPeriod}
            periodRange={summaryPeriodRange}
            periodRangeLabel={summaryRangeLabel}
            onNavigate={setActive}
            onExportCsv={() => exportReport('csv')}
            onExportPdf={() => exportReport('pdf')}
          />}
        </div>
      </main>
      <nav className={`mobile-nav mobile-nav-count-${mobilePrimaryItems.length + (mobileMoreItems.length > 0 ? 1 : 0)}`} aria-label="Navigasi utama mobile">
        {mobilePrimaryItems.map(({ label, icon: Icon, badge }: { label: string; icon: typeof LayoutDashboard; badge?: string }) => <button key={label} className={`mobile-nav-item ${active === label ? 'active' : ''}`} onClick={() => { setActive(label); setMobileMoreOpen(false) }} aria-current={active === label ? 'page' : undefined}><span className="mobile-nav-icon"><Icon size={18} />{badge && <em>{badge}</em>}</span><span>{label}</span></button>)}
        {mobileMoreItems.length > 0 && <button className={`mobile-nav-item ${mobileMoreOpen || !mobilePrimaryItems.some((item) => item.label === active) ? 'active' : ''}`} onClick={() => setMobileMoreOpen((current) => !current)} aria-expanded={mobileMoreOpen}><span className="mobile-nav-icon"><Grid2X2 size={18} /></span><span>Lainnya</span></button>}
      </nav>
      {mobileMoreOpen && <div className="mobile-more-backdrop" onClick={() => setMobileMoreOpen(false)}><section className="mobile-more-sheet" role="dialog" aria-modal="true" aria-label="Menu lainnya" onClick={(event) => event.stopPropagation()}><div className="mobile-sheet-handle"></div><div className="mobile-sheet-heading"><h2>Menu lainnya</h2><button className="icon-button" onClick={() => setMobileMoreOpen(false)} aria-label="Tutup menu">×</button></div><div className="mobile-more-grid">{mobileMoreItems.map(({ label, icon: Icon, badge }: { label: string; icon: typeof LayoutDashboard; badge?: string }) => <button key={label} className={`mobile-more-item ${active === label ? 'active' : ''}`} onClick={() => { setActive(label); setMobileMoreOpen(false) }}><span className="mobile-nav-icon"><Icon size={19} />{badge && <em>{badge}</em>}</span><span>{label}</span></button>)}</div></section></div>}
    </div>
  )
}

function PosView({ profile, locations }: { profile: Profile; locations: Array<{ id: string; name: string }> }) {
  const [locationId, setLocationId] = useState(profile.location_id ?? locations[0]?.id ?? '')
  const [products, setProducts] = useState<PosProduct[]>([])
  const productImageUrl = useProductImageUrls(products.map((product) => product.image_path))
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const savedCart = window.sessionStorage.getItem(storageKeys.cart(profile.id))
      const parsedCart = savedCart ? JSON.parse(savedCart) : []
      return Array.isArray(parsedCart)
        ? parsedCart.filter((item): item is CartItem => Boolean(item) && typeof item.id === 'string' && typeof item.name === 'string' && Number.isFinite(item.quantity) && item.quantity > 0 && Number.isFinite(item.unitPrice) && item.unitPrice >= 0)
        : []
    } catch {
      return []
    }
  })
  const [search, setSearch] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('CASH')
  const [saleType, setSaleType] = useState<SaleType>('ECER')
  const [marketplaceId, setMarketplaceId] = useState('')
  const [marketplaces, setMarketplaces] = useState<MarketplaceRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [checkoutLoading, setCheckoutLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const client = supabase

  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [selectedCategoryId, setSelectedCategoryId] = useState('all')

  useEffect(() => {
    try {
      const storageKey = storageKeys.cart(profile.id)
      if (cart.length) window.sessionStorage.setItem(storageKey, JSON.stringify(cart))
      else window.sessionStorage.removeItem(storageKey)
    } catch {
      return
    }
  }, [cart, profile.id])

  const canSellOnMarketplace = profile.role === 'MASTER' || profile.role === 'WAREHOUSE'
  const marketplaceSupport = useMarketplaceSupport()
  const marketplaceSaleTypes: SaleType[] = !canSellOnMarketplace || marketplaceSupport === null ? [] : marketplaceSupport ? ['MARKETPLACE', 'FREE_SAMPLE'] : ['TIKTOK', 'SHOPEE']
  const allowedSaleTypes: SaleType[] = ['ECER', 'GROSIR', ...marketplaceSaleTypes]
  const isFreeSample = saleType === 'FREE_SAMPLE'
  const needsMarketplace = saleType === 'MARKETPLACE' || isFreeSample
  const activeMarketplaces = marketplaces.filter((marketplace) => marketplace.active)
  const chosenMarketplaceId = activeMarketplaces.some((marketplace) => marketplace.id === marketplaceId) ? marketplaceId : ''
  useEffect(() => {
    if (!canSellOnMarketplace || !marketplaceSupport) return
    let mounted = true
    void fetchMarketplaces().then((result) => { if (mounted) setMarketplaces(result.marketplaces) })
    return () => { mounted = false }
  }, [canSellOnMarketplace, marketplaceSupport])
  const [cartOpen, setCartOpen] = useState(false)
  useEffect(() => {
    if (!cartOpen) return
    document.body.style.overflow = 'hidden'
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setCartOpen(false) }
    document.addEventListener('keydown', closeOnEscape)
    return () => { document.body.style.overflow = ''; document.removeEventListener('keydown', closeOnEscape) }
  }, [cartOpen])

  useEffect(() => {
    if (!locationId && locations[0]?.id) setLocationId(locations[0].id)
  }, [locationId, locations])

  useEffect(() => {
    if (!client) return
    let mounted = true
    void client.from('categories').select('id, name, active').eq('active', true).order('name').then(({ data, error }) => {
      if (!mounted) return
      if (!error) {
        setCategories(sortCategories((data ?? []) as CategoryRecord[]))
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
        fetchAllPages((from, to) => activeClient.from('products').select('id, sku, name, unit, category_id, image_path').eq('active', true).order('name').order('id').range(from, to)),
        fetchAllPages((from, to) => activeClient.from('stocks').select('product_id, quantity').eq('location_id', locationId).order('product_id').range(from, to)),
      ])
      if (!mounted) return
      if (productResult.error) { setError('Produk tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.'); setLoading(false); return }
      if (stockResult.error) setError('Stok tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.')
      const stockMap = new Map((stockResult.data ?? []).map((stock) => [stock.product_id, stock.quantity]))
      const categoryNameMap = new Map((categories ?? []).map((category) => [category.id, category.name]))
      setProducts((productResult.data ?? []).map((product) => {
        const resolvedCategoryId = getProductCategoryId(product, categories ?? [])
        const resolvedCategoryName = resolvedCategoryId ? categoryNameMap.get(resolvedCategoryId) ?? null : null
        return { ...product, category_id: resolvedCategoryId, stock: stockMap.get(product.id) ?? 0, category_name: resolvedCategoryName }
      }))
      setLoading(false)
    }
    void loadProducts()
    window.addEventListener(DATA_CHANGED_EVENT, loadProducts)
    return () => { mounted = false; window.removeEventListener(DATA_CHANGED_EVENT, loadProducts) }
  }, [categories, client, locationId])

  const total = isFreeSample ? 0 : cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
  const cartItemCount = cart.reduce((sum, item) => sum + item.quantity, 0)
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
    if (needsMarketplace && !chosenMarketplaceId) { setError(isFreeSample ? 'Pilih marketplace asal affiliate untuk free sample ini.' : 'Pilih marketplace untuk penjualan ini.'); return }
    if (!isFreeSample && cart.some((item) => item.unitPrice <= 0)) { setError('Masukkan harga manual untuk setiap produk.'); return }
    setCheckoutLoading(true); setError(''); setMessage('')
    const { error: rpcError } = await client.rpc('record_sale', { p_location_id: locationId, p_items: cart.map((item) => ({ product_id: item.id, quantity: item.quantity, unit_price: isFreeSample ? 0 : item.unitPrice })), p_discount: 0, p_method: paymentMethod, p_paid_amount: isFreeSample ? 0 : total, p_idempotency_key: crypto.randomUUID(), p_sale_type: saleType, ...(needsMarketplace ? { p_marketplace_id: chosenMarketplaceId } : {}) })
    setCheckoutLoading(false)
    if (rpcError) { setError(rpcError.message.includes('INSUFFICIENT_STOCK') ? 'Stok tidak mencukupi.' : rpcError.message.includes('MARKETPLACE_') ? 'Marketplace yang dipilih tidak aktif lagi. Pilih marketplace lain.' : 'Transaksi gagal disimpan. Periksa koneksi dan coba lagi.'); return }
    setCart([]); setMessage(isFreeSample ? 'Free sample tersimpan. Stok berkurang tanpa pembayaran.' : 'Transaksi tersimpan.')
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  const paymentLabels: Record<PaymentMethod, string> = { CASH: 'Tunai', QRIS: 'QRIS', TRANSFER: 'Transfer bank', DEBIT: 'Kartu debit', CREDIT: 'Kartu kredit' }
  return <section className="pos-page">
    <div className="pos-toolbar">
      <div><h1>Kasir</h1><p className="subtitle">Pilih produk, isi harga jual, lalu simpan transaksi.</p></div>
      <label className="pos-location">Lokasi<select value={locationId} onChange={(event) => setLocationId(event.target.value)} disabled={!canChooseLocation}>{availableLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
    </div>
    <div className="pos-layout">
      <div className="panel product-picker">
        <label className="filter-search pos-search"><Search size={17} aria-hidden="true" /><span className="visually-hidden">Cari produk</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Cari SKU atau nama produk" /></label>
        <div className="category-pills" role="group" aria-label="Filter kategori produk">{[{ id: 'all', name: 'Semua' }, ...categories].map((category) => <button key={category.id} type="button" className={`category-pill ${selectedCategoryId === category.id ? 'active' : ''}`} aria-pressed={selectedCategoryId === category.id} onClick={() => setSelectedCategoryId(category.id)}>{category.name}</button>)}</div>
        {loading ? <div className="empty-state">Memuat produk...</div> : <div className="product-grid">{filteredProducts.map((product) => <button type="button" className="product-tile" key={product.id} onClick={() => addProduct(product)} disabled={!product.stock}><ProductThumb className="product-tile-icon" name={product.name} url={productImageUrl(product.image_path)} /><strong>{product.name}</strong><small>{product.sku} · {product.category_name ?? 'Tanpa kategori'}</small><span className="product-tile-stock">{product.stock} {product.unit} tersedia</span></button>)}{!filteredProducts.length && <div className="empty-state">{products.length ? 'Tidak ada produk dengan stok yang cocok dengan filter ini.' : 'Belum ada produk dengan stok di lokasi ini.'}</div>}</div>}
      </div>
      {cartOpen && <button type="button" className="floating-cart-backdrop" aria-label="Tutup keranjang" onClick={() => setCartOpen(false)} />}
      <div className={`panel cart-panel ${cartOpen ? 'cart-panel-popup' : ''}`} role={cartOpen ? 'dialog' : undefined} aria-modal={cartOpen ? true : undefined} aria-label={cartOpen ? 'Keranjang' : undefined}>
        <div className="panel-heading"><div><h2>Keranjang</h2><p>{cart.length ? `${cart.length} produk · ${cartItemCount} barang` : 'Belum ada produk'}</p></div><button type="button" className="icon-button cart-close-button" aria-label="Tutup keranjang" onClick={() => setCartOpen(false)}>×</button></div>
        <div className="sale-type-picker" role="group" aria-label="Jenis penjualan"><span>Jenis penjualan</span><div className="sale-type-options">{allowedSaleTypes.map((type) => <button key={type} type="button" className={`sale-type-option ${saleType === type ? 'active' : ''}`} aria-pressed={saleType === type} onClick={() => { setSaleType(type); setMessage(''); setError('') }}>{SALE_TYPE_LABELS[type]}</button>)}</div></div>
        {needsMarketplace && <label className="marketplace-picker">{isFreeSample ? 'Affiliate dari marketplace' : 'Marketplace'}<select value={chosenMarketplaceId} onChange={(event) => setMarketplaceId(event.target.value)}><option value="">{activeMarketplaces.length ? 'Pilih marketplace' : 'Belum ada marketplace aktif'}</option>{activeMarketplaces.map((marketplace) => <option key={marketplace.id} value={marketplace.id}>{marketplace.name}</option>)}</select>{!activeMarketplaces.length && <small>Tambahkan marketplace di menu Pengaturan.</small>}</label>}{isFreeSample && <p className="sample-note">Free sample untuk affiliate: cukup pilih produk dan jumlahnya. Stok berkurang tanpa nominal dan pembayaran.</p>}
        <div className="cart-lines">{cart.map((item) => <div className="cart-line" key={item.id}><div><strong>{item.name}</strong><div className="cart-fields"><label className="cart-field">Jumlah<input type="number" inputMode="numeric" min="1" max={item.stock} value={item.quantity} onChange={(event) => { const nextQuantity = Math.max(1, Math.min(item.stock, Number(event.target.value) || 1)); setCart((current) => current.map((line) => line.id === item.id ? { ...line, quantity: nextQuantity } : line)) }} /></label>{!isFreeSample && <label className="cart-field">Harga satuan<input type="number" inputMode="numeric" min="0" value={item.unitPrice || ''} onChange={(event) => setCart((current) => current.map((line) => line.id === item.id ? { ...line, unitPrice: Number(event.target.value) } : line))} placeholder="Rp" /></label>}</div></div><button type="button" className="remove-line" aria-label={`Hapus ${item.name} dari keranjang`} onClick={() => setCart((current) => current.filter((line) => line.id !== item.id))}>×</button></div>)}{!cart.length && <div className="empty-state">Keranjang masih kosong. Pilih produk di daftar untuk mulai.</div>}</div>
        <div className="checkout-box"><div className="total-row"><span>{isFreeSample ? 'Barang keluar' : 'Total'}</span><strong>{isFreeSample ? `${formatNumber(cartItemCount)} barang` : formatCurrency(total)}</strong></div>{!isFreeSample && <label>Metode pembayaran<select value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value as PaymentMethod)}>{(['CASH', 'QRIS', 'TRANSFER', 'DEBIT', 'CREDIT'] as PaymentMethod[]).map((method) => <option key={method} value={method}>{paymentLabels[method]}</option>)}</select></label>}{error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}<button type="button" className="button button-primary login-submit" onClick={() => void checkout()} disabled={checkoutLoading || !cart.length}>{checkoutLoading ? 'Menyimpan...' : isFreeSample ? 'Simpan free sample' : 'Bayar dan simpan'}</button></div>
      </div>
    </div>
    <button type="button" className="floating-cart-button" aria-label={`Buka keranjang, ${cartItemCount} barang`} aria-expanded={cartOpen} onClick={() => setCartOpen((open) => !open)}><span>Keranjang</span><em>{cartItemCount}</em></button>
  </section>
}

type ProductDraft = { categoryId: string; sku: string; name: string; variant: string; unit: string }
const EMPTY_PRODUCT_DRAFT: ProductDraft = { categoryId: '', sku: '', name: '', variant: '', unit: 'pcs' }

function ProductsView({ profile }: { profile: Profile }) {
  const [products, setProducts] = useState<ProductRecord[]>([])
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [query, setQuery] = useState('')
  const [filterCategoryId, setFilterCategoryId] = useState('all')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [dialog, setDialog] = useState<{ mode: 'create' } | { mode: 'edit'; product: ProductRecord } | null>(null)
  const [draft, setDraft] = useState<ProductDraft>(EMPTY_PRODUCT_DRAFT)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [notice, setNotice] = useState<{ tone: 'error' | 'success' | 'progress'; text: string } | null>(null)
  const [togglingId, setTogglingId] = useState<string | null>(null)
  const [uploadingId, setUploadingId] = useState<string | null>(null)
  const client = supabase
  const canManage = profile.role === 'MASTER'
  const productImageUrl = useProductImageUrls(products.map((product) => product.image_path))

  const loadCategories = useCallback(async () => {
    if (!client) return
    const { data, error: categoryError } = await client.from('categories').select('id, name, active').eq('active', true).order('name')
    if (!categoryError) setCategories(sortCategories((data ?? []) as CategoryRecord[]))
  }, [client])

  const loadProducts = useCallback(async () => {
    if (!client) return
    setLoading(true)
    const { data, error: productError } = await client.from('products').select('id, sku, name, unit, variant, active, category_id, image_path').order('name')
    if (productError) setLoadError('Produk tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.')
    else { setLoadError(''); setProducts((data ?? []) as ProductRecord[]) }
    setLoading(false)
  }, [client])

  useEffect(() => { void loadCategories(); void loadProducts() }, [loadCategories, loadProducts])

  function openCreate() {
    setDraft({ ...EMPTY_PRODUCT_DRAFT, categoryId: filterCategoryId !== 'all' ? filterCategoryId : categories[0]?.id ?? '' })
    setFormError('')
    setDialog({ mode: 'create' })
  }

  function openEdit(product: ProductRecord) {
    setDraft({ categoryId: getProductCategoryId(product, categories) ?? '', sku: product.sku, name: product.name, variant: product.variant ?? '', unit: product.unit })
    setFormError('')
    setDialog({ mode: 'edit', product })
  }

  async function submitProduct(event: FormEvent) {
    event.preventDefault()
    if (!client || !canManage || !dialog || saving) return
    const name = draft.name.trim()
    if (!draft.categoryId) { setFormError('Pilih kategori produk terlebih dahulu.'); return }
    if (!name) { setFormError('Nama produk wajib diisi.'); return }
    if (dialog.mode === 'create') {
      const sku = draft.sku.trim().toUpperCase()
      if (!sku || !draft.unit.trim()) { setFormError('SKU dan satuan wajib diisi.'); return }
      if (!isValidSku(sku)) { setFormError('SKU hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung, maksimal 40 karakter.'); return }
      setSaving(true); setFormError('')
      const { error: saveError } = await client.from('products').insert({ sku, name, category_id: draft.categoryId, variant: draft.variant.trim() || null, unit: draft.unit.trim() })
      setSaving(false)
      if (saveError) { setFormError(saveError.message.includes('duplicate') ? 'SKU sudah digunakan produk lain.' : 'Produk gagal disimpan. Coba lagi.'); return }
      setDialog(null)
      setNotice({ tone: 'success', text: `${name} ditambahkan ke katalog.` })
      void loadProducts()
      return
    }
    const product = dialog.product
    setSaving(true); setFormError('')
    const { data: updated, error: updateError } = await client.from('products').update({ name, category_id: draft.categoryId, variant: draft.variant.trim() || null }).eq('id', product.id).select('id, name, category_id, variant').maybeSingle()
    setSaving(false)
    if (updateError || !updated) { setFormError('Perubahan produk gagal disimpan. Coba lagi.'); return }
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, name: updated.name, category_id: updated.category_id, variant: updated.variant } : item))
    setDialog(null)
    setNotice({ tone: 'success', text: `Perubahan ${updated.name} tersimpan.` })
    window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: { productId: updated.id, productName: updated.name } }))
  }

  async function toggleProduct(product: ProductRecord) {
    if (!client || !canManage) return
    setTogglingId(product.id)
    const { error: updateError } = await client.from('products').update({ active: !product.active }).eq('id', product.id)
    setTogglingId(null)
    if (updateError) { setNotice({ tone: 'error', text: `Status ${product.name} gagal diubah.` }); return }
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, active: !product.active } : item))
    setNotice({ tone: 'success', text: product.active ? `${product.name} dinonaktifkan dan tidak muncul di kasir.` : `${product.name} aktif kembali.` })
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  async function changeProductPhoto(product: ProductRecord, file: File | undefined) {
    if (!file || !canManage) return
    setUploadingId(product.id)
    setNotice({ tone: 'progress', text: `Mengunggah foto ${product.name}...` })
    const result = await uploadProductImage(product, file)
    setUploadingId(null)
    if ('error' in result) { setNotice({ tone: 'error', text: result.error }); return }
    setProducts((current) => current.map((item) => item.id === product.id ? { ...item, image_path: result.path } : item))
    setNotice({ tone: 'success', text: `Foto ${product.name} tersimpan.` })
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  const categoryName = (product: ProductRecord) => categories.find((category) => category.id === getProductCategoryId(product, categories))?.name ?? 'Tanpa kategori'
  const filtered = products.filter((product) => {
    const matchesCategory = filterCategoryId === 'all' || getProductCategoryId(product, categories) === filterCategoryId
    const matchesQuery = `${product.sku} ${product.name} ${product.variant ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())
    return matchesCategory && matchesQuery
  })
  const activeCount = products.filter((product) => product.active).length
  if (!canManage) return <AccessRestricted title="Produk" message="Hanya MASTER yang dapat mengelola katalog produk." />
  return <section className="module-page">
    <div className="module-heading"><div><h1>Produk</h1><p className="subtitle">Katalog barang yang dijual. Harga diisi kasir saat transaksi.</p></div></div>
    {!loading && !categories.length && <div className="data-error" role="status">Belum ada kategori aktif. Buat kategori dulu di menu Kategori, lalu tambahkan produk.</div>}
    {notice && <p className={`${notice.tone === 'error' ? 'form-error' : notice.tone === 'success' ? 'form-success' : 'form-progress'} operation-message`} role="status">{notice.text}</p>}
    <div className="panel table-panel">
      <div className="panel-heading list-heading"><div><h2>Daftar produk</h2><p>{loading ? 'Memuat...' : `${formatNumber(activeCount)} aktif dari ${formatNumber(products.length)} produk`}</p></div><label className="filter-search list-search"><Search size={17} aria-hidden="true" /><span className="visually-hidden">Cari produk</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari SKU, nama, atau varian" /></label></div>
      {categories.length > 0 && <div className="category-pills compact" role="group" aria-label="Filter kategori produk">{[{ id: 'all', name: 'Semua' }, ...categories].map((category) => <button key={category.id} type="button" className={`category-pill ${filterCategoryId === category.id ? 'active' : ''}`} aria-pressed={filterCategoryId === category.id} onClick={() => setFilterCategoryId(category.id)}>{category.name}</button>)}</div>}
      {loading ? <div className="empty-state" role="status">Memuat produk...</div> : loadError ? <div className="data-error" role="alert">{loadError} <button type="button" className="text-button" onClick={() => void loadProducts()}>Coba lagi</button></div> : <div className="table-wrap"><table className="catalog-table"><thead><tr><th>Foto</th><th>Produk</th><th>Kategori</th><th>Satuan</th><th>Status</th><th className="actions-col"><span className="visually-hidden">Aksi</span></th></tr></thead><tbody>{filtered.map((product) => <tr key={product.id} className={product.active ? '' : 'is-inactive'}>
        <td className="photo-cell" data-label="Foto"><label className={`photo-picker ${uploadingId === product.id ? 'is-uploading' : ''}`} title={product.image_path ? 'Ganti foto' : 'Tambah foto'}><ProductThumb name={product.name} url={productImageUrl(product.image_path)} /><span className="photo-picker-badge" aria-hidden="true"><Camera size={12} strokeWidth={2.4} /></span><input className="visually-hidden" type="file" accept={ACCEPTED_IMAGE_TYPES} aria-label={`${product.image_path ? 'Ganti' : 'Tambah'} foto ${product.name}`} disabled={uploadingId !== null} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; void changeProductPhoto(product, file) }} /></label></td>
        <td data-label="Produk"><strong>{product.name}</strong><span className="table-subline">{product.sku}{product.variant ? ` · ${product.variant}` : ''}</span></td>
        <td data-label="Kategori">{categoryName(product)}</td>
        <td data-label="Satuan">{product.unit}</td>
        <td data-label="Status"><span className={`status ${product.active ? 'positive' : 'status-off'}`}>{product.active ? 'Aktif' : 'Nonaktif'}</span></td>
        <td className="actions-col"><div className="row-actions"><button className="text-button" type="button" onClick={() => openEdit(product)} aria-label={`Ubah ${product.name}`}><PencilLine size={14} /> Ubah</button><button className={`text-button ${product.active ? 'danger' : ''}`} type="button" disabled={togglingId === product.id} onClick={() => void toggleProduct(product)} aria-label={`${product.active ? 'Nonaktifkan' : 'Aktifkan'} ${product.name}`}>{togglingId === product.id ? 'Menyimpan...' : product.active ? 'Nonaktifkan' : 'Aktifkan'}</button></div></td>
      </tr>)}</tbody></table>{!filtered.length && <div className="empty-state">{products.length ? 'Tidak ada produk yang cocok dengan pencarian atau kategori ini.' : 'Belum ada produk. Pilih "Tambah produk" untuk membuat produk pertama.'}</div>}</div>}
    </div>
    <button className="fab" type="button" onClick={openCreate} disabled={!categories.length} title={categories.length ? undefined : 'Buat kategori dulu di menu Kategori.'}><Plus size={20} strokeWidth={2.4} /> Tambah produk</button>
    {dialog && <FormDialog titleId="product-dialog-title" title={dialog.mode === 'create' ? 'Tambah produk' : `Ubah ${dialog.product.name}`} subtitle={dialog.mode === 'create' ? 'Harga tidak disimpan di katalog, kasir mengisinya saat transaksi.' : `SKU ${dialog.product.sku} dan satuan ${dialog.product.unit} tetap, supaya riwayat stok dan laporan tidak berubah.`} busy={saving} onClose={() => setDialog(null)} onSubmit={(event) => void submitProduct(event)}>
      <label>Kategori<select value={draft.categoryId} onChange={(event) => setDraft((current) => ({ ...current, categoryId: event.target.value }))} required><option value="">Pilih kategori</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
      {dialog.mode === 'create' && <div className="field-pair"><label>SKU<input value={draft.sku} onChange={(event) => setDraft((current) => ({ ...current, sku: event.target.value.toUpperCase() }))} placeholder="Contoh: KMJ-001" autoFocus required /></label><label>Satuan<input value={draft.unit} onChange={(event) => setDraft((current) => ({ ...current, unit: event.target.value }))} placeholder="pcs" required /></label></div>}
      <label>Nama produk<input value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Nama yang tampil di kasir" autoFocus={dialog.mode === 'edit'} required /></label>
      <label><span>Varian <small>(opsional)</small></span><input value={draft.variant} onChange={(event) => setDraft((current) => ({ ...current, variant: event.target.value }))} placeholder="Ukuran, warna, atau motif" /></label>
      {formError && <p className="form-error" role="alert">{formError}</p>}
      <div className="dialog-actions"><button type="button" className="button" onClick={() => setDialog(null)} disabled={saving}>Batal</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Menyimpan...' : dialog.mode === 'create' ? 'Simpan produk' : 'Simpan perubahan'}</button></div>
    </FormDialog>}
  </section>
}

function StockView({ profile, locations, lowStockThreshold }: { profile: Profile; locations: LocationOption[]; lowStockThreshold: number }) {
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
  const [adjustError, setAdjustError] = useState('')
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
    if (productResult.error || stockResult.error) setError('Stok tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.')
    else {
      setProducts((productResult.data ?? []) as ProductRecord[])
      setStocks((stockResult.data ?? []) as StockRecord[])
    }
    setLoading(false)
  }, [client, locationId, showAllLocations])

  useEffect(() => {
    if (!client) return
    void client.from('categories').select('id, name, active').eq('active', true).order('name').then(({ data, error }) => {
      if (!error) {
        const nextCategories = sortCategories((data ?? []) as CategoryRecord[])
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
    if (!Number.isInteger(quantity) || quantity < 0 || !reason.trim()) { setAdjustError('Jumlah fisik dan alasan wajib diisi.'); return }
    setSaving(true); setAdjustError(''); setError(''); setMessage('')
    const { error: adjustmentError } = await client.rpc('adjust_stock', { p_product_id: selected.product_id, p_location_id: selected.location_id, p_physical_quantity: quantity, p_reason: reason.trim() })
    setSaving(false)
    if (adjustmentError) { setAdjustError(adjustmentError.message); return }
    setMessage(`Stok ${selected.product?.name ?? 'produk'} disesuaikan menjadi ${formatNumber(quantity)}.`); setSelected(null); setPhysical(''); setReason(''); void loadStock(); window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  async function resetLocationStock() {
    if (!client || !locationId || locationId === 'all' || !canAdjust) return
    setResetting(true); setError(''); setMessage('')
    const { error: resetError } = await client.rpc('reset_location_stock', { p_location_id: locationId })
    setResetting(false)
    if (resetError) { setError(resetError.message); return }
    setMessage('Semua stok di lokasi ini berhasil diatur ke 0.')
    void loadStock()
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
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
  const lowStockCount = rows.filter((row) => row.quantity > 0 && row.quantity <= lowStockThreshold).length
  const emptyStockCount = rows.filter((row) => row.quantity <= 0).length
  const resetLocationName = allowedLocations.find((location) => location.id === locationId)?.name ?? 'lokasi ini'
  const locationLabel = (id: string) => allowedLocations.find((location) => location.id === id)?.name ?? 'Lokasi'

  return <section className="module-page stock-page">
    <div className="module-heading"><div><h1>Stok</h1><p className="subtitle">Saldo setiap produk per lokasi. Setiap penyesuaian tercatat di Audit Log.</p></div>{canAdjust && <button className="button button-secondary" type="button" disabled={resetting || locationId === 'all'} title={locationId === 'all' ? 'Pilih satu lokasi untuk mereset stok.' : undefined} onClick={() => setResetConfirmationOpen(true)}>{resetting ? 'Mereset...' : 'Reset stok ke 0'}</button>}</div>
    <div className="stock-summary" aria-label="Ringkasan stok">
      <div className="stock-summary-card"><span>Produk</span><strong>{loading ? '-' : formatNumber(totalProductCount)}</strong><small>Aktif di daftar ini</small></div>
      <div className="stock-summary-card"><span>Saldo total</span><strong>{loading ? '-' : formatNumber(totalStock)}</strong><small>Unit tercatat</small></div>
      <div className="stock-summary-card warning"><span>Perlu diisi</span><strong>{loading ? '-' : formatNumber(lowStockCount + emptyStockCount)}</strong><small>{formatNumber(emptyStockCount)} habis, {formatNumber(lowStockCount)} menipis (saldo {formatNumber(lowStockThreshold)} atau kurang)</small></div>
    </div>
    {error && <div className="data-error" role="alert">{error}</div>}{message && <div className="form-success operation-message" role="status">{message}</div>}
    <div className="panel table-panel stock-panel">
      <div className="stock-toolbar">
        <label className="filter-search list-search stock-search"><Search size={17} aria-hidden="true" /><span className="visually-hidden">Cari produk</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Cari SKU atau nama produk" /></label>
        <label className="stock-location">Lokasi<select value={locationId} onChange={(event) => setLocationId(event.target.value)} disabled={profile.role !== 'MASTER' && allowedLocations.length < 2}>{profile.role === 'MASTER' && <option value="all">Semua lokasi</option>}{allowedLocations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
      </div>
      {categories.length > 0 && <div className="category-pills compact" role="group" aria-label="Filter kategori stok">{[{ id: 'all', name: 'Semua' }, ...categories].map((category) => <button key={category.id} type="button" className={`category-pill ${selectedCategoryId === category.id ? 'active' : ''}`} aria-pressed={selectedCategoryId === category.id} onClick={() => setSelectedCategoryId(category.id)}>{category.name}</button>)}</div>}
      {loading ? <div className="empty-state" role="status">Memuat stok...</div> : <div className="table-wrap"><table className="stock-table"><thead><tr><th>Produk</th>{showAllLocations && <th>Lokasi</th>}<th className="numeric">Saldo</th><th>Status</th>{canAdjust && <th className="actions-col"><span className="visually-hidden">Aksi</span></th>}</tr></thead><tbody>{rows.map((row) => { const status = stockStatus(row.quantity, lowStockThreshold); return <tr key={`${row.location_id}:${row.product_id}`}>
        <td data-label="Produk"><strong>{row.product?.name}</strong><span className="table-subline">{row.product?.sku}</span></td>
        {showAllLocations && <td data-label="Lokasi">{locationLabel(row.location_id)}</td>}
        <td data-label="Saldo" className="numeric"><strong className={status === 'safe' ? '' : 'stock-low'}>{formatNumber(row.quantity)}</strong> <span className="table-subline-inline">{row.product?.unit}</span></td>
        <td data-label="Status"><span className={`badge badge-${status}`}>{STOCK_STATUS_LABELS[status]}</span></td>
        {canAdjust && <td className="actions-col"><button className="text-button" type="button" onClick={() => { setSelected(row); setPhysical(String(row.quantity)); setReason(''); setAdjustError('') }} aria-label={`Sesuaikan stok ${row.product?.name ?? ''}`}><PencilLine size={14} /> Sesuaikan</button></td>}
      </tr> })}</tbody></table>{!rows.length && <div className="empty-state">{query || selectedCategoryId !== 'all' ? 'Tidak ada produk yang cocok dengan pencarian atau kategori ini.' : 'Belum ada produk aktif. Tambahkan produk di menu Produk.'}</div>}</div>}
    </div>
    {selected && <FormDialog titleId="adjust-stock-title" title="Sesuaikan stok" subtitle={`${selected.product?.name ?? 'Produk'} di ${locationLabel(selected.location_id)}. Saldo sistem ${formatNumber(selected.quantity)} ${selected.product?.unit ?? 'unit'}.`} busy={saving} onClose={() => setSelected(null)} onSubmit={(event) => void adjustStock(event)}>
      <label>Jumlah fisik<input type="number" inputMode="numeric" min="0" value={physical} onChange={(event) => setPhysical(event.target.value)} autoFocus /></label>
      <label>Alasan<textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Contoh: hasil hitung ulang, barang rusak, atau hilang" /></label>
      {physical !== '' && Number.isInteger(Number(physical)) && Number(physical) !== selected.quantity && <p className="field-hint">Selisih {Number(physical) > selected.quantity ? '+' : ''}{formatNumber(Number(physical) - selected.quantity)} {selected.product?.unit ?? 'unit'} akan dicatat.</p>}
      {adjustError && <p className="form-error" role="alert">{adjustError}</p>}
      <div className="dialog-actions"><button type="button" className="button" onClick={() => setSelected(null)} disabled={saving}>Batal</button><button className="button button-primary" type="submit" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan penyesuaian'}</button></div>
    </FormDialog>}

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
  const [draftError, setDraftError] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [createError, setCreateError] = useState('')
  const [requestOpen, setRequestOpen] = useState(false)
  const [answeringId, setAnsweringId] = useState<string | null>(null)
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
      return quantity > 0 ? [{ ...product, detail: `Stok ${quantity} ${product.unit ?? 'unit'}` }] : []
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
    const transferColumns = 'id, source_location_id, destination_location_id, status, notes, created_at, requested_by, is_request, response_note'
    const [recentResult, waitingResult, productResult] = await Promise.all([
      client.from('stock_transfers').select(transferColumns).order('created_at', { ascending: false }).limit(50),
      // Unanswered requests stay on screen however many newer transfers there are.
      client.from('stock_transfers').select(transferColumns).eq('status', 'REQUESTED').order('created_at', { ascending: false }),
      client.from('products').select('id, sku, name, unit, variant, active, category_id').eq('active', true).order('name'),
    ])
    const loadedTransfers = Array.from(new Map([...(recentResult.data ?? []), ...(waitingResult.data ?? [])].map((transfer) => [transfer.id, transfer as TransferRecord])).values())
    // Only the lines of the transfers on screen: asking for the whole table stops at the API row limit.
    const itemResult = await client.from('stock_transfer_items').select('id, transfer_id, product_id, shipped_quantity, received_quantity, discrepancy_reason, requested_quantity').in('transfer_id', loadedTransfers.map((transfer) => transfer.id))
    if (recentResult.error || waitingResult.error || productResult.error || itemResult.error) setError('Data transfer tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.')
    else {
      const nextItems = (itemResult.data ?? []) as TransferItemRecord[]
      const loadedProducts = (productResult.data ?? []) as ProductRecord[]
      setTransfers(loadedTransfers)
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
    if (!source || !destination || source === destination || !productId || !Number.isInteger(amount) || amount <= 0) { setCreateError('Lokasi asal, tujuan, produk, dan jumlah wajib diisi.'); return }
    const availableStock = sourceStocksLocationId === source
      ? Number(sourceStocks.find((stock) => stock.product_id === productId)?.quantity ?? 0)
      : 0
    if (availableStock <= 0) { setCreateError('Produk ini tidak memiliki stok di lokasi asal.'); return }
    if (amount > availableStock) { setCreateError(`Jumlah transfer tidak boleh melebihi stok tersedia (${availableStock}).`); return }
    setSaving(true); setCreateError(''); setError(''); setMessage('')
    const { data: createdTransfer, error: createError } = await client.rpc('create_transfer', { p_source_location_id: source, p_destination_location_id: destination, p_items: [{ product_id: productId, quantity: amount }], p_notes: note.trim() || null })
    setSaving(false)
    if (createError) { setCreateError(createError.message); return }
    if (createdTransfer?.id) void sendTransferPush(createdTransfer.id, 'DRAFT')
    setCreateOpen(false)
    setMessage(`Draf transfer ke ${locations.find((location) => location.id === destination)?.name ?? 'lokasi tujuan'} dibuat. Lokasi tujuan perlu menyetujuinya.`); setProductId(''); setQuantity('1'); setNote(''); void loadTransfers()
  }

  // Locations may still be loading when the page mounts, so the source picked then can be empty.
  function chooseSource(nextSource: string) {
    setSource(nextSource)
    setProductId('')
    setDestination((current) => current && current !== nextSource && locations.some((location) => location.id === current) ? current : locations.find((location) => location.id !== nextSource)?.id ?? '')
  }

  function openCreateTransfer() {
    chooseSource(allowedSources.some((location) => location.id === source) ? source : allowedSources[0]?.id ?? '')
    setCreateError('')
    setProductId('')
    setQuantity('1')
    setNote('')
    setCreateOpen(true)
  }

  async function transition(transfer: TransferRecord, nextStatus: string) {
    if (!client) return
    setSaving(true); setError(''); setMessage('')
    const { error: transitionError } = await client.rpc('transition_transfer', { p_transfer_id: transfer.id, p_next_status: nextStatus, p_note: null })
    setSaving(false)
    if (transitionError) { setError(transitionError.message); return }
    void sendTransferPush(transfer.id, nextStatus)
    setMessage(`Status transfer sekarang ${transferStatusLabel(nextStatus)}.`); void loadTransfers(); window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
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
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  const locationName = (id: string) => locations.find((location) => location.id === id)?.name ?? 'Lokasi'
  const transferProductName = (id: string) => allTransferProducts.find((product) => product.id === id)?.name ?? products.find((product) => product.id === id)?.name ?? 'Produk'
  const actionFor = (transfer: TransferRecord, tab = transferTab) => {
    const canActAsSource = !isLocationUser || transfer.source_location_id === profile.location_id
    const canActAsDestination = !isLocationUser || transfer.destination_location_id === profile.location_id
    if (transfer.is_request && transfer.status === 'REQUESTED') return tab === 'outgoing' && canActAsSource ? 'ANSWER' : null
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
  async function cancelRequest(transfer: TransferRecord) {
    if (!client) return
    if (!window.confirm(`Batalkan permintaan ke ${locationName(transfer.source_location_id)}?`)) return
    setSaving(true); setError(''); setMessage('')
    const { error: cancelError } = await client.rpc('cancel_transfer_request', { p_transfer_id: transfer.id })
    setSaving(false)
    if (cancelError) { setError(requestErrorText(cancelError.message)); void loadTransfers(); return }
    void sendTransferPush(transfer.id, 'CANCELLED')
    setMessage('Permintaan dibatalkan.')
    void loadTransfers()
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  async function updateDraftTransfer(transfer: TransferRecord) {
    if (!client || transfer.status !== 'DRAFT') return
    const productIdValue = draftEditor.productId
    const quantityValue = Number(draftEditor.quantity)
    if (!productIdValue || !Number.isInteger(quantityValue) || quantityValue <= 0) {
      setDraftError('Pilih produk dan jumlah transfer yang valid sebelum menyimpan draf.')
      return
    }
    setSaving(true); setDraftError(''); setError(''); setMessage('')
    const { error: updateError } = await client.rpc('update_transfer_draft', {
      p_transfer_id: transfer.id,
      p_product_id: productIdValue,
      p_quantity: quantityValue,
      p_notes: draftEditor.note.trim() || null,
    })
    setSaving(false)
    if (updateError) { setDraftError(updateError.message); return }
    setEditingTransferId(null)
    setDraftEditor({ productId: '', quantity: '1', note: '' })
    setMessage('Draf transfer diperbarui.')
    void loadTransfers()
  }

  async function deleteDraftTransfer(transfer: TransferRecord) {
    if (!client || transfer.status !== 'DRAFT') return
    if (!window.confirm('Hapus draf transfer ini? Draf yang dihapus tidak bisa dikembalikan.')) return
    setSaving(true); setError(''); setMessage('')
    const { error: deleteError } = await client.rpc('delete_transfer_draft', { p_transfer_id: transfer.id })
    setSaving(false)
    if (deleteError) { setError(deleteError.message); return }
    setEditingTransferId(null)
    setDraftEditor({ productId: '', quantity: '1', note: '' })
    setMessage('Draf transfer dihapus.')
    void loadTransfers()
  }

  const startDraftEdit = (transfer: TransferRecord) => {
    const item = transferItems.find((entry) => entry.transfer_id === transfer.id)
    const product = item ? allTransferProducts.find((candidate) => candidate.id === item.product_id) ?? products.find((candidate) => candidate.id === item.product_id) : undefined
    setDraftError('')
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

  const transferActionLabels: Record<string, string> = {
    APPROVED: 'Setujui',
    SHIPPED: 'Kirim barang',
    RECEIVED: 'Terima barang',
    COMPLETED: 'Selesaikan',
  }

  // One cell per row: the next step of the transfer as the main button, draft edit and delete beside it.
  const renderTransferActions = (transfer: TransferRecord) => {
    const nextAction = actionFor(transfer)
    const draftManageable = transferTab === 'incoming' && canManageDraft(transfer)
    if (['COMPLETED', 'REJECTED', 'CANCELLED'].includes(transfer.status)) return <span className="muted-text">Tidak ada tindakan</span>
    if (nextAction === 'ANSWER') return <div className="row-actions"><button className="button button-primary button-compact" type="button" disabled={saving} onClick={() => { setError(''); setMessage(''); setAnsweringId(transfer.id) }}>Tinjau permintaan</button></div>
    if (transferTab === 'incoming' && transfer.is_request && transfer.status === 'REQUESTED' && (!isLocationUser || transfer.destination_location_id === profile.location_id)) return <div className="row-actions"><button className="text-button danger" type="button" disabled={saving} onClick={() => void cancelRequest(transfer)}>Batalkan permintaan</button></div>
    if (!nextAction && !draftManageable) return <span className="muted-text">Menunggu lokasi lain</span>
    return <div className="row-actions">
      {nextAction && <button className="button button-primary button-compact" type="button" disabled={saving} onClick={() => void (nextAction === 'RECEIVED' ? receiveTransfer(transfer) : transition(transfer, nextAction))}>{transferActionLabels[nextAction] ?? transferStatusLabel(nextAction)}</button>}
      {draftManageable && <button className="text-button" type="button" disabled={saving} onClick={() => startDraftEdit(transfer)} aria-label="Ubah draf transfer"><PencilLine size={14} /> Ubah</button>}
      {draftManageable && <button className="text-button danger" type="button" disabled={saving} onClick={() => void deleteDraftTransfer(transfer)} aria-label="Hapus draf transfer">Hapus</button>}
    </div>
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
    : transfers).filter((transfer) => (transfer.is_request && transfer.status === 'REQUESTED') || isInSelectedPeriod(transfer.created_at))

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
    draft: transfers.filter((transfer) => ['DRAFT', 'REQUESTED'].includes(transfer.status)).length,
    active: transfers.filter((transfer) => ['APPROVED', 'SHIPPED', 'RECEIVED'].includes(transfer.status)).length,
    received: transfers.filter((transfer) => transfer.status === 'COMPLETED').length,
  }

  const answeringTransfer = answeringId ? transfers.find((transfer) => transfer.id === answeringId) ?? null : null
  const editingTransfer = editingTransferId ? transfers.find((transfer) => transfer.id === editingTransferId) ?? null : null
  return <section className="module-page">
    <div className="module-heading"><div><h1>Transfer</h1><p className="subtitle">Kirim atau minta stok antarlokasi, lalu pantau sampai barang diterima.</p></div><div className="heading-actions"><button className="button" type="button" onClick={() => { setError(''); setMessage(''); setRequestOpen(true) }} disabled={locations.length < 2}>Minta barang</button><button className="button button-primary" type="button" onClick={openCreateTransfer} disabled={locations.length < 2} title={locations.length < 2 ? 'Transfer butuh minimal dua lokasi.' : undefined}><Plus size={16} /> Buat transfer</button></div></div>
    <div className="transfer-summary" aria-label="Ringkasan transfer"><div className="transfer-summary-card"><span>Menunggu persetujuan</span><strong>{transferSnapshot.draft}</strong><small>Draf dan permintaan barang</small></div><div className="transfer-summary-card"><span>Dalam proses</span><strong>{transferSnapshot.active}</strong><small>Disetujui, dikirim, atau diterima</small></div><div className="transfer-summary-card"><span>Selesai</span><strong>{transferSnapshot.received}</strong><small>Stok sudah berpindah</small></div></div>
    {isOperationalUser && <div className="report-mode-tabs"><button type="button" className={`report-mode-tab ${transferTab === 'incoming' ? 'active' : ''}`} onClick={() => setTransferTab('incoming')}>Transfer masuk<em className="transfer-tab-count">{incomingTransferCount}</em></button><button type="button" className={`report-mode-tab ${transferTab === 'outgoing' ? 'active' : ''}`} onClick={() => setTransferTab('outgoing')}>Transfer keluar<em className="transfer-tab-count">{outgoingTransferCount}</em></button></div>}
    {error && <div className="data-error" role="alert">{error}</div>}{message && <div className="form-success operation-message" role="status">{message}</div>}
    <div className="panel table-panel transfer-list-panel"><div className="panel-heading"><div><h2>Daftar transfer</h2><p>{loading ? 'Memuat...' : `${visibleTransfers.length} transfer pada periode ini`}</p></div><div className="transfer-period-filter"><label><span>Periode</span><select value={transferPeriod} onChange={(event) => setTransferPeriod(event.target.value as typeof transferPeriod)}><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option><option value="custom">Custom tanggal</option></select></label>{transferPeriod === 'custom' && <div className="transfer-custom-dates"><label><span>Dari</span><input type="date" value={transferCustomFrom} onChange={(event) => setTransferCustomFrom(event.target.value)} /></label><label><span>Sampai</span><input type="date" value={transferCustomTo} onChange={(event) => setTransferCustomTo(event.target.value)} /></label></div>}</div></div>
      {loading ? <div className="empty-state" role="status">Memuat transfer...</div> : <div className="table-wrap"><table className="transfer-list-table"><thead><tr><th>Rute</th><th>Produk dan jumlah</th><th>Status</th><th>Tanggal</th><th className="actions-col">Aksi</th></tr></thead><tbody>{visibleTransfers.map((transfer) => { const items = transferItems.filter((item) => item.transfer_id === transfer.id); return <tr key={transfer.id}>
        <td data-label="Rute"><strong>{locationName(transfer.source_location_id)} ke {locationName(transfer.destination_location_id)}</strong><small className="table-subline">{transfer.is_request ? `Permintaan ${locationName(transfer.destination_location_id)}${transfer.notes ? `: ${transfer.notes}` : ''}` : transfer.notes ?? 'Tanpa catatan'}</small>{transfer.response_note && <small className="table-subline">Jawaban {locationName(transfer.source_location_id)}: {transfer.response_note}</small>}</td>
        <td data-label="Produk">{!items.length ? '-' : <div className="transfer-items">{items.map((item) => { const product = allTransferProducts.find((candidate) => candidate.id === item.product_id); return <span key={item.id}><strong>{product?.name ?? 'Produk'}</strong> <span className="table-subline-inline">{item.shipped_quantity} {product?.unit ?? 'unit'}{item.requested_quantity && item.requested_quantity !== item.shipped_quantity ? ` (diminta ${item.requested_quantity})` : ''}</span></span> })}</div>}</td>
        <td data-label="Status"><span className={transferStatusClass(transfer.status)}>{transferStatusLabel(transfer.status)}</span></td>
        <td data-label="Tanggal">{new Date(transfer.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}</td>
        <td className="actions-col">{renderTransferActions(transfer)}</td>
      </tr> })}</tbody></table>{!visibleTransfers.length && <div className="empty-state">{transferPeriod === 'custom' && (!transferCustomFrom || !transferCustomTo) ? 'Isi tanggal Dari dan Sampai untuk melihat transfer.' : 'Belum ada transfer pada periode ini. Pilih "Buat transfer" untuk memindahkan stok.'}</div>}</div>}
    </div>
    {createOpen && <FormDialog titleId="create-transfer-title" title="Buat transfer" subtitle="Stok baru berpindah setelah barang dikirim. Lokasi tujuan menyetujui draf ini lebih dulu." busy={saving} onClose={() => setCreateOpen(false)} onSubmit={(event) => void createTransfer(event)}>
      <div className="field-pair"><label>Dari<select value={source} onChange={(event) => chooseSource(event.target.value)} disabled={!canChooseSource}>{allowedSources.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label><label>Ke<select value={destination} onChange={(event) => setDestination(event.target.value)}>{locations.filter((location) => location.id !== source).map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label></div>
      <ProductPicker products={products} value={productId} onChange={setProductId} emptyText={sourceStocksLocationId !== source ? 'Memuat stok lokasi asal...' : 'Tidak ada produk dengan stok di lokasi asal.'} />
      <label>Jumlah<input type="number" inputMode="numeric" min="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} required /></label>
      <label><span>Catatan <small>(opsional)</small></span><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Contoh: stok untuk promo akhir pekan" /></label>
      {createError && <p className="form-error" role="alert">{createError}</p>}
      <div className="dialog-actions"><button type="button" className="button" onClick={() => setCreateOpen(false)} disabled={saving}>Batal</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Menyimpan...' : 'Buat draf transfer'}</button></div>
    </FormDialog>}
    {requestOpen && <RequestTransferDialog locations={locations} products={allTransferProducts} ownLocationId={isLocationUser ? profile.location_id : null} onClose={() => setRequestOpen(false)} onSent={(transferId, sourceName) => { setRequestOpen(false); void sendTransferPush(transferId, 'REQUESTED'); setTransferTab('incoming'); setMessage(`Permintaan terkirim ke ${sourceName}. Tunggu persetujuannya di tab Transfer masuk.`); void loadTransfers(); window.dispatchEvent(new Event(DATA_CHANGED_EVENT)) }} />}
    {answeringTransfer && <AnswerRequestDialog key={answeringTransfer.id} transfer={answeringTransfer} items={transferItems.filter((item) => item.transfer_id === answeringTransfer.id)} products={allTransferProducts} locationName={locationName} onClose={() => { setAnsweringId(null); void loadTransfers() }} onAnswered={(approved) => { setAnsweringId(null); void sendTransferPush(answeringTransfer.id, approved ? 'APPROVED' : 'REJECTED'); setMessage(approved ? 'Permintaan disetujui. Tekan "Kirim barang" setelah barang siap.' : 'Permintaan ditolak. Peminta bisa membaca alasannya.'); void loadTransfers(); window.dispatchEvent(new Event(DATA_CHANGED_EVENT)) }} />}
    {editingTransfer && <FormDialog titleId="edit-transfer-title" title="Ubah draf transfer" subtitle={`${locationName(editingTransfer.source_location_id)} ke ${locationName(editingTransfer.destination_location_id)}`} busy={saving} onClose={() => setEditingTransferId(null)} onSubmit={(event) => { event.preventDefault(); void updateDraftTransfer(editingTransfer) }}>
      <ProductPicker products={allTransferProducts} value={draftEditor.productId} onChange={(nextProductId) => setDraftEditor((current) => ({ ...current, productId: nextProductId }))} emptyText="Belum ada produk aktif." />
      <label>Jumlah<input type="number" inputMode="numeric" min="1" value={draftEditor.quantity} onChange={(event) => setDraftEditor((current) => ({ ...current, quantity: event.target.value }))} autoFocus /></label>
      <label><span>Catatan <small>(opsional)</small></span><input value={draftEditor.note} onChange={(event) => setDraftEditor((current) => ({ ...current, note: event.target.value }))} /></label>
      {draftError && <p className="form-error" role="alert">{draftError}</p>}
      <div className="dialog-actions"><button type="button" className="button" onClick={() => setEditingTransferId(null)} disabled={saving}>Batal</button><button type="submit" className="button button-primary" disabled={saving}>{saving ? 'Menyimpan...' : 'Simpan draf'}</button></div>
    </FormDialog>}
  </section>
}

function AccessRestricted({ title, message }: { title: string; message: string }) {
  return <section className="module-page"><div className="module-heading"><div><h1>{title}</h1><p className="subtitle">{message}</p></div></div></section>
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
    window.addEventListener(DATA_CHANGED_EVENT, loadReport)
    return () => {
      window.clearTimeout(initialLoad)
      window.removeEventListener(DATA_CHANGED_EVENT, loadReport)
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
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }

  if (profile.role !== 'MASTER') return <AccessRestricted title="Akses dibatasi" message="Laporan dan koreksi transfer hanya tersedia untuk MASTER." />

  return <section className="module-page transfer-report-page">
    <div className="module-heading"><div><h1>Laporan Transfer</h1><p className="subtitle">Seluruh riwayat transfer, termasuk data lama. Koreksi transfer selesai akan menyesuaikan stok dan mencatat alasan.</p></div></div>
    <div className="transfer-report-filters" aria-label="Filter laporan transfer">
      <label>Cari transfer, lokasi, atau produk<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="ID, catatan, nama produk..." /></label>
      <label>Lokasi<select value={locationId} onChange={(event) => setLocationId(event.target.value)}><option value="all">Semua lokasi</option>{locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select></label>
      <label>Status<select value={status} onChange={(event) => setStatus(event.target.value)}><option value="all">Semua status</option>{['DRAFT', 'REQUESTED', 'APPROVED', 'SHIPPED', 'RECEIVED', 'COMPLETED', 'REJECTED', 'CANCELLED'].map((value) => <option key={value} value={value}>{transferStatusLabel(value)}</option>)}</select></label>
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
              <td><span className={`transfer-badge ${transfer.status.toLowerCase()}`}>{transferStatusLabel(transfer.status)}</span></td>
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
  const [reportCategories, setReportCategories] = useState<CategoryRecord[]>([])
  useEffect(() => {
    const client = supabase
    if (!client) return
    let mounted = true
    void client.from('categories').select('id, name, active').eq('active', true).then(({ data: categoryRows, error }) => {
      if (mounted && !error) setReportCategories(sortCategories((categoryRows ?? []) as CategoryRecord[]))
    })
    return () => { mounted = false }
  }, [])
  const [loadedSales, setLoadedSales] = useState<{ rangeKey: string; snapshot: ReportSalesSnapshot } | null>(null)
  const [salesErrorKey, setSalesErrorKey] = useState('')
  const [salesRefreshKey, setSalesRefreshKey] = useState(0)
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
  const hasValidExportPeriod = reportPeriod === 'monthly'
    ? /^(\d{4})-(0[1-9]|1[0-2])$/.test(reportMonth)
    : reportPeriod !== 'custom' || Boolean(reportCustomFrom && reportCustomTo && reportCustomFrom <= reportCustomTo)
  // Daily and weekly run until the end of today, so the range stays the same between renders.
  const queryEnd = new Date(periodEnd)
  if (reportPeriod === 'daily' || reportPeriod === 'weekly') queryEnd.setHours(23, 59, 59, 999)
  const salesFrom = hasValidExportPeriod ? periodStart.toISOString() : ''
  const salesTo = hasValidExportPeriod ? queryEnd.toISOString() : ''
  const salesRangeKey = hasValidExportPeriod ? `${salesFrom}|${salesTo}` : ''
  useEffect(() => {
    const refresh = () => setSalesRefreshKey((current) => current + 1)
    window.addEventListener(DATA_CHANGED_EVENT, refresh)
    return () => window.removeEventListener(DATA_CHANGED_EVENT, refresh)
  }, [])
  useEffect(() => {
    const client = supabase
    if (!client || reportMode !== 'penjualan' || !salesRangeKey) return
    let mounted = true
    void fetchSalesSnapshot(client, salesFrom, salesTo).then((snapshot) => {
      if (!mounted) return
      setLoadedSales({ rangeKey: salesRangeKey, snapshot })
      setSalesErrorKey('')
    }).catch(() => {
      if (mounted) setSalesErrorKey(salesRangeKey)
    })
    return () => { mounted = false }
  }, [reportMode, salesFrom, salesTo, salesRangeKey, salesRefreshKey])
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
  const reportPdfFilter: ReportExportFilter = {
    periodLabel: reportPeriodLabel,
    startTime: hasValidExportPeriod ? periodStart.getTime() : null,
    endTime: hasValidExportPeriod ? queryEnd.getTime() : null,
    locationIds: location === 'all' ? data.locations.map((item) => item.id) : [location],
    hasValidPeriod: hasValidExportPeriod,
  }
  const paymentMethodLabel = (method: string | null | undefined) => ({ CASH: 'Tunai', QRIS: 'QRIS', TRANSFER: 'Transfer', DEBIT: 'Debit', CREDIT: 'Kredit' }[method ?? ''] ?? 'Tidak diketahui')
  const salesReady = Boolean(salesRangeKey) && loadedSales?.rangeKey === salesRangeKey
  const salesError = Boolean(salesRangeKey) && salesErrorKey === salesRangeKey
  const salesLoading = Boolean(salesRangeKey) && !salesReady && !salesError
  const salesSnapshot = salesReady ? loadedSales?.snapshot : undefined
  const reportTransactions = salesSnapshot?.transactions ?? []
  const reportTransactionItems = salesSnapshot?.transactionItems ?? []
  const transactions = reportTransactions.filter((item) => !item.cancelled_at && (location === 'all' || item.location_id === location) && isInReportPeriod(item.created_at)).map((item) => ({ ...item, invoice_no: item.sale_type === 'FREE_SAMPLE' ? `${item.invoice_no} · ${saleTypeLabel(item.sale_type, item.marketplace_id, data.marketplaces)}` : `${item.invoice_no} · ${saleTypeLabel(item.sale_type, item.marketplace_id, data.marketplaces)} · ${paymentMethodLabel(item.payment_method)}` }))
  // Free samples leave stock but are not sales: they stay out of the count and the best seller.
  const paidTransactions = transactions.filter((item) => item.sale_type !== 'FREE_SAMPLE')
  const freeSampleCount = transactions.length - paidTransactions.length
  const transactionIds = new Set(paidTransactions.map((transaction) => transaction.id))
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
  const reportModes: Array<{ key: 'penjualan' | 'transfer-masuk' | 'transfer-keluar' | 'stok'; label: string }> = isOperationalUser ? [
    { key: 'penjualan', label: 'Penjualan' },
    { key: 'stok', label: 'Stok' },
  ] : []
  const stockCategories = [{ id: 'all', name: 'Semua' }, ...reportCategories.map(({ id, name }) => ({ id, name }))]
  const renderReportModeTabs = () => isOperationalUser && <><div className="report-mode-tabs">{reportModes.map((mode) => <button key={mode.key} type="button" className={`report-mode-tab ${reportMode === mode.key ? 'active' : ''}`} onClick={() => setReportMode(mode.key)}>{mode.label}</button>)}</div>{reportMode === 'stok' && <div className="category-pills report-stock-categories" aria-label="Filter kategori stok">{stockCategories.map((category) => <button key={category.id} type="button" className={`category-pill ${stockCategory === category.id ? 'active' : ''}`} onClick={() => setStockCategory(category.id)}>{category.name}</button>)}</div>}</>
  const scopedLocation = location === 'all' ? profile.location_id : location
  const transferDetailText = (transferId: string) => data.transferItems.filter((item) => item.transfer_id === transferId).map((item) => `${productName(item.product_id)} x${item.shipped_quantity}`).join(', ') || 'Detail produk belum tersedia'
  const modeTransfers = data.transfers.filter((transfer) => {
    const matchesLocation = !scopedLocation || transfer.source_location_id === scopedLocation || transfer.destination_location_id === scopedLocation
    const matchesMode = reportMode === 'transfer-masuk' ? transfer.destination_location_id === profile.location_id : transfer.source_location_id === profile.location_id
    return matchesLocation && matchesMode && isInReportPeriod(transfer.created_at)
  }).map((transfer) => ({ ...transfer, status: `${transferStatusLabel(transfer.status)} · ${transferDetailText(transfer.id)}` }))
  const stockByLocationAndProduct = new Map(data.stock.map((stock) => [`${stock.location_id}:${stock.product_id}`, Number(stock.quantity)]))
  const selectedStockLocations = location === 'all'
    ? stockReportLocations
    : stockReportLocations.filter((item) => item.id === location)
  const modeStock = selectedStockLocations.flatMap((stockLocation) => data.products
    .filter((product) => product.active && (stockCategory === 'all' || product.category_id === stockCategory))
    .map((product) => ({
      product_id: product.id,
      location_id: stockLocation.id,
      quantity: stockByLocationAndProduct.get(`${stockLocation.id}:${product.id}`) ?? 0,
      product,
    })))
  const selectedLocationStock = data.stock.filter((stock) => location === 'all' || stock.location_id === location)
  const stockSkuCount = data.products.filter((product) => product.active).length
  const stockTotalQuantity = selectedLocationStock.reduce((sum, stock) => sum + Number(stock.quantity), 0)
  const renderStockLocationFilter = () => reportMode === 'stok' && <label className="report-stock-location-filter"><span>Lokasi stok</span><select value={location} onChange={(event) => setLocation(event.target.value)}><option value="all">Semua lokasi</option>{stockReportLocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
  const renderReportPeriodFilter = () => {
    if (reportMode === 'stok') return renderStockLocationFilter()
    return <div className="report-period-filter"><label><span>{isOperationalUser ? 'Periode penjualan' : 'Periode laporan'}</span><select value={reportPeriod} onChange={(event) => setReportPeriod(event.target.value as typeof reportPeriod)}><option value="daily">Harian</option><option value="weekly">Mingguan</option><option value="monthly">Bulanan</option><option value="custom">Custom tanggal</option></select></label>{reportPeriod === 'monthly' && <label><span>Bulan laporan</span><input aria-label="Bulan laporan" type="month" max={`${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`} value={reportMonth} onChange={(event) => setReportMonth(event.target.value)} /></label>}{reportPeriod === 'custom' && <><label><span>Dari</span><input type="date" value={reportCustomFrom} onChange={(event) => setReportCustomFrom(event.target.value)} /></label><label><span>Sampai</span><input type="date" value={reportCustomTo} onChange={(event) => setReportCustomTo(event.target.value)} /></label></>}</div>
  }
  if (isOperationalUser && reportMode !== 'penjualan') {
    const isStockReport = reportMode === 'stok'
    const title = isStockReport ? 'Laporan stok' : reportMode === 'transfer-masuk' ? 'Transfer masuk' : 'Transfer keluar'
    return <section className="module-page reports-page"><div className="module-heading"><div><h1>{title}</h1><p className="subtitle">Data operasional sesuai lokasi Anda.</p></div>{renderReportPeriodFilter()}</div>{renderReportModeTabs()}{isStockReport && <div className="report-cards"><ReportStat label="Produk aktif" value={formatNumber(stockSkuCount)} note="Terdaftar di katalog" /><ReportStat label="Total stok" value={`${formatNumber(stockTotalQuantity)} pcs`} note={location === 'all' ? 'Semua lokasi stok' : locationName(location)} /></div>}<div className="panel table-panel"><div className="panel-heading"><div><h2>{isStockReport ? 'Stok per lokasi' : title}</h2><p>{isStockReport ? `${modeStock.length} baris stok` : `${modeTransfers.length} transfer tercatat`}</p></div></div><div className="table-wrap">{isStockReport ? <table className="card-table"><thead><tr><th>Produk</th><th>Lokasi</th><th>Jumlah</th><th>Status</th></tr></thead><tbody>{modeStock.map((stock) => <tr key={`${stock.location_id}:${stock.product_id}`}><td className="card-wide"><strong>{productName(stock.product_id)}</strong></td><td data-label="Lokasi">{locationName(stock.location_id)}</td><td data-label="Jumlah">{formatNumber(Number(stock.quantity))}</td><td data-label="Status"><span className={`badge badge-${stockStatus(Number(stock.quantity), data.lowStockThreshold)}`}>{STOCK_STATUS_LABELS[stockStatus(Number(stock.quantity), data.lowStockThreshold)]}</span></td></tr>)}</tbody></table> : <table className="card-table"><thead><tr><th>Transfer</th><th>Dari</th><th>Ke</th><th>Status</th><th>Tanggal</th></tr></thead><tbody>{modeTransfers.map((transfer) => <tr key={transfer.id}><td className="card-wide"><strong>{transfer.id.replace(/-/g, '').slice(0, 8).toUpperCase()}</strong></td><td data-label="Dari">{locationName(transfer.source_location_id)}</td><td data-label="Ke">{locationName(transfer.destination_location_id)}</td><td data-label="Status"><span className="transfer-badge">{transferStatusLabel(transfer.status)}</span></td><td data-label="Tanggal">{new Date(transfer.created_at).toLocaleString('id-ID')}</td></tr>)}</tbody></table>}{(isStockReport ? !modeStock.length : !modeTransfers.length) && <div className="empty-state">Belum ada data untuk mode laporan ini.</div>}</div></div></section>
  }
  const exportDisabled = !salesReady || salesError || !hasValidExportPeriod
  const exportSnapshot = salesSnapshot ?? { transactions: [], transactionItems: [] }
  return <section className="module-page"><div className="module-heading"><div><h1>{isOperationalUser ? 'Laporan operasional' : 'Laporan penjualan'}</h1><p className="subtitle">{isOperationalUser ? 'Data yang relevan sesuai lokasi dan peran Anda.' : 'Penjualan per periode dan lokasi.'}</p></div><div className="reports-actions">{renderReportPeriodFilter()}<label className="pos-location">Lokasi<select value={location} onChange={(event) => setLocation(event.target.value)} disabled={!canSelectReportLocation}>{canSelectReportLocation && <option value="all">Semua lokasi</option>}{reportLocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><button className="button button-secondary" type="button" disabled={exportDisabled} onClick={() => onDownloadCsv(reportPdfFilter, exportSnapshot)}><ArrowDownToLine size={16} /> CSV</button><button className="button button-secondary" type="button" disabled={exportDisabled} onClick={() => onDownloadPdf(reportPdfFilter, exportSnapshot)}><ArrowDownToLine size={16} /> PDF</button></div></div>{isOperationalUser && <div className="report-mode-tabs">{reportModes.map((mode) => <button key={mode.key} type="button" className={`report-mode-tab ${reportMode === mode.key ? 'active' : ''}`} onClick={() => setReportMode(mode.key)}>{mode.label}</button>)}</div>}{salesLoading && <div className="empty-state" role="status">Memuat laporan {reportPeriodLabel}...</div>}{salesError && <div className="data-error" role="alert">Laporan periode ini gagal dimuat. Periksa koneksi, lalu coba lagi. <button type="button" className="text-button" onClick={() => { setSalesErrorKey(''); setSalesRefreshKey((current) => current + 1) }}>Coba lagi</button></div>}<div className="report-cards"><ReportStat highlight label="Omzet" value={salesLoading ? 'Memuat...' : formatCurrency(revenue)} note={reportPeriod === 'monthly' ? selectedMonthLabel : 'Periode yang dipilih'} /><ReportStat label="Transaksi" value={salesLoading ? 'Memuat...' : formatNumber(paidTransactions.length)} note={freeSampleCount ? `${formatNumber(freeSampleCount)} free sample tidak dihitung` : reportPeriod === 'monthly' ? selectedMonthLabel : 'Periode yang dipilih'} /><ReportStat label="Produk terlaris" value={salesLoading ? 'Memuat...' : bestSellingProductName} note={bestSellingProductChange} /></div><div className="panel table-panel"><div className="panel-heading"><div><h2>Transaksi penjualan</h2><p>{salesLoading ? 'Memuat transaksi...' : `${transactions.length} transaksi`}</p></div></div><div className="table-wrap"><table className="card-table"><thead><tr><th>Invoice</th><th>Produk & Qty</th><th>Lokasi</th><th>Total</th><th>Waktu</th></tr></thead><tbody>{!salesLoading && !salesError && transactions.map((item) => { const details = reportItemsByTransaction.get(item.id) ?? []; return <tr key={item.id}><td className="card-wide"><strong>{item.invoice_no}</strong></td><td className="card-wide" data-label="Produk">{!details.length ? <span className="muted-text">-</span> : <div className="invoice-detail-list">{details.map((entry) => <span key={`${item.id}-${entry.product_id}`} className="invoice-detail-item"><span className="invoice-detail-name">{productName(entry.product_id)}</span><span className="invoice-detail-qty">Qty {entry.quantity}</span></span>)}</div>}</td><td data-label="Lokasi">{locationName(item.location_id)}</td><td data-label="Total"><strong>{formatCurrency(Number(item.grand_total))}</strong></td><td className="card-wide" data-label="Waktu">{new Date(item.created_at).toLocaleString('id-ID')}</td></tr> })}</tbody></table>{!salesLoading && !salesError && !transactions.length && <div className="empty-state">{reportPeriod === 'monthly' ? `Belum ada transaksi pada ${selectedMonthLabel}.` : 'Belum ada transaksi untuk filter ini.'}</div>}</div></div><SalesHistoryPanel profile={profile} locations={reportLocations} locationId={location} products={data.products} /></section>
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
        .select('id, invoice_no, location_id, edited_at, cancelled_at, subtotal, discount, grand_total, created_at, sale_type, transaction_items(product_id, quantity, unit_price, products(name, sku, active)), payments(method, paid_amount, change_amount)', { count: 'exact' })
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
  const visibleLoadError = client ? loadError : 'Koneksi belum tersedia, riwayat transaksi tidak dapat dimuat.'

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
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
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
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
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
              {canEdit && <td data-label="Aksi">{sale.cancelled_at ? <span className="muted-text">Tidak ada tindakan</span> : <div className="sale-history-actions"><button type="button" className="text-button" disabled={!payment || sale.sale_type === 'FREE_SAMPLE' || Boolean(cancellingSaleId)} title={sale.sale_type === 'FREE_SAMPLE' ? 'Free sample tidak bisa dikoreksi. Batalkan lalu catat ulang di Kasir.' : !payment ? 'Data pembayaran transaksi tidak ditemukan.' : undefined} onClick={(event) => openEditor(sale, event.currentTarget)}>Edit transaksi</button><button type="button" className="text-button danger" disabled={Boolean(cancellingSaleId)} onClick={() => void cancelSale(sale)}>{cancellingSaleId === sale.id ? 'Membatalkan...' : 'Batalkan'}</button></div>}</td>}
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
  const [unitCost, setUnitCost] = useState('')
  const [productId, setProductId] = useState('')
  const [selectedCategoryId, setSelectedCategoryId] = useState('all')
  const [categories, setCategories] = useState<CategoryRecord[]>([])
  const [products, setProducts] = useState<ProductRecord[]>([])
  const [productsLoading, setProductsLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [recent, setRecent] = useState<{ state: 'loading' | 'ready' | 'error'; lines: PurchaseLine[]; error: string }>({ state: 'loading', lines: [], error: '' })
  const [recentKey, setRecentKey] = useState(0)
  const client = supabase
  const canPurchase = profile.role === 'MASTER' || profile.role === 'WAREHOUSE'
  const purchaseLocations = profile.role === 'MASTER' ? locations : locations.filter((location) => location.id === profile.location_id)

  useEffect(() => {
    if (!client) return
    let mounted = true
    void Promise.all([
      client.from('categories').select('id, name, active').eq('active', true).order('name'),
      client.from('products').select('id, sku, name, unit, variant, active, category_id').eq('active', true).order('name'),
    ]).then(([categoryResult, productResult]) => {
      if (!mounted) return
      if (categoryResult.error || productResult.error) setError('Produk dan kategori tidak dapat dimuat. Periksa koneksi internet lalu coba lagi.')
      else {
        setCategories(sortCategories((categoryResult.data ?? []) as CategoryRecord[]))
        setProducts((productResult.data ?? []) as ProductRecord[])
        setError('')
      }
      setProductsLoading(false)
    })
    return () => { mounted = false }
  }, [client])
  useEffect(() => {
    let mounted = true
    void fetchPurchaseLines({ limit: 20 }).then((result) => { if (mounted) setRecent({ state: result.error ? 'error' : 'ready', lines: result.lines, error: result.error }) })
    return () => { mounted = false }
  }, [recentKey])
  useEffect(() => { if (!locationId && locations[0]?.id) setLocationId(locations[0].id) }, [locationId, locations])
  const visibleProducts = products.filter((product) => selectedCategoryId === 'all' || getProductCategoryId(product, categories) === selectedCategoryId)
  const quantityValue = Number(quantity)
  const costValue = unitCost === '' ? null : Number(unitCost)
  const nominal = costValue !== null && Number.isFinite(costValue) && Number.isInteger(quantityValue) && quantityValue > 0 ? costValue * quantityValue : null
  const productLabel = (id: string) => { const product = products.find((item) => item.id === id); return product ? product.name : 'Produk' }
  const locationLabel = (id: string) => locations.find((location) => location.id === id)?.name ?? 'Lokasi'

  async function savePurchase(event: FormEvent) {
    event.preventDefault()
    if (!client || !canPurchase || saving) return
    if (!supplier.trim() || !productId || !Number.isInteger(quantityValue) || quantityValue <= 0) { setError('Pemasok, produk, dan jumlah wajib diisi.'); return }
    if (costValue === null || !Number.isFinite(costValue) || costValue < 0) { setError('Isi harga beli per unit. Isi 0 bila barang diterima gratis.'); return }
    setSaving(true); setError(''); setMessage('')
    const { error: rpcError } = await client.rpc('record_purchase', { p_location_id: locationId, p_supplier: supplier.trim(), p_items: [{ product_id: productId, quantity: quantityValue, purchase_cost: costValue }] })
    setSaving(false)
    if (rpcError) { setError('Penerimaan barang gagal disimpan. Hanya peran Gudang atau Master yang bisa mencatatnya.'); return }
    setMessage(`${formatNumber(quantityValue)} ${productLabel(productId)} dari ${supplier.trim()} tersimpan senilai ${formatCurrency(costValue * quantityValue)}. Stok ${locationLabel(locationId)} bertambah.`)
    setProductId(''); setQuantity('1'); setUnitCost('')
    setRecentKey((current) => current + 1)
    window.dispatchEvent(new Event(DATA_CHANGED_EVENT))
  }
  if (!canPurchase) return <section className="module-page"><div className="module-heading"><div><h1>Akses terbatas</h1><p className="subtitle">Hanya MASTER dan WAREHOUSE yang dapat mencatat penerimaan barang.</p></div></div></section>
  return <section className="module-page">
    <div className="module-heading"><div><h1>Pembelian</h1><p className="subtitle">Catat barang masuk dari pemasok beserta harga belinya.</p></div><label className="pos-location">Lokasi<select value={locationId} onChange={(event) => setLocationId(event.target.value)} disabled={profile.role !== 'MASTER'}>{purchaseLocations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label></div>
    <form className="panel purchase-entry" onSubmit={(event) => void savePurchase(event)}>
      <div className="panel-heading"><div><h2>Penerimaan barang</h2><p>Stok {locationLabel(locationId)} bertambah setelah disimpan.</p></div></div>
      <div className="purchase-fields">
        <label className="purchase-supplier">Pemasok<input value={supplier} onChange={(event) => setSupplier(event.target.value)} placeholder="Nama pemasok" /></label>
        <label>Kategori<select value={selectedCategoryId} onChange={(event) => { setSelectedCategoryId(event.target.value); setProductId('') }} disabled={productsLoading}><option value="all">Semua kategori</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></label>
        <label className="purchase-product">Produk<select value={productId} onChange={(event) => setProductId(event.target.value)} disabled={productsLoading || !visibleProducts.length}><option value="">{productsLoading ? 'Memuat produk...' : visibleProducts.length ? 'Pilih produk' : 'Tidak ada produk'}</option>{visibleProducts.map((product) => <option key={product.id} value={product.id}>{product.sku} - {product.name}</option>)}</select></label>
        <label>Jumlah<input type="number" inputMode="numeric" min="1" value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>
        <label>Harga beli per unit (Rp)<input type="number" inputMode="numeric" min="0" value={unitCost} onChange={(event) => setUnitCost(event.target.value)} placeholder="Contoh: 45000" /></label>
      </div>
      <div className="purchase-summary"><div><span>Nominal pembelian</span><strong>{nominal === null ? 'Rp 0' : formatCurrency(nominal)}</strong></div><button className="button button-primary" type="submit" disabled={saving || productsLoading}>{saving ? 'Menyimpan...' : 'Simpan pembelian'}</button></div>
      {error && <p className="form-error" role="alert">{error}</p>}{message && <p className="form-success" role="status">{message}</p>}
    </form>
    <div className="panel table-panel">
      <div className="panel-heading"><div><h2>Pembelian terakhir</h2><p>20 penerimaan terbaru. Rekap per periode ada di Laporan Pembelian.</p></div></div>
      {recent.state === 'loading' ? <div className="empty-state" role="status">Memuat pembelian...</div> : recent.state === 'error' ? <div className="data-error" role="alert">{recent.error} <button type="button" className="text-button" onClick={() => { setRecent((current) => ({ ...current, state: 'loading' })); setRecentKey((current) => current + 1) }}>Coba lagi</button></div> : !recent.lines.length ? <div className="empty-state">Belum ada pembelian. Isi form di atas untuk mencatat barang masuk pertama.</div> : <div className="table-wrap"><table className="purchase-table"><thead><tr><th>Waktu</th><th>Pemasok</th><th>Lokasi</th><th>Produk</th><th className="numeric">Jumlah</th><th className="numeric">Harga/unit</th><th className="numeric">Nominal</th></tr></thead><tbody>{recent.lines.map((line) => { const lineValue = lineNominal(line); return <tr key={line.id}>
        <td data-label="Waktu">{new Date(line.receivedAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
        <td data-label="Pemasok"><strong>{line.supplier}</strong></td>
        <td data-label="Lokasi">{locationLabel(line.locationId)}</td>
        <td data-label="Produk">{productLabel(line.productId)}</td>
        <td data-label="Jumlah" className="numeric">{formatNumber(line.quantity)}</td>
        <td data-label="Harga/unit" className="numeric">{line.unitCost === null ? <span className="muted-text">Belum dicatat</span> : formatCurrency(line.unitCost)}</td>
        <td data-label="Nominal" className="numeric"><strong>{lineValue === null ? '-' : formatCurrency(lineValue)}</strong></td>
      </tr> })}</tbody></table></div>}
    </div>
  </section>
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
  store_address: '',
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

  return <section className="module-page"><div className="module-heading"><div><h1>Pelanggan</h1><p className="subtitle">Simpan data pelanggan grosir dan tetap.</p></div></div>{canManageCustomers ? <div className="panel"><div className="panel-heading"><div><h2>{form.id ? 'Edit pelanggan' : 'Tambah pelanggan baru'}</h2><p>Hanya MASTER atau WAREHOUSE yang dapat mengelola data pelanggan.</p></div></div><form className="customer-form" onSubmit={handleSubmit}><div className="two-col"><label>Nama lengkap<input value={form.full_name} onChange={(event) => setForm((current) => ({ ...current, full_name: event.target.value }))} placeholder="Nama pelanggan" /></label><label>Segmen<select value={form.segment} onChange={(event) => setForm((current) => ({ ...current, segment: event.target.value }))}><option value="Retail">Retail</option><option value="Reseller">Reseller</option><option value="B2B">B2B</option><option value="UMKM">UMKM</option></select></label></div><div className="two-col"><label>Telepon<input value={form.phone} onChange={(event) => setForm((current) => ({ ...current, phone: event.target.value }))} placeholder="08xxxxxxxxxx" /></label><label>Status<select value={form.status} onChange={(event) => setForm((current) => ({ ...current, status: event.target.value }))}><option value="Aktif">Aktif</option><option value="Potensial">Potensial</option><option value="VIP">VIP</option><option value="Nonaktif">Nonaktif</option></select></label></div><div className="two-col"><label>Email<input type="email" value={form.email} onChange={(event) => setForm((current) => ({ ...current, email: event.target.value }))} placeholder="nama@email.com" /></label><label>Alamat<textarea rows={2} value={form.address} onChange={(event) => setForm((current) => ({ ...current, address: event.target.value }))} placeholder="Alamat lengkap pelanggan" /></label></div><label>Catatan<textarea rows={3} value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} placeholder="Catatan pelanggan, preferensi, atau histori transaksi" /></label><div className="toggle-row"><span>Status aktif</span><button type="button" className={`toggle-control ${form.active ? 'enabled' : 'disabled'}`} onClick={() => setForm((current) => ({ ...current, active: !current.active }))}><span className="toggle-thumb" /></button></div>{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}<div className="inline-actions"><button className="button button-primary" type="submit" disabled={loading}>{loading ? 'Menyimpan...' : form.id ? 'Simpan perubahan' : 'Tambah pelanggan'}</button>{form.id && <button type="button" className="button button-secondary" onClick={() => setForm({ id: '', full_name: '', segment: 'Retail', phone: '', email: '', address: '', status: 'Aktif', notes: '', active: true })}>Batal</button>}</div></form></div> : <div className="panel"><div className="panel-heading"><div><h2>Mode baca</h2><p>Hanya MASTER atau WAREHOUSE yang dapat mengedit pelanggan.</p></div></div></div>}<div className="panel table-panel"><div className="panel-heading"><div><h2>Daftar pelanggan</h2><p>{customers.length} pelanggan terdaftar</p></div></div><div className="table-wrap"><table><thead><tr><th>Nama</th><th>Segmen</th><th>Alamat</th><th>Kontak</th><th>Status</th>{canManageCustomers && <th>Aksi</th>}</tr></thead><tbody>{customers.map((customer) => <tr key={customer.id}><td><strong>{customer.full_name}</strong>{customer.notes && <div className="muted-text">{customer.notes}</div>}</td><td>{customer.segment}</td><td>{customer.address ?? '-'}</td><td>{customer.phone ?? '-'}<br />{customer.email ?? '-'}</td><td><span className={`status ${customer.active ? 'positive' : 'negative'}`}><i></i>{customer.status || (customer.active ? 'Aktif' : 'Nonaktif')}</span></td>{canManageCustomers && <td><div className="inline-actions compact"><button type="button" className="text-button" onClick={() => setForm({ id: customer.id, full_name: customer.full_name, segment: customer.segment, phone: customer.phone ?? '', email: customer.email ?? '', address: customer.address ?? '', status: customer.status || 'Aktif', notes: customer.notes ?? '', active: customer.active })}>Edit</button><button type="button" className="text-button danger" onClick={() => void handleDelete(customer.id)}>Hapus</button></div></td>}</tr>)}</tbody></table></div></div></section>
}

function TeamAccessView({ profile, locations }: { profile: Profile; locations: LocationOption[] }) {
  const client = supabase
  const canManageTeam = profile.role === 'MASTER'
  // create-team-member ships together with the marketplace migrations.
  const canCreateAccounts = useMarketplaceSupport() && canManageTeam
  const [members, setMembers] = useState<Array<TeamMemberRecord>>([])
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [newCredentials, setNewCredentials] = useState<Credentials | null>(null)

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
      const withoutLocation = role === 'MASTER' || role === 'OWNER' || (role === 'WAREHOUSE' && !locationIsWarehouse)
      return { ...item, role, location_id: withoutLocation ? null : item.location_id }
    }))
  }

  return <section className="module-page"><div className="module-heading"><div><h1>Akses tim</h1><p className="subtitle">Atur peran, lokasi kerja, dan status setiap akun.</p></div></div>{!canManageTeam ? <div className="panel"><div className="panel-heading"><div><h2>Mode baca</h2><p>Hanya MASTER yang dapat mengedit akses tim.</p></div></div></div> : null}{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}{canCreateAccounts && <div className="panel team-add-panel"><div className="panel-heading"><div><h2>Tambah anggota</h2><p>Buat akun untuk kasir, gudang, atau pemilik. Data masuk tampil sekali setelah akun dibuat.</p></div></div>{newCredentials ? <CredentialNotice credentials={newCredentials} intro={`Akun ${newCredentials.fullName} sudah dibuat.`} onClose={() => setNewCredentials(null)} /> : <AddMemberForm locations={locations} roles={['RUKO', 'WAREHOUSE', 'LIVE', 'OWNER']} onCreated={(credentials) => { setNewCredentials(credentials); void loadMembers() }} />}</div>}<div className="panel table-panel"><div className="panel-heading"><div><h2>Daftar akses</h2><p>{members.length} anggota</p></div></div><div className="table-wrap"><table><thead><tr><th>Nama</th><th>Peran</th><th>Lokasi</th><th>Status</th>{canManageTeam && <th>Aksi</th>}</tr></thead><tbody>{members.map((member) => <tr key={member.id}><td><strong>{member.full_name}</strong></td><td>{canManageTeam ? <select value={member.role} aria-label={`Peran ${member.full_name}`} onChange={(event) => updateMemberRole(member.id, event.target.value as Profile['role'])}>{(Object.keys(ROLE_LABELS) as Array<Profile['role']>).map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}</select> : ROLE_LABELS[member.role]}</td><td>{canManageTeam ? <select value={member.location_id ?? ''} disabled={member.role === 'MASTER' || member.role === 'OWNER'} aria-label={`Lokasi ${member.full_name}`} onChange={(event) => setMembers((current) => current.map((item) => item.id === member.id ? { ...item, location_id: event.target.value || null } : item))}><option value="">{member.role === 'WAREHOUSE' ? 'Pilih gudang' : 'Semua lokasi'}</option>{locations.filter((location) => member.role !== 'WAREHOUSE' || location.kind === 'WAREHOUSE').map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}</select> : (locations.find((location) => location.id === member.location_id)?.name ?? 'Semua lokasi')}</td><td>{canManageTeam ? <div className="toggle-row compact"><button type="button" className={`toggle-control ${member.active ? 'enabled' : 'disabled'}`} onClick={() => setMembers((current) => current.map((item) => item.id === member.id ? { ...item, active: !item.active } : item))}><span className="toggle-thumb" /></button><span>{member.active ? 'Aktif' : 'Nonaktif'}</span></div> : (member.active ? 'Aktif' : 'Nonaktif')}</td>{canManageTeam && <td><button type="button" className="button button-primary" onClick={() => void updateMember(member)}>Simpan</button></td>}</tr>)}</tbody></table></div></div></section>
}

function SettingsView({ profile }: { profile: Profile }) {
  const client = supabase
  const canManageSettings = profile.role === 'MASTER'
  const marketplaceSupport = useMarketplaceSupport()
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

  return <section className="module-page"><div className="module-heading"><div><h1>Pengaturan</h1><p className="subtitle">Konfigurasi dasar operasional toko.</p></div></div>{canManageSettings && marketplaceSupport && <MarketplaceSettings />}{!canManageSettings ? <div className="panel"><div className="panel-heading"><div><h2>Mode baca</h2><p>Hanya MASTER yang dapat mengubah pengaturan.</p></div></div></div> : null}<div className="panel"><div className="panel-heading"><div><h2>Konfigurasi toko</h2><p>{canManageSettings ? 'Ubah pengaturan operasional toko.' : 'Lihat konfigurasi yang berlaku saat ini.'}</p></div></div>{canManageSettings ? <form onSubmit={handleSave} className="settings-form"><div className="two-col"><label>Batas stok menipis (pcs)<input type="number" min="0" value={form.low_stock_threshold ?? '5'} onChange={(event) => setForm((current) => ({ ...current, low_stock_threshold: event.target.value }))} /></label><label>Mata uang<input value={form.currency ?? 'IDR'} onChange={(event) => setForm((current) => ({ ...current, currency: event.target.value }))} /></label></div><div className="two-col"><label>Satuan bawaan<input value={form.default_unit ?? 'pcs'} onChange={(event) => setForm((current) => ({ ...current, default_unit: event.target.value }))} /></label><label>Alamat toko<input value={form.store_address ?? ''} onChange={(event) => setForm((current) => ({ ...current, store_address: event.target.value }))} /></label></div>{error && <p className="form-error">{error}</p>}{message && <p className="form-success">{message}</p>}<button className="button button-primary" type="submit" disabled={loading}>{loading ? 'Menyimpan...' : 'Simpan pengaturan'}</button></form> : <div className="table-wrap"><table><thead><tr><th>Pengaturan</th><th>Nilai</th></tr></thead><tbody>{Object.entries(form).map(([key, value]) => <tr key={key}><td>{key === 'low_stock_threshold' ? 'Batas stok menipis (pcs)' : key === 'default_unit' ? 'Satuan bawaan' : key === 'currency' ? 'Mata uang' : 'Alamat toko'}</td><td><strong>{value}</strong></td></tr>)}</tbody></table></div>}</div></section>
}

function ReportStat({ label, value, note, highlight = false }: { label: string; value: string; note: string; highlight?: boolean }) {
  return <article className={`metric ${highlight ? 'metric-highlight' : ''}`}><p>{label}</p><strong title={value}>{value}</strong><small>{note}</small></article>
}


export default App
