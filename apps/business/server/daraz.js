import crypto from 'node:crypto'
import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from '../../../core/files.js'

const BIZ_DIR = path.join(DATA_DIR, 'business')
const AUTH_FILE = path.join(BIZ_DIR, 'daraz-auth.json')
const CACHE_FILE = path.join(BIZ_DIR, 'daraz-cache.json')
const AUTHORIZE_MS = 15 * 60 * 1000
const colFile = name => path.join(BIZ_DIR, `${name}.json`)

export const DARAZ_REGIONS = {
  bd: { id: 'bd', label: 'Bangladesh (daraz.com.bd)', api: 'https://api.daraz.com.bd/rest', oauth: 'https://api.daraz.com.bd/oauth/authorize', shop: 'https://www.daraz.com.bd', currency: 'BDT' },
  pk: { id: 'pk', label: 'Pakistan (daraz.pk)', api: 'https://api.daraz.pk/rest', oauth: 'https://api.daraz.pk/oauth/authorize', shop: 'https://www.daraz.pk', currency: 'PKR' },
  lk: { id: 'lk', label: 'Sri Lanka (daraz.lk)', api: 'https://api.daraz.lk/rest', oauth: 'https://api.daraz.lk/oauth/authorize', shop: 'https://www.daraz.lk', currency: 'LKR' },
  np: { id: 'np', label: 'Nepal (daraz.com.np)', api: 'https://api.daraz.com.np/rest', oauth: 'https://api.daraz.com.np/oauth/authorize', shop: 'https://www.daraz.com.np', currency: 'NPR' },
  mm: { id: 'mm', label: 'Myanmar (shop.com.mm)', api: 'https://api.shop.com.mm/rest', oauth: 'https://api.shop.com.mm/oauth/authorize', shop: 'https://www.shop.com.mm', currency: 'MMK' }
}

const str = (v, max = 300) => String(v ?? '').trim().slice(0, max)
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
const uid = () => crypto.randomBytes(6).toString('hex')

function getRegion(id) {
  return DARAZ_REGIONS[id] || DARAZ_REGIONS.bd
}

async function readAuth() {
  const saved = await readJson(AUTH_FILE, null)
  return {
    region: 'bd',
    appKey: '',
    appSecret: '',
    redirectUri: '',
    accessToken: '',
    refreshToken: '',
    expiresAt: 0,
    refreshExpiresAt: 0,
    account: '',
    accountId: '',
    country: '',
    seller: null,
    metrics: null,
    updatedAt: 0,
    ...(saved && typeof saved === 'object' ? saved : {})
  }
}

async function writeAuth(data) {
  await atomicWrite(AUTH_FILE, JSON.stringify({ ...data, updatedAt: Date.now() }, null, 2), { mode: 0o600 })
}

async function readCache() {
  const saved = await readJson(CACHE_FILE, null)
  return saved && typeof saved === 'object' ? saved : { lastSyncAt: 0, summary: null, payouts: [], transactions: [] }
}

async function writeCache(data) {
  await atomicWrite(CACHE_FILE, JSON.stringify(data, null, 2))
}

export function signDarazRequest(apiPath, params, appSecret) {
  const keys = Object.keys(params)
    .filter(k => k !== 'sign' && params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
  let base = apiPath
  for (const k of keys) base += k + String(params[k])
  return crypto.createHmac('sha256', appSecret).update(base, 'utf8').digest('hex').toUpperCase()
}

export function buildOAuthUrl(regionId, appKey, redirectUri) {
  if (!appKey) return ''
  const reg = getRegion(regionId)
  const u = new URL(reg.oauth)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('force_auth', 'true')
  u.searchParams.set('redirect_uri', redirectUri)
  u.searchParams.set('client_id', appKey)
  return u.href
}

async function rawDarazCall(apiPath, { method = 'GET', params = {}, auth, needToken = true, timeoutMs = 15000 } = {}) {
  if (!auth.appKey || !auth.appSecret) throw httpError(400, 'Daraz App Key and App Secret are required')
  if (needToken && !auth.accessToken) throw httpError(400, 'Daraz Access Token is missing. Authorize with Daraz first.')

  const reg = getRegion(auth.region)
  const allParams = {
    app_key: auth.appKey,
    timestamp: String(Date.now()),
    sign_method: 'sha256'
  }
  if (needToken) allParams.access_token = auth.accessToken
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') allParams[k] = String(v)
  }
  allParams.sign = signDarazRequest(apiPath, allParams, auth.appSecret)

  const upper = method.toUpperCase()
  const qs = new URLSearchParams(allParams).toString()
  const url = upper === 'GET' ? `${reg.api}${apiPath}?${qs}` : `${reg.api}${apiPath}`

  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      method: upper,
      signal: ctrl.signal,
      headers: upper === 'POST'
        ? { 'content-type': 'application/x-www-form-urlencoded;charset=utf-8', 'user-agent': 'AION/1.0' }
        : { 'user-agent': 'AION/1.0' },
      body: upper === 'POST' ? qs : undefined
    })
    const text = await res.text()
    let json = null
    try { json = JSON.parse(text) } catch {}
    if (!json) throw httpError(502, `Daraz API returned non-JSON (HTTP ${res.status})`)
    if (json.code && String(json.code) !== '0') {
      throw httpError(400, `Daraz API [${json.code}]: ${json.message || json.detail || 'Request failed'}`)
    }
    return json
  } catch (e) {
    if (e.status) throw e
    throw httpError(502, e.name === 'AbortError' ? 'Daraz API timed out' : `Daraz API error: ${e.message}`)
  } finally {
    clearTimeout(timer)
  }
}

export async function darazRequest(apiPath, opts = {}) {
  let auth = await readAuth()
  const needToken = opts.needToken !== false
  if (needToken && auth.refreshToken && auth.expiresAt && Date.now() > auth.expiresAt - 300000) {
    try {
      await refreshDarazToken()
      auth = await readAuth()
    } catch {}
  }
  return rawDarazCall(apiPath, { ...opts, auth, needToken })
}

async function updateDarazChannelRecord(patch = {}) {
  const list = await readJson(colFile('channels'), null)
  if (!Array.isArray(list) || !list.length) return
  const idx = list.findIndex(c => c.id === 'daraz')
  if (idx < 0) return
  const c = list[idx]
  const prevInteg = c.integration || {}
  const nextInteg = {
    ...prevInteg,
    ...(patch.integration || {}),
    checklist: { ...(prevInteg.checklist || {}), ...(patch.integration?.checklist || {}) }
  }
  list[idx] = {
    ...c,
    ...(patch.url !== undefined ? { url: patch.url } : {}),
    ...(patch.handle !== undefined ? { handle: patch.handle } : {}),
    ...(patch.followers !== undefined ? { followers: patch.followers } : {}),
    ...(patch.metricValue !== undefined ? { metricValue: patch.metricValue } : {}),
    integration: nextInteg,
    updatedAt: Date.now()
  }
  await atomicWrite(colFile('channels'), JSON.stringify(list, null, 2), { mode: 0o600 })
}

export async function getDarazStatus(host = '') {
  const auth = await readAuth()
  const cache = await readCache()
  const reg = getRegion(auth.region)
  const fallbackCb = host ? `https://${host}/api/business/daraz/callback` : 'https://localhost:9999/api/business/daraz/callback'
  const callbackUrl = auth.redirectUri || fallbackCb
  const configured = Boolean(auth.appKey && auth.appSecret)
  const hasToken = Boolean(auth.accessToken)
  const tokenExpired = Boolean(hasToken && auth.expiresAt && Date.now() >= auth.expiresAt)
  return {
    region: reg.id,
    regionLabel: reg.label,
    apiBase: reg.api,
    regions: Object.values(DARAZ_REGIONS).map(({ id, label, currency }) => ({ id, label, currency })),
    appKey: auth.appKey || '',
    hasSecret: Boolean(auth.appSecret),
    configured,
    hasToken,
    tokenExpired,
    connected: Boolean(configured && hasToken && !tokenExpired),
    tokenExpiresAt: auth.expiresAt || 0,
    refreshExpiresAt: auth.refreshExpiresAt || 0,
    account: auth.account || '',
    accountId: auth.accountId || '',
    country: auth.country || reg.id.toUpperCase(),
    seller: auth.seller || null,
    metrics: auth.metrics || null,
    callbackUrl,
    oauthUrl: configured && callbackUrl.startsWith('https://') ? buildOAuthUrl(reg.id, auth.appKey, callbackUrl) : '',
    lastSyncAt: cache.lastSyncAt || 0,
    lastSyncSummary: cache.summary || null
  }
}

export async function saveDarazConfig(body = {}) {
  const prev = await readAuth()
  const region = DARAZ_REGIONS[body.region] ? body.region : (prev.region || 'bd')
  const appKey = str(body.appKey ?? prev.appKey, 120)
  const appSecret = body.clearSecret ? '' : (str(body.appSecret, 200) || prev.appSecret || '')
  const rawRedirect = body.redirectUri !== undefined ? str(body.redirectUri, 400) : (prev.redirectUri || '')
  if (rawRedirect && !/^https:\/\/.+/i.test(rawRedirect)) {
    throw httpError(400, 'Daraz OAuth Callback URL must start with https://')
  }
  const accessToken = body.clearToken ? '' : (str(body.accessToken, 400) || prev.accessToken || '')
  const refreshToken = body.clearToken ? '' : (str(body.refreshToken, 400) || prev.refreshToken || '')
  const next = {
    ...prev,
    region,
    appKey,
    appSecret,
    redirectUri: rawRedirect,
    accessToken,
    refreshToken,
    expiresAt: body.accessToken ? 0 : prev.expiresAt
  }
  await writeAuth(next)

  const reg = getRegion(region)
  if (appKey && appSecret && accessToken) {
    try {
      const check = await verifyDarazConnection()
      return { ...(await getDarazStatus()), verified: check.ok, verifyMsg: check.msg }
    } catch (e) {
      await updateDarazChannelRecord({
        integration: {
          status: 'configured',
          mode: 'api',
          apiEndpoint: reg.api,
          lastCheckedAt: Date.now(),
          lastCheckOk: false,
          lastCheckMsg: e.message
        }
      })
      return { ...(await getDarazStatus()), verified: false, verifyMsg: e.message }
    }
  }

  await updateDarazChannelRecord({
    integration: {
      status: appKey ? 'configured' : 'not_connected',
      mode: appKey ? 'api' : 'manual',
      apiEndpoint: reg.api,
      lastCheckedAt: Date.now(),
      lastCheckOk: false,
      lastCheckMsg: appKey && appSecret ? 'App credentials saved · Click Authorize on Daraz to connect' : 'Enter Daraz App Key & App Secret'
    }
  })
  return getDarazStatus()
}

function extractAuthCode(raw) {
  const s = str(raw, 1000)
  if (!s) return ''
  if (/^https?:\/\//i.test(s)) {
    try { return str(new URL(s).searchParams.get('code'), 300) } catch {}
  }
  const m = s.match(/(?:^|[?&])code=([^&\s#]+)/i)
  return str(m ? decodeURIComponent(m[1]) : s, 300)
}

let authorizeUntil = 0

export function startDarazAuthorize() {
  authorizeUntil = Date.now() + AUTHORIZE_MS
  return { ok: true }
}

export async function finishDarazAuthorize(code) {
  if (Date.now() > authorizeUntil) throw httpError(403, 'Press Authorize on Daraz in AION first')
  authorizeUntil = 0
  return exchangeDarazCode(code)
}

export async function exchangeDarazCode(code) {
  const cleanCode = extractAuthCode(code)
  if (!cleanCode) throw httpError(400, 'Authorization code is required (paste the code or full redirected URL)')
  const auth = await readAuth()
  if (!auth.appKey || !auth.appSecret) throw httpError(400, 'Save your Daraz App Key and App Secret first')

  const res = await rawDarazCall('/auth/token/create', {
    method: 'POST',
    params: { code: cleanCode },
    auth,
    needToken: false
  })
  const now = Date.now()
  const expiresIn = num(res.expires_in, 0)
  const refreshExpiresIn = num(res.refresh_expires_in, 0)
  const next = {
    ...auth,
    accessToken: str(res.access_token, 400),
    refreshToken: str(res.refresh_token, 400),
    expiresAt: expiresIn > 0 ? now + expiresIn * 1000 : 0,
    refreshExpiresAt: refreshExpiresIn > 0 ? now + refreshExpiresIn * 1000 : 0,
    account: str(res.account, 160),
    accountId: str(res.account_id, 120),
    country: str(res.country, 20)
  }
  await writeAuth(next)
  const verified = await verifyDarazConnection().catch(e => ({ ok: false, msg: e.message }))
  return { ...(await getDarazStatus()), verified: verified.ok, verifyMsg: verified.msg }
}

export async function refreshDarazToken() {
  const auth = await readAuth()
  if (!auth.refreshToken) throw httpError(400, 'No Daraz refresh token saved. Re-authorize on Daraz.')
  const res = await rawDarazCall('/auth/token/refresh', {
    method: 'POST',
    params: { refresh_token: auth.refreshToken },
    auth,
    needToken: false
  })
  const now = Date.now()
  const expiresIn = num(res.expires_in, 0)
  const refreshExpiresIn = num(res.refresh_expires_in, 0)
  const next = {
    ...auth,
    accessToken: str(res.access_token, 400) || auth.accessToken,
    refreshToken: str(res.refresh_token, 400) || auth.refreshToken,
    expiresAt: expiresIn > 0 ? now + expiresIn * 1000 : auth.expiresAt,
    refreshExpiresAt: refreshExpiresIn > 0 ? now + refreshExpiresIn * 1000 : auth.refreshExpiresAt
  }
  await writeAuth(next)
  return getDarazStatus()
}

export async function disconnectDaraz() {
  const prev = await readAuth()
  await writeAuth({
    ...prev,
    accessToken: '',
    refreshToken: '',
    expiresAt: 0,
    refreshExpiresAt: 0,
    seller: null,
    metrics: null
  })
  await updateDarazChannelRecord({
    integration: {
      status: prev.appKey ? 'configured' : 'not_connected',
      lastCheckedAt: Date.now(),
      lastCheckOk: false,
      lastCheckMsg: 'Disconnected from Daraz Open Platform'
    }
  })
  return getDarazStatus()
}

export async function getDarazSeller() {
  const [sellerRes, metricsRes] = await Promise.all([
    darazRequest('/seller/get', { method: 'GET' }),
    darazRequest('/seller/metrics/get', { method: 'GET' }).catch(() => null)
  ])
  const seller = sellerRes?.data || null
  const metrics = metricsRes?.data || null
  const auth = await readAuth()
  await writeAuth({ ...auth, seller, metrics })
  return { seller, metrics }
}

export async function verifyDarazConnection() {
  const auth = await readAuth()
  if (!auth.appKey || !auth.appSecret || !auth.accessToken) {
    return { ok: false, msg: 'Daraz API credentials or access token missing' }
  }
  let seller = auth.seller || null
  let metrics = auth.metrics || null
  let sellerNote = ''
  try {
    const s = await getDarazSeller()
    seller = s.seller
    metrics = s.metrics
  } catch (e) {
    // Seller permission group may still be pending approval; fall back to /products/get (Product Management)
    await darazRequest('/products/get', { method: 'GET', params: { filter: 'all', limit: 1, offset: 0 } })
    sellerNote = ' · Seller API pending approval'
  }
  const reg = getRegion(auth.region)
  const shopName = seller?.name || seller?.company || auth.account || 'Daraz Store'
  const shortCode = seller?.short_code || ''
  const ratingRaw = metrics?.positive_seller_rating ?? metrics?.seller_rating ?? metrics?.rating
  const rating = ratingRaw != null ? Math.round(parseFloat(String(ratingRaw).replace('%', '')) || 0) : undefined
  const msg = `Daraz API connected (${shopName}${rating ? ` · ${rating}% rating` : ''}${sellerNote})`
  await updateDarazChannelRecord({
    handle: shopName,
    ...(shortCode ? { url: `${reg.shop}/shop/${shortCode}` } : {}),
    ...(rating ? { metricValue: rating } : {}),
    integration: {
      status: 'connected',
      mode: 'api',
      accountId: String(seller?.seller_id || auth.accountId || shortCode || ''),
      apiEndpoint: reg.api,
      checklist: { store: true, rating: Boolean(rating) },
      lastCheckedAt: Date.now(),
      lastCheckOk: true,
      lastCheckMsg: msg
    }
  })
  return { ok: true, msg, seller, metrics }
}

export async function getDarazProducts({ filter = 'all', limit = 50, offset = 0, search = '' } = {}) {
  const params = {
    filter: ['all', 'live', 'inactive', 'deleted', 'image-missing', 'pending', 'rejected', 'sold-out'].includes(filter) ? filter : 'all',
    limit: Math.min(50, Math.max(1, num(limit, 50))),
    offset: Math.max(0, num(offset, 0))
  }
  if (search) params.search = str(search, 120)
  const res = await darazRequest('/products/get', { method: 'GET', params })
  const data = res?.data || {}
  const items = Array.isArray(data.products) ? data.products : []
  const products = items.map(p => {
    const skus = Array.isArray(p.skus) ? p.skus : []
    const first = skus[0] || {}
    const totalStock = skus.reduce((a, s) => a + num(s.quantity ?? s.Available, 0), 0)
    return {
      itemId: String(p.item_id || ''),
      name: p.attributes?.name || first.SellerSku || 'Unnamed Product',
      brand: p.attributes?.brand || '',
      categoryId: p.primary_category || '',
      status: p.status || (first.Status || 'Active'),
      sku: first.SellerSku || '',
      price: num(first.special_price || first.price, 0),
      regularPrice: num(first.price, 0),
      stock: totalStock,
      image: first.Images?.[0] || p.images?.[0] || '',
      url: first.Url || '',
      skus: skus.map(s => ({
        skuId: String(s.SkuId || ''),
        sellerSku: s.SellerSku || '',
        shopSku: s.ShopSku || '',
        price: num(s.price, 0),
        specialPrice: num(s.special_price, 0),
        quantity: num(s.quantity ?? s.Available, 0),
        status: s.Status || ''
      }))
    }
  })
  return { total: num(data.total_products, products.length), products }
}

function isoDaysAgo(days) {
  const d = new Date(Date.now() - Math.max(1, num(days, 30)) * 86400000)
  return d.toISOString()
}

export async function getDarazOrders({ days = 30, status = '', limit = 50, offset = 0 } = {}) {
  const params = {
    created_after: isoDaysAgo(days),
    limit: Math.min(100, Math.max(1, num(limit, 50))),
    offset: Math.max(0, num(offset, 0)),
    sort_by: 'created_at',
    sort_direction: 'DESC'
  }
  if (status && status !== 'all') params.status = str(status, 40)
  const res = await darazRequest('/orders/get', { method: 'GET', params })
  const data = res?.data || {}
  const rawOrders = Array.isArray(data.orders) ? data.orders : []

  // Batch fetch order items in chunks of 20 using /orders/items/get
  const itemsByOrder = new Map()
  for (let i = 0; i < rawOrders.length; i += 20) {
    const ids = rawOrders.slice(i, i + 20).map(o => o.order_id).filter(Boolean)
    if (!ids.length) continue
    try {
      const itRes = await darazRequest('/orders/items/get', {
        method: 'GET',
        params: { order_ids: JSON.stringify(ids) }
      })
      const groups = Array.isArray(itRes?.data) ? itRes.data : []
      for (const g of groups) {
        itemsByOrder.set(String(g.order_id), Array.isArray(g.order_items) ? g.order_items : [])
      }
    } catch {}
  }

  const orders = rawOrders.map(o => {
    const oid = String(o.order_id || o.order_number || '')
    const rawItems = itemsByOrder.get(oid) || []
    const statuses = Array.isArray(o.statuses) ? o.statuses : []
    const ship = o.address_shipping || o.address_billing || {}
    const customerName = [o.customer_first_name, o.customer_last_name].filter(Boolean).join(' ').trim() || ship.first_name || 'Daraz Buyer'
    return {
      orderId: oid,
      orderNumber: String(o.order_number || oid),
      createdAt: o.created_at || '',
      updatedAt: o.updated_at || '',
      status: statuses[0] || o.status || 'pending',
      statuses,
      paymentMethod: o.payment_method || '',
      price: num(o.price, 0),
      shippingFee: num(o.shipping_fee, 0),
      voucher: num(o.voucher, 0),
      itemsCount: num(o.items_count, rawItems.length),
      customerName,
      phone: ship.phone || ship.phone2 || '',
      city: ship.city || ship.address3 || '',
      address: [ship.address1, ship.address2, ship.city].filter(Boolean).join(', '),
      items: rawItems.map(it => ({
        orderItemId: String(it.order_item_id || ''),
        packageId: String(it.package_id || ''),
        name: it.name || '',
        sku: it.sku || it.shop_sku || '',
        status: it.status || '',
        price: num(it.item_price ?? it.paid_price, 0),
        paidPrice: num(it.paid_price ?? it.item_price, 0),
        trackingCode: it.tracking_code || '',
        shipmentProvider: it.shipment_provider || '',
        image: it.product_main_image || ''
      }))
    }
  })

  return { count: num(data.countTotal ?? data.count, orders.length), orders }
}

export async function getDarazFinance({ days = 30 } = {}) {
  const end = new Date()
  const start = new Date(Date.now() - Math.max(1, num(days, 30)) * 86400000)
  const fmtDate = d => d.toISOString().slice(0, 10)
  const [payoutRes, txRes] = await Promise.all([
    darazRequest('/finance/payout/status/get', {
      method: 'GET',
      params: { created_after: start.toISOString() }
    }).catch(() => ({ data: [] })),
    darazRequest('/finance/transaction/details/get', {
      method: 'GET',
      params: { start_time: fmtDate(start), end_time: fmtDate(end), limit: 100, offset: 0 }
    }).catch(() => ({ data: [] }))
  ])

  const payouts = (Array.isArray(payoutRes?.data) ? payoutRes.data : []).map(p => ({
    statementNumber: p.statement_number || '',
    createdAt: p.created_at || '',
    updatedAt: p.updated_at || '',
    paid: String(p.paid) === '1' || p.paid === true || String(p.paid).toLowerCase() === 'paid',
    payout: num(p.payout, 0),
    openingBalance: num(p.opening_balance, 0),
    itemRevenue: num(p.item_revenue, 0),
    feesTotal: num(p.fees_total, 0),
    closingBalance: num(p.closing_balance, 0),
    guaranteeDeposit: num(p.guarantee_deposit, 0),
    currency: p.currency || ''
  }))

  const transactions = (Array.isArray(txRes?.data) ? txRes.data : []).map(t => ({
    transactionNumber: t.transaction_number || '',
    orderNo: t.order_no || '',
    date: t.transaction_date || '',
    type: t.transaction_type || '',
    feeName: t.fee_name || '',
    amount: num(t.amount, 0),
    paidStatus: t.paid_status || '',
    statement: t.statement || '',
    details: t.details || ''
  }))

  return { payouts, transactions }
}

function mapDarazOrderStatus(s) {
  const v = String(s || '').toLowerCase()
  if (v === 'delivered' || v === 'confirmed') return 'delivered'
  if (v === 'shipped' || v === 'in_transit' || v === 'ready_to_ship') return 'shipped'
  if (v === 'packed' || v === 'repacked') return 'packed'
  if (v === 'canceled' || v === 'cancelled' || v === 'failed' || v === 'failed_delivery') return 'cancelled'
  if (v === 'returned' || v === 'lost_by_3pl' || v === 'damaged_by_3pl') return 'returned'
  return 'new'
}

export async function syncDarazStore({ days = 30, importProducts = true, importOrders = true } = {}) {
  const verified = await verifyDarazConnection()
  const [prodData, orderData, finData] = await Promise.all([
    getDarazProducts({ limit: 50 }).catch(() => ({ total: 0, products: [] })),
    getDarazOrders({ days, limit: 50 }).catch(() => ({ count: 0, orders: [] })),
    getDarazFinance({ days }).catch(() => ({ payouts: [], transactions: [] }))
  ])

  let importedProducts = 0
  let updatedProducts = 0
  if (importProducts && prodData.products.length) {
    const localProds = await readJson(colFile('products'), [])
    const bySku = new Map(localProds.map((p, i) => [String(p.sku || '').toLowerCase(), i]))
    const byDaraz = new Map(localProds.filter(p => p.darazItemId).map((p, i) => [String(p.darazItemId), i]))
    for (const dp of prodData.products) {
      const keySku = String(dp.sku || '').toLowerCase()
      const idx = (dp.itemId && byDaraz.has(dp.itemId)) ? byDaraz.get(dp.itemId)
        : (keySku && bySku.has(keySku)) ? bySku.get(keySku) : -1
      if (idx >= 0) {
        const prev = localProds[idx]
        localProds[idx] = {
          ...prev,
          darazItemId: dp.itemId || prev.darazItemId,
          channelPrices: { ...(prev.channelPrices || {}), daraz: dp.price || prev.sellPrice },
          stock: dp.stock,
          updatedAt: Date.now()
        }
        updatedProducts++
      } else {
        const id = uid()
        localProds.unshift({
          id,
          sku: dp.sku || `DRZ-${dp.itemId || id.slice(0, 6)}`,
          darazItemId: dp.itemId,
          name: dp.name,
          category: 'Daraz',
          unit: 'pcs',
          costPrice: 0,
          sellPrice: dp.price,
          channelPrices: { daraz: dp.price },
          stock: dp.stock,
          lowStock: 5,
          active: String(dp.status).toLowerCase() !== 'inactive',
          notes: dp.url ? `Daraz: ${dp.url}` : 'Imported from Daraz',
          updatedAt: Date.now()
        })
        importedProducts++
      }
    }
    await atomicWrite(colFile('products'), JSON.stringify(localProds, null, 2))
  }

  let importedOrders = 0
  let updatedOrders = 0
  if (importOrders && orderData.orders.length) {
    const localSales = await readJson(colFile('sales'), [])
    const byDrz = new Map(localSales.filter(s => s.darazOrderId).map((s, i) => [String(s.darazOrderId), i]))
    const byNo = new Map(localSales.map((s, i) => [String(s.orderNo || ''), i]))
    for (const o of orderData.orders) {
      const orderNo = `DRZ-${o.orderNumber}`
      const idx = byDrz.has(o.orderId) ? byDrz.get(o.orderId) : (byNo.has(orderNo) ? byNo.get(orderNo) : -1)
      const status = mapDarazOrderStatus(o.status)
      const date = o.createdAt ? String(o.createdAt).slice(0, 10) : new Date().toLocaleDateString('en-CA')
      const tracking = o.items.find(it => it.trackingCode)?.trackingCode || ''
      const courier = o.items.find(it => it.shipmentProvider)?.shipmentProvider || 'Daraz Express'
      const items = o.items.length
        ? o.items.map(it => ({ productId: '', sku: it.sku, name: it.name || 'Daraz Item', qty: 1, price: it.paidPrice || it.price, cost: 0 }))
        : [{ productId: '', sku: '', name: `Daraz Order (${o.itemsCount} items)`, qty: Math.max(1, o.itemsCount), price: o.price / Math.max(1, o.itemsCount), cost: 0 }]
      const subtotal = items.reduce((a, it) => a + it.qty * it.price, 0)
      const total = o.price > 0 ? o.price : subtotal

      if (idx >= 0) {
        const prev = localSales[idx]
        localSales[idx] = {
          ...prev,
          darazOrderId: o.orderId,
          status,
          courier: courier || prev.courier,
          tracking: tracking || prev.tracking,
          updatedAt: Date.now()
        }
        updatedOrders++
      } else {
        localSales.unshift({
          id: uid(),
          orderNo,
          darazOrderId: o.orderId,
          date,
          channel: 'daraz',
          customerId: '',
          customerName: o.customerName,
          customerPhone: o.phone,
          items,
          subtotal,
          discount: o.voucher || 0,
          shipping: o.shippingFee || 0,
          tax: 0,
          total,
          costTotal: 0,
          channelFee: Math.round(total * 0.12),
          paymentMethod: 'daraz',
          paidAmount: status === 'delivered' ? total : 0,
          paymentStatus: status === 'delivered' ? 'paid' : 'unpaid',
          status,
          courier,
          tracking,
          notes: o.address ? `Ship to: ${o.address}` : 'Synced from Daraz',
          updatedAt: Date.now()
        })
        importedOrders++
      }
    }
    await atomicWrite(colFile('sales'), JSON.stringify(localSales, null, 2))
  }

  const summary = {
    productsTotal: prodData.total,
    importedProducts,
    updatedProducts,
    ordersTotal: orderData.count,
    importedOrders,
    updatedOrders,
    payoutsCount: finData.payouts.length,
    pendingPayouts: finData.payouts.filter(p => !p.paid).reduce((a, p) => a + p.payout, 0)
  }
  await writeCache({
    lastSyncAt: Date.now(),
    summary,
    payouts: finData.payouts.slice(0, 20),
    transactions: finData.transactions.slice(0, 50)
  })
  await updateDarazChannelRecord({
    integration: {
      checklist: { store: true, pricing: prodData.total > 0, payout: finData.payouts.length > 0 },
      lastCheckedAt: Date.now(),
      lastCheckOk: true,
      lastCheckMsg: `Synced · ${prodData.total} products · ${orderData.count} orders (${days}d)`
    }
  })

  return {
    ok: true,
    seller: verified.seller,
    metrics: verified.metrics,
    summary
  }
}

export function renderOAuthCallbackHtml({ ok, message }) {
  const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
  return `<!doctype html><html><head><meta charset="utf-8"><title>Daraz OAuth · AION</title>
  <style>body{font-family:system-ui,-apple-system,sans-serif;background:#0f1115;color:#eef2f7;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px}
  .card{max-width:440px;background:#171a21;border:1px solid #2a303c;border-radius:14px;padding:24px;text-align:center}
  h2{margin:0 0 8px;color:${ok ? '#2fb36b' : '#ef4444'}}p{color:#9aa4b2;font-size:14px;line-height:1.5;margin:0 0 18px}
  a{display:inline-block;background:#f85606;color:#fff;text-decoration:none;padding:9px 16px;border-radius:8px;font-weight:600;font-size:14px}</style></head>
  <body><div class="card"><h2>${ok ? 'Daraz Connected' : 'Daraz Authorization Failed'}</h2>
  <p>${escHtml(message)}</p>
  <a href="/#/business/ch:daraz">Return to Business Hub</a>
  </div></body></html>`
}

// ---------- Phase 2: Product & Inventory Control + Order Fulfillment ----------

const xmlEsc = s => String(s ?? '').replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]))
const xmlTag = (name, val) => (val === undefined || val === null || val === '') ? '' : `<${name}>${xmlEsc(val)}</${name}>`

export function buildPriceQuantityXml(skus = []) {
  const rows = skus.map(s => {
    const parts = [
      xmlTag('ItemId', s.itemId),
      xmlTag('SkuId', s.skuId),
      xmlTag('SellerSku', s.sellerSku),
      s.price !== undefined && s.price !== '' ? xmlTag('Price', num(s.price, 0)) : '',
      s.salePrice !== undefined && s.salePrice !== '' ? xmlTag('SalePrice', num(s.salePrice, 0)) : '',
      s.saleStartDate ? xmlTag('SaleStartDate', s.saleStartDate) : '',
      s.saleEndDate ? xmlTag('SaleEndDate', s.saleEndDate) : '',
      s.quantity !== undefined && s.quantity !== '' ? xmlTag('Quantity', Math.max(0, Math.round(num(s.quantity, 0)))) : ''
    ].filter(Boolean)
    return `<Sku>${parts.join('')}</Sku>`
  }).join('')
  return `<?xml version="1.0" encoding="UTF-8"?><Request><Product><Skus>${rows}</Skus></Product></Request>`
}

export function buildProductPayloadXml(body = {}, isUpdate = false) {
  const attrs = {
    ...(body.attributes && typeof body.attributes === 'object' ? body.attributes : {})
  }
  if (body.name) attrs.name = str(body.name, 255)
  if (body.brand) attrs.brand = str(body.brand, 120)
  if (body.shortDescription) attrs.short_description = str(body.shortDescription, 4000)
  if (body.description) attrs.description = str(body.description, 10000)
  if (body.warrantyType) attrs.warranty_type = str(body.warrantyType, 80)

  const attrXml = Object.entries(attrs)
    .filter(([k, v]) => /^[a-zA-Z0-9_]+$/.test(k) && v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `<${k}>${xmlEsc(v)}</${k}>`)
    .join('')

  const hasSingleSku = body.sellerSku || body.price !== undefined || body.quantity !== undefined
  const skuList = Array.isArray(body.skus) && body.skus.length
    ? body.skus
    : (isUpdate && !hasSingleSku ? [] : [{
        sellerSku: body.sellerSku || `SKU-${uid().slice(0, 6).toUpperCase()}`,
        skuId: body.skuId || '',
        price: body.price,
        specialPrice: body.specialPrice,
        quantity: body.quantity,
        packageWeight: body.packageWeight ?? 0.5,
        packageLength: body.packageLength ?? 15,
        packageWidth: body.packageWidth ?? 10,
        packageHeight: body.packageHeight ?? 5,
        images: Array.isArray(body.images) ? body.images : (body.image ? [body.image] : [])
      }])

  const skusXml = skuList.map(s => {
    const imgs = (s.images || []).filter(Boolean).map(u => `<Image>${xmlEsc(u)}</Image>`).join('')
    const parts = [
      xmlTag('SkuId', s.skuId),
      xmlTag('SellerSku', s.sellerSku),
      s.quantity !== undefined && s.quantity !== '' ? xmlTag('quantity', Math.max(0, Math.round(num(s.quantity, 0)))) : '',
      s.price !== undefined && s.price !== '' ? xmlTag('price', num(s.price, 0)) : '',
      s.specialPrice !== undefined && s.specialPrice !== '' ? xmlTag('special_price', num(s.specialPrice, 0)) : '',
      s.packageWeight !== undefined && s.packageWeight !== '' ? xmlTag('package_weight', num(s.packageWeight, 0.5)) : '',
      s.packageLength !== undefined && s.packageLength !== '' ? xmlTag('package_length', num(s.packageLength, 15)) : '',
      s.packageWidth !== undefined && s.packageWidth !== '' ? xmlTag('package_width', num(s.packageWidth, 10)) : '',
      s.packageHeight !== undefined && s.packageHeight !== '' ? xmlTag('package_height', num(s.packageHeight, 5)) : '',
      imgs ? `<Images>${imgs}</Images>` : ''
    ].filter(Boolean)
    return `<Sku>${parts.join('')}</Sku>`
  }).join('')

  const head = isUpdate
    ? xmlTag('ItemId', body.itemId)
    : xmlTag('PrimaryCategory', body.primaryCategory)

  return `<?xml version="1.0" encoding="UTF-8"?><Request><Product>${head}${attrXml ? `<Attributes>${attrXml}</Attributes>` : ''}${skusXml ? `<Skus>${skusXml}</Skus>` : ''}</Product></Request>`
}

export async function getDarazCategories(search = '') {
  const res = await darazRequest('/category/tree/get', { method: 'GET' })
  const tree = Array.isArray(res?.data) ? res.data : []
  const leaves = []
  const walk = (nodes, trail = []) => {
    for (const n of nodes) {
      const name = n.name || ''
      const nextTrail = [...trail, name].filter(Boolean)
      if (n.leaf || !Array.isArray(n.children) || !n.children.length) {
        leaves.push({ id: String(n.category_id), name, path: nextTrail.join(' > ') })
      } else {
        walk(n.children, nextTrail)
      }
    }
  }
  walk(tree)
  const q = str(search, 100).toLowerCase()
  const filtered = q ? leaves.filter(c => c.path.toLowerCase().includes(q) || c.id === q) : leaves
  return { total: filtered.length, categories: filtered.slice(0, 80) }
}

export async function getDarazCategoryAttributes(primaryCategoryId) {
  const cid = str(primaryCategoryId, 40)
  if (!cid) throw httpError(400, 'primaryCategoryId is required')
  const res = await darazRequest('/category/attributes/get', {
    method: 'GET',
    params: { primary_category_id: cid }
  })
  const raw = Array.isArray(res?.data) ? res.data : []
  const attributes = raw.map(a => ({
    name: a.name || '',
    label: a.label || a.name || '',
    required: Boolean(a.is_mandatory),
    inputType: a.input_type || 'text',
    attributeType: a.attribute_type || 'normal',
    options: Array.isArray(a.options) ? a.options.slice(0, 60).map(o => o.name || o.en_name || String(o)) : []
  }))
  return { attributes }
}

export async function getDarazBrands({ search = '', startRow = 0, pageSize = 50 } = {}) {
  const res = await darazRequest('/category/brands/query', {
    method: 'GET',
    params: { startRow: String(Math.max(0, num(startRow, 0))), pageSize: String(Math.min(200, Math.max(1, num(pageSize, 50)))) }
  })
  const list = Array.isArray(res?.data?.module) ? res.data.module : (Array.isArray(res?.data) ? res.data : [])
  const q = str(search, 80).toLowerCase()
  const brands = list
    .map(b => ({ id: String(b.brand_id || ''), name: b.name || b.global_identifier || '' }))
    .filter(b => b.name && (!q || b.name.toLowerCase().includes(q)))
  return { brands: brands.slice(0, 50) }
}

export async function migrateDarazImage(url) {
  const imgUrl = str(url, 600)
  if (!/^https?:\/\//i.test(imgUrl)) throw httpError(400, 'Valid image URL is required')
  const payload = `<?xml version="1.0" encoding="UTF-8"?><Request><Image><Url>${xmlEsc(imgUrl)}</Url></Image></Request>`
  const res = await darazRequest('/image/migrate', { method: 'POST', params: { payload } })
  return { url: res?.data?.image?.url || '', hashCode: res?.data?.image?.hash_code || '', raw: res?.data }
}

export async function updateDarazPriceQuantity(body = {}) {
  const skus = Array.isArray(body.skus) && body.skus.length ? body.skus : [body]
  if (!skus.length || (!skus[0].sellerSku && !skus[0].skuId && !skus[0].itemId)) {
    throw httpError(400, 'Provide sellerSku (or itemId + skuId) and price/quantity')
  }
  const payload = buildPriceQuantityXml(skus)
  const res = await darazRequest('/product/price_quantity/update', { method: 'POST', params: { payload } })

  // Keep local Business catalog in sync if a matching SKU/itemId exists
  try {
    const localProds = await readJson(colFile('products'), [])
    let changed = false
    for (const s of skus) {
      const idx = localProds.findIndex(p =>
        (s.itemId && String(p.darazItemId || '') === String(s.itemId)) ||
        (s.sellerSku && String(p.sku || '').toLowerCase() === String(s.sellerSku).toLowerCase())
      )
      if (idx >= 0) {
        const prev = localProds[idx]
        const nextPrice = s.salePrice !== undefined && s.salePrice !== '' ? num(s.salePrice) : (s.price !== undefined && s.price !== '' ? num(s.price) : prev.channelPrices?.daraz)
        localProds[idx] = {
          ...prev,
          ...(nextPrice !== undefined ? { channelPrices: { ...(prev.channelPrices || {}), daraz: nextPrice } } : {}),
          ...(s.quantity !== undefined && s.quantity !== '' ? { stock: Math.max(0, Math.round(num(s.quantity, prev.stock))) } : {}),
          updatedAt: Date.now()
        }
        changed = true
      }
    }
    if (changed) await atomicWrite(colFile('products'), JSON.stringify(localProds, null, 2))
  } catch {}

  return { ok: true, data: res?.data || null }
}

export async function createDarazProduct(body = {}) {
  if (!body.primaryCategory) throw httpError(400, 'Daraz Primary Category ID is required')
  if (!body.name) throw httpError(400, 'Product name is required')
  const payload = body.rawPayload ? str(body.rawPayload, 50000) : buildProductPayloadXml(body, false)
  const res = await darazRequest('/product/create', { method: 'POST', params: { payload } })
  return { ok: true, itemId: String(res?.data?.item_id || ''), skuList: res?.data?.sku_list || [], data: res?.data || null }
}

export async function updateDarazProduct(body = {}) {
  if (!body.itemId) throw httpError(400, 'Daraz itemId is required')
  const payload = body.rawPayload ? str(body.rawPayload, 50000) : buildProductPayloadXml(body, true)
  const res = await darazRequest('/product/update', { method: 'POST', params: { payload } })
  return { ok: true, data: res?.data || null }
}

export async function deactivateDarazProduct(body = {}) {
  const itemId = str(body.itemId, 60)
  if (!itemId) throw httpError(400, 'Daraz itemId is required')
  const apiRequestBody = JSON.stringify({
    Request: {
      Product: {
        ItemId: itemId,
        ...(Array.isArray(body.skus) && body.skus.length ? { Skus: { Sku: body.skus } } : {})
      }
    }
  })
  const res = await darazRequest('/product/deactivate', { method: 'POST', params: { apiRequestBody } })
  return { ok: true, data: res?.data || null }
}

export async function getDarazShipmentProviders({ orderId, orderItemIds = [] } = {}) {
  if (!orderId || !orderItemIds.length) throw httpError(400, 'orderId and orderItemIds are required')
  const reqObj = { orders: [{ order_id: num(orderId, orderId), order_item_ids: orderItemIds.map(id => num(id, id)) }] }
  const res = await darazRequest('/order/shipment/providers/get', {
    method: 'POST',
    params: { getShipmentProvidersReq: JSON.stringify(reqObj) }
  })
  return { ok: true, data: res?.data || res?.result?.data || null }
}

export async function packDarazOrder({ orderId, orderItemIds = [], deliveryType = 'dropship', shippingAllocateType = 'TFS', shipmentProviderCode = '' } = {}) {
  if (!orderId || !orderItemIds.length) throw httpError(400, 'orderId and orderItemIds are required')
  const packReq = {
    pack_order_list: [{
      order_id: num(orderId, orderId),
      order_item_list: orderItemIds.map(id => num(id, id))
    }],
    delivery_type: str(deliveryType, 30) || 'dropship',
    shipping_allocate_type: str(shippingAllocateType, 20) || 'TFS'
  }
  if (shipmentProviderCode) packReq.shipment_provider_code = str(shipmentProviderCode, 80)
  const res = await darazRequest('/order/fulfill/pack', {
    method: 'POST',
    params: { packReq: JSON.stringify(packReq) }
  })
  return { ok: true, data: res?.result?.data || res?.data || res }
}

export async function getDarazPackageDocument({ packageIds = [], docType = 'PDF', printItemList = true } = {}) {
  const ids = (Array.isArray(packageIds) ? packageIds : [packageIds]).map(x => str(x, 80)).filter(Boolean)
  if (!ids.length) throw httpError(400, 'packageIds is required (pack the order first)')
  const getDocumentReq = {
    doc_type: ['PDF', 'HTML'].includes(String(docType).toUpperCase()) ? String(docType).toUpperCase() : 'PDF',
    packages: ids.map(package_id => ({ package_id })),
    print_item_list: Boolean(printItemList)
  }
  const res = await darazRequest('/order/package/document/get', {
    method: 'POST',
    params: { getDocumentReq: JSON.stringify(getDocumentReq) }
  })
  const d = res?.result?.data || res?.data || {}
  return { ok: true, pdfUrl: d.pdf_url || '', docType: d.doc_type || getDocumentReq.doc_type, data: d }
}

export async function readyToShipDarazPackage({ packageIds = [] } = {}) {
  const ids = (Array.isArray(packageIds) ? packageIds : [packageIds]).map(x => str(x, 80)).filter(Boolean)
  if (!ids.length) throw httpError(400, 'packageIds is required (pack the order first)')
  const readyToShipReq = { packages: ids.map(package_id => ({ package_id })) }
  const res = await darazRequest('/order/package/rts', {
    method: 'POST',
    params: { readyToShipReq: JSON.stringify(readyToShipReq) }
  })
  return { ok: true, data: res?.result?.data || res?.data || res }
}

export async function validateDarazCancel({ orderId, orderItemIds = [] } = {}) {
  if (!orderId || !orderItemIds.length) throw httpError(400, 'orderId and orderItemIds are required')
  const res = await darazRequest('/order/reverse/cancel/validate', {
    method: 'GET',
    params: {
      order_id: String(orderId),
      order_item_id_list: JSON.stringify(orderItemIds.map(String))
    }
  })
  const d = res?.data || {}
  return {
    ok: true,
    tipContent: d.tip_content || '',
    reasons: Array.isArray(d.reason_options) ? d.reason_options.map(r => ({ id: String(r.reason_id), name: r.reason_name || '' })) : [],
    data: d
  }
}

export async function cancelDarazOrder({ orderId, orderItemIds = [], reasonId } = {}) {
  if (!orderId || !orderItemIds.length || !reasonId) throw httpError(400, 'orderId, orderItemIds, and reasonId are required')
  const res = await darazRequest('/order/reverse/cancel/create', {
    method: 'GET',
    params: {
      order_id: String(orderId),
      reason_id: String(reasonId),
      order_item_id_list: JSON.stringify(orderItemIds.map(String))
    }
  })
  return { ok: true, data: res?.data || res }
}

// ---------- Phase 3: Buyer IM Chat, Product Reviews & Promotions ----------

export async function getDarazImSessions({ days = 30, pageSize = 20, lastSessionId = '' } = {}) {
  const startTime = Date.now() - Math.max(1, num(days, 30)) * 86400000
  const params = {
    start_time: String(startTime),
    page_size: String(Math.min(20, Math.max(1, num(pageSize, 20))))
  }
  if (lastSessionId) params.last_session_id = str(lastSessionId, 120)
  const res = await darazRequest('/im/session/list', { method: 'GET', params })
  const raw = res?.data?.session_list || res?.data?.sessions || (Array.isArray(res?.data) ? res.data : [])
  const sessions = raw.map(s => ({
    sessionId: String(s.session_id || ''),
    buyerId: String(s.buyer_id || ''),
    title: s.title || s.buyer_name || `Buyer ${s.buyer_id || ''}`.trim(),
    summary: s.summary || '',
    unreadCount: num(s.unread_count, 0),
    lastMessageId: String(s.last_message_id || ''),
    lastMessageTime: num(s.last_message_time, 0),
    headUrl: s.head_url || ''
  }))
  return { sessions, hasMore: Boolean(res?.data?.has_more), nextStartTime: res?.data?.next_start_time || 0 }
}

export async function getDarazImMessages({ sessionId, days = 30, pageSize = 20, lastMessageId = '' } = {}) {
  const sid = str(sessionId, 120)
  if (!sid) throw httpError(400, 'sessionId is required')
  const startTime = Date.now() - Math.max(1, num(days, 30)) * 86400000
  const params = {
    session_id: sid,
    start_time: String(startTime),
    page_size: String(Math.min(20, Math.max(1, num(pageSize, 20))))
  }
  if (lastMessageId) params.last_message_id = str(lastMessageId, 120)
  const res = await darazRequest('/im/message/list', { method: 'GET', params })
  const raw = res?.data?.message_list || res?.data?.messages || (Array.isArray(res?.data) ? res.data : [])
  const messages = raw.map(m => {
    let text = ''
    let imgUrl = ''
    try {
      const c = typeof m.content === 'string' ? JSON.parse(m.content) : (m.content || {})
      text = c.txt || c.text || c.title || ''
      imgUrl = c.imgUrl || c.img_url || ''
    } catch {
      text = String(m.content || '')
    }
    return {
      messageId: String(m.message_id || ''),
      sessionId: sid,
      fromAccountType: num(m.from_account_type, 1), // 1 = buyer, 2 = seller
      text,
      imgUrl,
      templateId: String(m.template_id || ''),
      sendTime: num(m.send_time, 0)
    }
  }).sort((a, b) => a.sendTime - b.sendTime)
  return { messages, hasMore: Boolean(res?.data?.has_more) }
}

export async function sendDarazImMessage({ sessionId, txt = '', imgUrl = '', itemId = '', orderId = '' } = {}) {
  const sid = str(sessionId, 120)
  if (!sid) throw httpError(400, 'sessionId is required')
  const params = { session_id: sid }
  if (imgUrl) {
    params.template_id = '3'
    params.img_url = str(imgUrl, 600)
  } else if (itemId) {
    params.template_id = '10006'
    params.item_id = str(itemId, 60)
  } else if (orderId) {
    params.template_id = '10007'
    params.order_id = str(orderId, 60)
  } else {
    const cleanTxt = str(txt, 2000)
    if (!cleanTxt) throw httpError(400, 'Message text is required')
    params.template_id = '1'
    params.txt = cleanTxt
  }
  const res = await darazRequest('/im/message/send', { method: 'POST', params })
  return { ok: true, messageId: String(res?.data?.message_id || ''), data: res?.data || null }
}

export async function markDarazImRead({ sessionId, lastReadMessageId } = {}) {
  if (!sessionId || !lastReadMessageId) throw httpError(400, 'sessionId and lastReadMessageId are required')
  const res = await darazRequest('/im/session/read', {
    method: 'POST',
    params: { session_id: str(sessionId, 120), last_read_message_id: str(lastReadMessageId, 120) }
  })
  return { ok: true, data: res?.data || null }
}

export async function getDarazReviews({ itemId, days = 90, page = 1 } = {}) {
  const iid = str(itemId, 60)
  if (!iid) throw httpError(400, 'itemId is required')
  const end = Date.now()
  const start = end - Math.max(1, num(days, 90)) * 86400000
  const hist = await darazRequest('/review/seller/history/list', {
    method: 'GET',
    params: {
      item_id: iid,
      start_time: String(start),
      end_time: String(end),
      current: String(Math.max(1, num(page, 1)))
    }
  })
  const idList = Array.isArray(hist?.data?.id_list) ? hist.data.id_list : []
  if (!idList.length) return { total: num(hist?.data?.total, 0), reviews: [] }

  const listRes = await darazRequest('/review/seller/list/v2', {
    method: 'GET',
    params: { id_list: JSON.stringify(idList.slice(0, 20)) }
  })
  const raw = Array.isArray(listRes?.data?.ratings) ? listRes.data.ratings : (Array.isArray(listRes?.data) ? listRes.data : [])
  const reviews = raw.map(r => ({
    id: String(r.id || r.review_id || ''),
    itemId: String(r.item_id || iid),
    orderId: String(r.order_id || ''),
    productRating: num(r.product_rating ?? r.rating, 0),
    sellerRating: num(r.seller_rating, 0),
    reviewContent: r.review_content || r.content || '',
    sellerReply: r.seller_reply || '',
    reviewImages: Array.isArray(r.review_images) ? r.review_images : [],
    createTime: num(r.create_time, 0),
    canReply: r.can_reply !== false && !r.seller_reply
  }))
  return { total: num(hist?.data?.total, reviews.length), reviews }
}

export async function replyDarazReview({ id, content } = {}) {
  const rid = str(id, 60)
  const text = str(content, 1000)
  if (!rid || !text) throw httpError(400, 'Review id and reply content are required')
  const res = await darazRequest('/review/seller/reply/add', {
    method: 'GET',
    params: { id: rid, content: text }
  })
  return { ok: true, data: res?.data || null }
}

export async function getDarazPromotions({ status = '' } = {}) {
  const st = status && status !== 'all' ? str(status, 30) : ''
  const [vColl, vCode, fsRes, fcRes] = await Promise.all([
    darazRequest('/promotion/vouchers/get', {
      method: 'GET',
      params: { voucher_type: 'COLLECTIBLE_VOUCHER', cur_page: 1, page_size: 30, ...(st ? { status: st } : {}) }
    }).catch(() => ({ data: { data_list: [] } })),
    darazRequest('/promotion/vouchers/get', {
      method: 'GET',
      params: { voucher_type: 'CODE_VOUCHER', cur_page: 1, page_size: 30, ...(st ? { status: st } : {}) }
    }).catch(() => ({ data: { data_list: [] } })),
    darazRequest('/promotion/freeshippings/get', {
      method: 'GET',
      params: { curPage: 1, pageSize: 30, ...(st ? { status: st } : {}) }
    }).catch(() => ({ data: { data_list: [] } })),
    darazRequest('/promotion/flexicombo/list', {
      method: 'GET',
      params: { cur_page: 1, page_size: 30, ...(st ? { status: st } : {}) }
    }).catch(() => ({ data: { data_list: [] } }))
  ])

  const mapVoucher = (v, fallbackType) => ({
    id: String(v.id || ''),
    name: v.voucher_name || v.name || 'Voucher',
    voucherType: v.voucher_type || fallbackType,
    discountType: v.voucher_discount_type || '',
    moneyOff: num(v.offering_money_value_off, 0),
    pctOff: num(v.offering_percentage_discount_off, 0),
    minSpend: num(v.criteria_over_money, 0),
    issued: num(v.issued, 0),
    redeemed: num(v.redeemed, 0),
    status: v.status || '',
    startTime: num(v.period_start_time, 0),
    endTime: num(v.period_end_time, 0)
  })

  const vouchers = [
    ...(Array.isArray(vColl?.data?.data_list) ? vColl.data.data_list.map(v => mapVoucher(v, 'COLLECTIBLE_VOUCHER')) : []),
    ...(Array.isArray(vCode?.data?.data_list) ? vCode.data.data_list.map(v => mapVoucher(v, 'CODE_VOUCHER')) : [])
  ]
  const freeShippings = (Array.isArray(fsRes?.data?.data_list) ? fsRes.data.data_list : []).map(f => ({
    id: String(f.id || ''),
    name: f.promotion_name || f.name || 'Free Shipping',
    status: f.status || '',
    apply: f.apply || '',
    startTime: num(f.period_start_time, 0),
    endTime: num(f.period_end_time, 0)
  }))
  const flexiCombos = (Array.isArray(fcRes?.data?.data_list) ? fcRes.data.data_list : []).map(c => ({
    id: String(c.id || ''),
    name: c.name || 'Flexi Combo',
    status: c.status || '',
    apply: c.apply || '',
    startTime: num(c.start_time, 0),
    endTime: num(c.end_time, 0)
  }))

  return { vouchers, freeShippings, flexiCombos }
}

export async function createDarazVoucher(body = {}) {
  const name = str(body.voucherName || body.name, 120)
  if (!name) throw httpError(400, 'Voucher name is required')
  const voucherType = body.voucherType === 'CODE_VOUCHER' ? 'CODE_VOUCHER' : 'COLLECTIBLE_VOUCHER'
  const discountType = body.discountType === 'PERCENTAGE_DISCOUNT_OFF' ? 'PERCENTAGE_DISCOUNT_OFF' : 'MONEY_VALUE_OFF'
  const now = Date.now()
  const startMs = body.startTime ? new Date(body.startTime).getTime() : now + 3600000
  const endMs = body.endTime ? new Date(body.endTime).getTime() : startMs + 7 * 86400000
  const params = {
    voucher_name: name,
    voucher_type: voucherType,
    voucher_discount_type: discountType,
    apply: body.apply === 'SPECIFIC_PRODUCTS' ? 'SPECIFIC_PRODUCTS' : 'ENTIRE_SHOP',
    display_area: str(body.displayArea, 40) || 'REGULAR_CHANNEL',
    period_start_time: String(Math.round(startMs)),
    period_end_time: String(Math.round(endMs)),
    collect_start: String(Math.round(startMs)),
    criteria_over_money: String(Math.max(0, num(body.minSpend, 0))),
    limit: String(Math.max(1, Math.round(num(body.limit, 1)))),
    issued: String(Math.max(1, Math.round(num(body.issued, 100))))
  }
  if (discountType === 'PERCENTAGE_DISCOUNT_OFF') {
    params.offering_percentage_discount_off = String(Math.max(1, Math.min(99, Math.round(num(body.pctOff, 5)))))
    if (body.maxDiscount) params.max_discount_offering_money_value = String(Math.max(0, num(body.maxDiscount, 0)))
  } else {
    params.offering_money_value_off = String(Math.max(1, num(body.moneyOff, 50)))
  }
  const res = await darazRequest('/promotion/voucher/create', { method: 'POST', params })
  return { ok: true, id: String(res?.data || ''), data: res?.data || null }
}

export async function toggleDarazPromotion({ kind, id, active, voucherType = 'COLLECTIBLE_VOUCHER' } = {}) {
  const pid = str(id, 60)
  if (!pid) throw httpError(400, 'Promotion id is required')
  const action = active ? 'activate' : 'deactivate'
  if (kind === 'voucher') {
    const res = await darazRequest(`/promotion/voucher/${action}`, {
      method: 'POST',
      params: { id: pid, voucher_type: voucherType === 'CODE_VOUCHER' ? 'CODE_VOUCHER' : 'COLLECTIBLE_VOUCHER' }
    })
    return { ok: true, data: res?.data || null }
  }
  if (kind === 'freeshipping') {
    const res = await darazRequest(`/promotion/freeshipping/${action}`, { method: 'POST', params: { id: pid } })
    return { ok: true, data: res?.data || null }
  }
  if (kind === 'flexicombo') {
    const res = await darazRequest(`/promotion/flexicombo/${action}`, { method: 'POST', params: { id: pid } })
    return { ok: true, data: res?.data || null }
  }
  throw httpError(400, 'Unsupported promotion kind')
}
