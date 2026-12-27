import crypto from 'node:crypto'
import dns from 'node:dns/promises'
import net from 'node:net'
import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from '../../../core/files.js'
import { ordersBadge } from '../../shell/shared/badges.js'
import { askAI } from '../../ai-agents/server/askai.js'
import { verifyDarazConnection, getDarazStatus } from './daraz.js'

const BIZ_DIR = path.join(DATA_DIR, 'business')
const file = name => path.join(BIZ_DIR, `${name}.json`)
const uid = () => crypto.randomBytes(6).toString('hex')
const todayStr = () => new Date().toLocaleDateString('en-CA')
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max)

export const DEFAULT_CONFIG = {
  name: 'My Business',
  tagline: '',
  phone: '',
  email: '',
  address: '',
  website: '',
  currency: 'BDT',
  symbol: '৳',
  taxRate: 0,
  invoicePrefix: 'INV',
  nextInvoice: 1
}

export const DEFAULT_CHANNELS = [
  { id: 'facebook', name: 'Facebook', kind: 'social', url: '', handle: '', commission: 0, active: true, followers: 0, metricLabel: 'Monthly Reach', metricValue: 0, notes: '' },
  { id: 'daraz', name: 'Daraz Seller', kind: 'marketplace', url: '', handle: '', commission: 12, active: true, followers: 0, metricLabel: 'Seller Rating %', metricValue: 0, notes: '' },
  { id: 'instagram', name: 'Instagram', kind: 'social', url: '', handle: '', commission: 0, active: true, followers: 0, metricLabel: 'Monthly Reach', metricValue: 0, notes: '' },
  { id: 'linkedin', name: 'LinkedIn', kind: 'social', url: '', handle: '', commission: 0, active: true, followers: 0, metricLabel: 'Monthly Impressions', metricValue: 0, notes: '' },
  { id: 'website', name: 'Own Website', kind: 'web', url: '', handle: '', commission: 0, active: true, followers: 0, metricLabel: 'Monthly Visits', metricValue: 0, notes: '' },
  { id: 'youtube', name: 'YouTube', kind: 'media', url: '', handle: '', commission: 0, active: true, followers: 0, metricLabel: 'Monthly Views', metricValue: 0, notes: '' },
  { id: 'shop', name: 'Local Shop', kind: 'offline', url: '', handle: '', commission: 0, active: true, followers: 0, metricLabel: 'Daily Footfall', metricValue: 0, notes: '' }
]

const DEFAULT_TEMPLATES = [
  { id: 'tpl-price', title: 'Price & Order Info', body: 'Hello! Thank you for reaching out. The price is [PRICE]. Delivery inside city is [FEE] and outside city is [FEE2]. Please share your name, phone, and address to confirm your order.' },
  { id: 'tpl-cod', title: 'COD & Payment Info', body: 'We accept Cash on Delivery, bKash, Nagad, and Bank transfer. To confirm outside-city COD orders, please advance the delivery fee to [NUMBER].' },
  { id: 'tpl-ship', title: 'Order Shipped', body: 'Good news! Your order #[ORDER] has been handed over to [COURIER]. Tracking ID: [TRACKING]. Expected delivery in 1–3 working days.' },
  { id: 'tpl-return', title: 'Return & Exchange Policy', body: 'Please check the product in front of the delivery rider. For any defect or wrong item, contact us within 48 hours with a photo/unboxing clip for a fast replacement.' }
]

const SALE_INACTIVE = new Set(['cancelled', 'returned'])
const PAY_METHODS = ['cash', 'bkash', 'nagad', 'bank', 'card', 'cod', 'daraz']
const SALE_STATUSES = ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned']
const INV_STATUSES = ['draft', 'sent', 'paid', 'overdue']

const readCol = (name, fallback) => readJson(file(name), fallback)
const writeCol = (name, data) => atomicWrite(file(name), JSON.stringify(data, null, 2), name === 'channels' ? { mode: 0o600 } : undefined)

async function getConfig() {
  const saved = await readCol('config', {})
  return { ...DEFAULT_CONFIG, ...saved }
}

function sanitizeChannelForClient(c) {
  const integ = c.integration || {}
  const { apiKey, ...restInteg } = integ
  return {
    ...c,
    integration: {
      status: integ.status || 'not_connected',
      mode: integ.mode || 'manual',
      accountId: integ.accountId || '',
      apiEndpoint: integ.apiEndpoint || '',
      hasSecret: Boolean(apiKey),
      checklist: integ.checklist || {},
      lastCheckedAt: integ.lastCheckedAt || null,
      lastCheckOk: integ.lastCheckOk ?? null,
      lastCheckMsg: integ.lastCheckMsg || '',
      ...restInteg,
      hasSecret: Boolean(apiKey)
    }
  }
}

async function getChannels() {
  const saved = await readCol('channels', null)
  if (!Array.isArray(saved) || !saved.length) return DEFAULT_CHANNELS.map(c => ({ ...c }))
  const byId = new Map(saved.map(c => [c.id, c]))
  const merged = DEFAULT_CHANNELS.map(d => ({ ...d, ...(byId.get(d.id) || {}) }))
  for (const c of saved) if (!DEFAULT_CHANNELS.some(d => d.id === c.id)) merged.push(c)
  return merged
}

const toShip = sale => ['new', 'confirmed', 'packed'].includes(sale.status)
const isOpenTicket = ticket => ticket.status !== 'resolved'

async function getSupport() {
  const saved = await readCol('support', null)
  if (!saved) return { tickets: [], templates: DEFAULT_TEMPLATES }
  return {
    tickets: Array.isArray(saved.tickets) ? saved.tickets : [],
    templates: Array.isArray(saved.templates) ? saved.templates : DEFAULT_TEMPLATES
  }
}

async function getMarketing() {
  const saved = await readCol('marketing', null)
  return {
    posts: Array.isArray(saved?.posts) ? saved.posts : [],
    campaigns: Array.isArray(saved?.campaigns) ? saved.campaigns : []
  }
}

function inRange(dateStr, days) {
  if (!days || days === 'all') return true
  if (!dateStr) return false
  const n = Number(days)
  const cutoff = new Date()
  cutoff.setHours(0, 0, 0, 0)
  cutoff.setDate(cutoff.getDate() - (n - 1))
  return new Date(`${dateStr}T00:00:00`) >= cutoff
}

function computeSummary(data, days = 30) {
  const salesAll = data.sales
  const sales = salesAll.filter(s => inRange(s.date, days))
  const activeSales = sales.filter(s => !SALE_INACTIVE.has(s.status))
  const purchases = data.purchases.filter(p => inRange(p.date, days))
  const campaigns = data.marketing.campaigns

  let revenue = 0
  let cogs = 0
  let channelFees = 0
  let collected = 0
  let pendingSettlement = 0
  let customerDue = 0
  const byChannel = Object.fromEntries(data.channels.map(c => [c.id, { id: c.id, name: c.name, revenue: 0, profit: 0, orders: 0, openTickets: 0, adSpend: 0, posts: 0 }]))
  const statusCounts = Object.fromEntries(SALE_STATUSES.map(s => [s, 0]))
  const dailyMap = new Map()
  const dayOf = d => {
    if (!dailyMap.has(d)) dailyMap.set(d, { date: d, revenue: 0, expenses: 0, profit: 0 })
    return dailyMap.get(d)
  }

  for (const s of sales) {
    statusCounts[s.status] = (statusCounts[s.status] || 0) + 1
    if (SALE_INACTIVE.has(s.status)) continue
    const tot = num(s.total)
    const cost = num(s.cogs)
    const fee = num(s.channelFee)
    const paid = num(s.paidAmount)
    revenue += tot
    cogs += cost
    channelFees += fee
    collected += paid
    const due = Math.max(0, tot - paid)
    if (due > 0) {
      if (s.paymentMethod === 'cod' || s.paymentMethod === 'daraz') pendingSettlement += due
      else customerDue += due
    }
    const ch = byChannel[s.channel]
    if (ch) {
      ch.revenue += tot
      ch.profit += tot - cost - fee
      ch.orders += 1
    }
    const row = dayOf(s.date || todayStr())
    row.revenue += tot
    row.profit += tot - cost - fee
  }

  let restockSpend = 0
  let opExpenses = 0
  let supplierDue = 0
  for (const p of purchases) {
    const amt = num(p.amount)
    if (p.type === 'restock') restockSpend += amt
    else opExpenses += amt
    supplierDue += Math.max(0, amt - num(p.paidAmount))
    const row = dayOf(p.date || todayStr())
    row.expenses += amt
  }

  let adSpend = 0
  let adRevenue = 0
  for (const c of campaigns) {
    adSpend += num(c.spent)
    adRevenue += num(c.revenue)
    if (byChannel[c.channel]) byChannel[c.channel].adSpend += num(c.spent)
  }
  for (const p of data.marketing.posts) {
    if (byChannel[p.channel]) byChannel[p.channel].posts += 1
  }
  for (const t of data.support.tickets) {
    if (t.status !== 'resolved' && byChannel[t.channel]) byChannel[t.channel].openTickets += 1
  }

  const grossProfit = revenue - cogs - channelFees
  const netProfit = grossProfit - opExpenses - adSpend
  const margin = revenue > 0 ? netProfit / revenue : 0
  const aov = activeSales.length ? revenue / activeSales.length : 0
  const delivered = statusCounts.delivered || 0
  const fulfillmentRate = activeSales.length ? delivered / activeSales.length : 0
  const custOrders = new Map()
  for (const s of salesAll) {
    if (SALE_INACTIVE.has(s.status)) continue
    const k = s.customerId || s.customerPhone || s.customerName
    if (k) custOrders.set(k, (custOrders.get(k) || 0) + 1)
  }
  const repeatCustomers = [...custOrders.values()].filter(n => n > 1).length
  const repeatRate = custOrders.size ? repeatCustomers / custOrders.size : 0
  const roas = adSpend > 0 ? adRevenue / adSpend : 0

  const unpaidInvoices = data.invoices.filter(i => i.status !== 'paid')
  const unpaidTotal = unpaidInvoices.reduce((s, i) => s + Math.max(0, num(i.total) - num(i.paidAmount)), 0)
  const lowStock = data.products.filter(p => p.active !== false && num(p.stock) <= num(p.lowStock, 5))
  const openTickets = data.support.tickets.filter(isOpenTicket)
  const pendingShip = salesAll.filter(toShip)
  const scheduledPosts = data.marketing.posts.filter(p => p.status === 'scheduled')
  const daily = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date))

  return {
    days,
    revenue,
    cogs,
    channelFees,
    grossProfit,
    opExpenses,
    restockSpend,
    adSpend,
    netProfit,
    margin,
    orders: activeSales.length,
    aov,
    fulfillmentRate,
    repeatRate,
    roas,
    collected,
    pendingSettlement,
    customerDue,
    supplierDue,
    unpaidInvoices: unpaidInvoices.length,
    unpaidTotal,
    lowStockCount: lowStock.length,
    openTicketsCount: openTickets.length,
    pendingShipCount: pendingShip.length,
    scheduledPostsCount: scheduledPosts.length,
    statusCounts,
    byChannel: Object.values(byChannel),
    daily
  }
}

export async function badge() {
  const [sales, { tickets }] = await Promise.all([readCol('sales', []), getSupport()])
  return { badge: ordersBadge({ ship: sales.filter(toShip).length, tickets: tickets.filter(isOpenTicket).length }) }
}

export async function getBusiness(days = 30) {
  const [config, channels, products, customers, sales, invoices, purchases, suppliers, marketing, support, kpis, tasks] = await Promise.all([
    getConfig(),
    getChannels(),
    readCol('products', []),
    readCol('customers', []),
    readCol('sales', []),
    readCol('invoices', []),
    readCol('purchases', []),
    readCol('suppliers', []),
    getMarketing(),
    getSupport(),
    readCol('kpis', []),
    readCol('tasks', [])
  ])
  const data = { config, channels: channels.map(sanitizeChannelForClient), products, customers, sales, invoices, purchases, suppliers, marketing, support, kpis, tasks }
  return { ...data, summary: computeSummary(data, days) }
}

export async function saveConfig(body) {
  const cur = await getConfig()
  const next = {
    ...cur,
    name: str(body.name ?? cur.name, 120) || 'My Business',
    tagline: str(body.tagline ?? cur.tagline, 160),
    phone: str(body.phone ?? cur.phone, 40),
    email: str(body.email ?? cur.email, 120),
    address: str(body.address ?? cur.address, 240),
    website: str(body.website ?? cur.website, 200),
    currency: str(body.currency ?? cur.currency, 8).toUpperCase() || 'BDT',
    symbol: str(body.symbol ?? cur.symbol, 4) || '৳',
    taxRate: Math.max(0, Math.min(100, num(body.taxRate ?? cur.taxRate, 0))),
    invoicePrefix: str(body.invoicePrefix ?? cur.invoicePrefix, 12).toUpperCase() || 'INV',
    nextInvoice: Math.max(1, Math.floor(num(body.nextInvoice ?? cur.nextInvoice, 1)))
  }
  await writeCol('config', next)
  return next
}

export async function saveChannel(body) {
  const list = await getChannels()
  const id = str(body.id, 40).toLowerCase().replace(/[^a-z0-9_-]/g, '') || uid()
  const idx = list.findIndex(c => c.id === id)
  const base = idx >= 0 ? list[idx] : { id, kind: 'custom', commission: 0, active: true, followers: 0, metricLabel: 'Metric', metricValue: 0 }
  const prevInteg = base.integration || {}
  const inInteg = body.integration && typeof body.integration === 'object' ? body.integration : null
  let integration = prevInteg
  if (inInteg) {
    const checklist = {}
    if (inInteg.checklist && typeof inInteg.checklist === 'object') {
      for (const [k, v] of Object.entries(inInteg.checklist)) checklist[str(k, 40)] = Boolean(v)
    } else if (prevInteg.checklist) {
      Object.assign(checklist, prevInteg.checklist)
    }
    const nextKey = inInteg.clearSecret ? '' : (str(inInteg.apiKey, 300) || prevInteg.apiKey || '')
    const mode = ['manual', 'api', 'webhook'].includes(inInteg.mode) ? inInteg.mode : (prevInteg.mode || 'manual')
    const accountId = str(inInteg.accountId ?? prevInteg.accountId, 120)
    const apiEndpoint = str(inInteg.apiEndpoint ?? prevInteg.apiEndpoint, 300)
    const hasSetup = Boolean(accountId || apiEndpoint || nextKey || str(body.url ?? base.url, 300) || str(body.handle ?? base.handle, 80))
    const keepConnected = prevInteg.status === 'connected' && Boolean(apiEndpoint) && apiEndpoint === prevInteg.apiEndpoint && !inInteg.clearSecret
    const status = keepConnected ? 'connected' : hasSetup ? 'configured' : 'not_connected'
    integration = {
      ...prevInteg,
      status,
      mode,
      accountId,
      apiEndpoint,
      apiKey: nextKey,
      checklist
    }
  }
  const item = {
    ...base,
    id,
    name: str(body.name ?? base.name, 80) || id,
    kind: str(body.kind ?? base.kind, 30) || 'custom',
    url: str(body.url ?? base.url, 300),
    handle: str(body.handle ?? base.handle, 80),
    commission: Math.max(0, Math.min(100, num(body.commission ?? base.commission, 0))),
    active: body.active !== undefined ? Boolean(body.active) : base.active,
    followers: Math.max(0, num(body.followers ?? base.followers, 0)),
    metricLabel: str(body.metricLabel ?? base.metricLabel, 60) || 'Metric',
    metricValue: num(body.metricValue ?? base.metricValue, 0),
    notes: str(body.notes ?? base.notes, 1000),
    integration,
    updatedAt: Date.now()
  }
  if (idx >= 0) list[idx] = item
  else list.push(item)
  await writeCol('channels', list)
  return sanitizeChannelForClient(item)
}

function isPrivateIp(ip) {
  const h = ip.toLowerCase().replace(/^\[|\]$/g, '')
  if (h.startsWith('::ffff:')) return isPrivateIp(h.slice(7))
  if (net.isIPv4(h)) {
    const [a, b] = h.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
  }
  if (net.isIPv6(h)) {
    return h === '::' || h === '::1' || /^(fe[89ab]|fc|fd)/i.test(h)
  }
  return false
}

export function isPublicHttpUrl(raw) {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (!h || h === 'localhost' || h.endsWith('.local') || h.endsWith('.localhost') || isPrivateIp(h)) return false
    return true
  } catch {
    return false
  }
}

async function checkPublicUrl(raw) {
  if (!isPublicHttpUrl(raw)) return false
  const h = new URL(raw).hostname.replace(/^\[|\]$/g, '')
  if (net.isIP(h)) return !isPrivateIp(h)
  const addrs = await dns.lookup(h, { all: true }).catch(() => [])
  return addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address))
}

export async function safeFetch(raw, opts = {}, maxRedirects = 3) {
  let cur = raw
  let headers = { ...(opts.headers || {}) }
  for (let i = 0; i <= maxRedirects; i++) {
    if (!(await checkPublicUrl(cur))) throw new Error('Blocked non-public URL')
    const res = await fetch(cur, { ...opts, headers, redirect: 'manual' })
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location')
      if (!loc || i === maxRedirects) return res
      const next = new URL(loc, cur)
      if (next.origin !== new URL(cur).origin) {
        const clean = {}
        for (const [k, v] of Object.entries(headers)) if (k.toLowerCase() !== 'authorization') clean[k] = v
        headers = clean
      }
      cur = next.href
      continue
    }
    return res
  }
}

async function probeApiEndpoint(url, apiKey = '') {
  if (!url || !isPublicHttpUrl(url)) return { ok: false, status: 0, msg: 'No valid public API endpoint configured' }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 5000)
  const headers = { 'user-agent': 'AION/1.0' }
  if (apiKey) headers.authorization = `Bearer ${apiKey}`
  try {
    const res = await safeFetch(url, { method: 'GET', signal: ctrl.signal, headers })
    if (res.status >= 200 && res.status < 300) return { ok: true, status: res.status, msg: `API connected (HTTP ${res.status})` }
    return { ok: false, status: res.status, msg: `API inaccessible (HTTP ${res.status})` }
  } catch (e) {
    return { ok: false, status: 0, msg: e.name === 'AbortError' ? 'API timed out after 5s' : `API unreachable (${e.message})` }
  } finally {
    clearTimeout(timer)
  }
}

async function probeMetaGraph(apiKey, channelId, hint = '') {
  if (!apiKey) return { ok: false, msg: 'No Meta access token configured' }
  const q = ep => fetchSnippet(`https://graph.facebook.com/v20.0/${ep}${ep.includes('?') ? '&' : '?'}access_token=${encodeURIComponent(apiKey)}`)

  // 1. Page Access Token directly on /me
  const direct = await q('me?fields=id,name,followers_count,fan_count')
  if (direct.ok && direct.html) {
    try {
      const g = JSON.parse(direct.html)
      if (g.id) {
        const fol = num(g.followers_count ?? g.fan_count, 0)
        return { ok: true, accountId: g.id, handle: g.name || '', followers: fol, apiEndpoint: `https://graph.facebook.com/v20.0/${g.id}`, msg: `Meta Graph API (${g.name || g.id}${fol ? ` · ${fol} followers` : ''})` }
      }
    } catch {}
  }

  // 2. User Access Token -> list managed Pages via /me/accounts
  const accs = await q('me/accounts?fields=id,name,followers_count,fan_count,instagram_business_account')
  if (accs.ok && accs.html) {
    try {
      const pages = JSON.parse(accs.html).data || []
      if (channelId === 'instagram') {
        const withIg = pages.find(p => p.instagram_business_account?.id)
        if (withIg) {
          const igId = withIg.instagram_business_account.id
          const igRes = await q(`${igId}?fields=id,username,followers_count,media_count`)
          if (igRes.ok && igRes.html) {
            const ig = JSON.parse(igRes.html)
            const fol = num(ig.followers_count, 0)
            return { ok: true, accountId: igId, handle: ig.username ? `@${ig.username}` : '', followers: fol, apiEndpoint: `https://graph.facebook.com/v20.0/${igId}`, msg: `Instagram Graph API (@${ig.username || igId}${fol ? ` · ${fol} followers` : ''})` }
          }
          return { ok: true, accountId: igId, handle: '', followers: 0, apiEndpoint: `https://graph.facebook.com/v20.0/${igId}`, msg: `Instagram Graph API (${igId})` }
        }
      }
      if (pages.length) {
        const h = String(hint || '').toLowerCase().replace(/^@/, '')
        const picked = (h && pages.find(p => p.id === h || (p.name || '').toLowerCase().includes(h))) || pages[0]
        const fol = num(picked.followers_count ?? picked.fan_count, 0)
        const extra = pages.length > 1 ? ` (+${pages.length - 1} more: ${pages.filter(p => p.id !== picked.id).map(p => p.name).join(', ')})` : ''
        return { ok: true, accountId: picked.id, handle: picked.name || '', followers: fol, apiEndpoint: `https://graph.facebook.com/v20.0/${picked.id}`, msg: `Meta Graph API (${picked.name}${fol ? ` · ${fol} followers` : ''})${extra}` }
      }
    } catch {}
  }

  // 3. Fallback: basic /me check for valid User token
  const me = await q('me?fields=id,name')
  if (me.ok && me.html) {
    try {
      const u = JSON.parse(me.html)
      if (u.id) return { ok: true, accountId: u.id, handle: u.name || '', followers: 0, apiEndpoint: `https://graph.facebook.com/v20.0/${u.id}`, msg: `Meta Graph API (${u.name || u.id})` }
    } catch {}
  }
  return { ok: false, msg: `Meta Graph API error (HTTP ${direct.status || me.status || 0})` }
}

export async function verifyChannel(id) {
  const list = await getChannels()
  const idx = list.findIndex(c => c.id === id)
  if (idx < 0) throw httpError(404, 'Channel not found')
  const c = list[idx]
  const integ = c.integration || {}
  const hasSetup = Boolean(c.url || c.handle || integ.accountId || integ.apiEndpoint)
  let ok = false
  let msg = ''
  let status = hasSetup ? 'configured' : 'not_connected'

  if (c.id === 'daraz') {
    const ds = await getDarazStatus()
    if (ds.configured && ds.hasToken) {
      try {
        await verifyDarazConnection()
      } catch (e) {
        c.integration = { ...integ, status: 'configured', lastCheckedAt: Date.now(), lastCheckOk: false, lastCheckMsg: e.message }
        c.updatedAt = Date.now()
        list[idx] = c
        await writeCol('channels', list)
        return sanitizeChannelForClient(c)
      }
      const fresh = await getChannels()
      return sanitizeChannelForClient(fresh.find(x => x.id === 'daraz') || c)
    }
  }

  if ((c.id === 'facebook' || c.id === 'instagram') && integ.apiKey) {
    const r = await probeMetaGraph(integ.apiKey, c.id, c.handle || integ.accountId)
    ok = r.ok
    msg = r.msg
    status = r.ok ? 'connected' : 'configured'
    if (r.ok) {
      if (r.accountId) integ.accountId = r.accountId
      if (r.apiEndpoint) integ.apiEndpoint = r.apiEndpoint
      if (r.followers > 0) c.followers = r.followers
      if (r.handle && !c.handle) c.handle = r.handle
    }
  } else if (integ.apiEndpoint) {
    const r = await probeApiEndpoint(integ.apiEndpoint, integ.apiKey)
    ok = r.ok
    msg = r.msg
    status = r.ok ? 'connected' : 'configured'
  } else {
    ok = false
    msg = hasSetup ? 'Saved · Add an accessible API endpoint to connect' : 'Add an API endpoint or token to connect'
    status = hasSetup ? 'configured' : 'not_connected'
  }

  c.integration = {
    ...integ,
    status,
    lastCheckedAt: Date.now(),
    lastCheckOk: ok,
    lastCheckMsg: msg
  }
  c.updatedAt = Date.now()
  list[idx] = c
  await writeCol('channels', list)
  return sanitizeChannelForClient(c)
}

function normalizePlatformInput(id, rawInput) {
  const raw = str(rawInput, 300)
  if (!raw) return { url: '', handle: '', accountId: '' }
  const isUrl = /^https?:\/\//i.test(raw)
  const cleanSlug = s => s.replace(/^@/, '').replace(/\/+$/, '').trim()

  if (id === 'facebook') {
    if (isUrl) {
      const u = new URL(raw)
      const slug = cleanSlug(u.pathname.split('/').filter(Boolean)[0] || '')
      return { url: raw, handle: slug ? `@${slug}` : '', accountId: slug }
    }
    const slug = cleanSlug(raw.replace(/^(www\.)?facebook\.com\//i, ''))
    return { url: `https://www.facebook.com/${slug}`, handle: `@${slug}`, accountId: slug }
  }
  if (id === 'instagram') {
    if (isUrl) {
      const u = new URL(raw)
      const slug = cleanSlug(u.pathname.split('/').filter(Boolean)[0] || '')
      return { url: raw, handle: slug ? `@${slug}` : '', accountId: slug }
    }
    const slug = cleanSlug(raw.replace(/^(www\.)?instagram\.com\//i, ''))
    return { url: `https://www.instagram.com/${slug}`, handle: `@${slug}`, accountId: slug }
  }
  if (id === 'linkedin') {
    if (isUrl) {
      const u = new URL(raw)
      const parts = u.pathname.split('/').filter(Boolean)
      const slug = cleanSlug(parts[1] || parts[0] || '')
      return { url: raw, handle: slug, accountId: slug }
    }
    const slug = cleanSlug(raw.replace(/^(www\.)?linkedin\.com\/(company|in)\//i, ''))
    return { url: `https://www.linkedin.com/company/${slug}`, handle: slug, accountId: slug }
  }
  if (id === 'daraz') {
    if (isUrl) {
      const u = new URL(raw)
      const parts = u.pathname.split('/').filter(Boolean)
      const slug = cleanSlug(parts[parts.length - 1] || '')
      return { url: raw, handle: slug, accountId: slug }
    }
    const slug = cleanSlug(raw.replace(/^(www\.)?daraz\.com(\.[a-z]{2})?\/shop\//i, ''))
    return { url: `https://www.daraz.com.bd/shop/${slug}`, handle: slug, accountId: slug }
  }
  if (id === 'youtube') {
    if (isUrl) {
      const u = new URL(raw)
      const parts = u.pathname.split('/').filter(Boolean)
      const first = parts[0] || ''
      if (first === 'channel' && parts[1]) return { url: raw, handle: parts[1], accountId: parts[1] }
      return { url: raw, handle: first.startsWith('@') ? first : (first ? `@${first}` : ''), accountId: '' }
    }
    if (/^UC[a-zA-Z0-9_-]{20,}$/.test(raw)) {
      return { url: `https://www.youtube.com/channel/${raw}`, handle: raw, accountId: raw }
    }
    const slug = cleanSlug(raw.replace(/^(www\.)?youtube\.com\//i, ''))
    return { url: `https://www.youtube.com/@${slug}`, handle: `@${slug}`, accountId: '' }
  }
  if (id === 'website') {
    const url = isUrl ? raw : `https://${raw.replace(/^\/+/, '')}`
    try {
      const u = new URL(url)
      return { url: u.origin + (u.pathname === '/' ? '' : u.pathname), handle: u.hostname, accountId: u.hostname }
    } catch {
      return { url: '', handle: raw, accountId: '' }
    }
  }
  if (id === 'shop') {
    return isUrl ? { url: raw, handle: 'Local Shop', accountId: '' } : { url: '', handle: raw, accountId: raw }
  }
  return isUrl ? { url: raw, handle: raw, accountId: '' } : { url: '', handle: raw, accountId: raw }
}

export async function fetchSnippet(url, timeoutMs = 5000, maxChars = 250000) {
  if (!isPublicHttpUrl(url)) return { ok: false, status: 0, html: '', error: 'Invalid public URL' }
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await safeFetch(url, { signal: ctrl.signal, headers: { 'user-agent': 'AION/1.0' } })
    const ct = res.headers.get('content-type') || ''
    const html = ct.includes('text/') || ct.includes('xml') || ct.includes('json') ? (await res.text()).slice(0, maxChars) : ''
    return { ok: res.status >= 200 && res.status < 400, status: res.status, html, error: '' }
  } catch (e) {
    return { ok: false, status: 0, html: '', error: e.name === 'AbortError' ? 'Timed out' : e.message }
  } finally {
    clearTimeout(timer)
  }
}

const pickMeta = (html, prop) => {
  const m = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i')) ||
    html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i'))
  return m ? m[1].trim() : ''
}

export async function autoConnectChannel(id, body = {}) {
  const list = await getChannels()
  const idx = list.findIndex(c => c.id === id)
  if (idx < 0) throw httpError(404, 'Channel not found')
  const c = list[idx]
  const prevInteg = c.integration || {}
  const input = str(body.input ?? c.url ?? c.handle, 300)
  const apiKey = str(body.apiKey, 300) || prevInteg.apiKey || ''

  if (c.id === 'shop') {
    const norm = normalizePlatformInput('shop', input || c.handle || 'Main Branch')
    c.handle = norm.handle || c.handle || 'Main Branch'
    if (norm.url) c.url = norm.url
    const apiRes = prevInteg.apiEndpoint ? await probeApiEndpoint(prevInteg.apiEndpoint, apiKey) : { ok: false, msg: 'Local POS configured · Add POS API endpoint to connect' }
    c.integration = {
      ...prevInteg,
      status: apiRes.ok ? 'connected' : 'configured',
      mode: apiRes.ok ? 'api' : 'manual',
      accountId: norm.accountId || c.handle,
      checklist: { ...(prevInteg.checklist || {}), location: true, pos: true },
      lastCheckedAt: Date.now(),
      lastCheckOk: apiRes.ok,
      lastCheckMsg: apiRes.msg
    }
    c.updatedAt = Date.now()
    list[idx] = c
    await writeCol('channels', list)
    return sanitizeChannelForClient(c)
  }

  if (c.id === 'daraz' && !input && !apiKey) {
    const ds = await getDarazStatus()
    if (ds.configured && ds.hasToken) {
      await verifyDarazConnection()
      const fresh = await getChannels()
      return sanitizeChannelForClient(fresh.find(x => x.id === 'daraz') || c)
    }
  }

  if (!input && !apiKey) throw httpError(400, 'Enter a channel URL, @handle, or API token')
  const norm = input ? normalizePlatformInput(c.id, input) : { url: c.url, handle: c.handle, accountId: prevInteg.accountId }
  if (norm.url) c.url = norm.url
  if (norm.handle) c.handle = norm.handle

  let accountId = norm.accountId || prevInteg.accountId || ''
  let apiEndpoint = prevInteg.apiEndpoint || ''
  let mode = apiKey ? 'api' : (prevInteg.mode || 'manual')
  const detected = []
  let apiConnected = false
  let checkMsg = ''
  const checklist = { ...(prevInteg.checklist || {}) }

  // Official API token sync when user supplies an API key/token.
  if (apiKey && (c.id === 'facebook' || c.id === 'instagram')) {
    const r = await probeMetaGraph(apiKey, c.id, c.handle || accountId)
    if (r.ok) {
      if (r.accountId) accountId = r.accountId
      if (r.handle) c.handle = r.handle
      if (r.followers > 0) c.followers = r.followers
      if (r.apiEndpoint) apiEndpoint = r.apiEndpoint
      mode = 'api'
      apiConnected = true
      detected.push(r.msg)
      if (c.id === 'facebook') checklist.page = true
      if (c.id === 'instagram') checklist.profile = true
    } else {
      detected.push(r.msg)
    }
  }

  // Public URL auto-discovery (discovers metadata & official API/RSS endpoints).
  if (c.url && isPublicHttpUrl(c.url)) {
    const r = await fetchSnippet(c.url, 6000, c.id === 'youtube' ? 2000000 : 250000)
    if (r.ok) {
      const title = pickMeta(r.html, 'og:title') || (r.html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || '').trim()
      if (title) detected.push(title.slice(0, 60))

      if (c.id === 'youtube') {
        const chIdMatch = r.html.match(/<meta[^>]+itemprop=["']identifier["'][^>]+content=["'](UC[a-zA-Z0-9_-]{22})["']/i) ||
          r.html.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})/) ||
          r.html.match(/"(?:channelId|externalId|browseId)":"(UC[a-zA-Z0-9_-]{22})"/) ||
          r.html.match(/channel_id=(UC[a-zA-Z0-9_-]{22})/)
        if (chIdMatch) {
          accountId = chIdMatch[1]
          apiEndpoint = `https://www.youtube.com/feeds/videos.xml?channel_id=${accountId}`
          mode = 'api'
          const rss = await fetchSnippet(apiEndpoint)
          if (rss.ok) {
            apiConnected = true
            const entries = (rss.html.match(/<entry>/g) || []).length
            detected.push(`RSS API connected (${entries} recent videos)`)
          }
        }
        if (apiKey && accountId) {
          const yt = await fetchSnippet(`https://www.googleapis.com/youtube/v3/channels?part=statistics&id=${encodeURIComponent(accountId)}&key=${encodeURIComponent(apiKey)}`)
          if (yt.ok) {
            try {
              const stats = JSON.parse(yt.html).items?.[0]?.statistics
              if (stats?.subscriberCount) c.followers = num(stats.subscriberCount)
              if (stats?.viewCount) c.metricValue = num(stats.viewCount)
              apiConnected = true
              detected.push('YouTube Data API synced')
            } catch {}
          }
        }
        checklist.channel = true
      } else if (c.id === 'website') {
        const platform = /wp-content|woocommerce/i.test(r.html) ? 'WordPress/WooCommerce'
          : /cdn\.shopify\.com/i.test(r.html) ? 'Shopify'
            : /__NEXT_DATA__/i.test(r.html) ? 'Next.js' : 'Custom Web'
        detected.push(`Platform: ${platform}`)
        checklist.url = true
        if (!apiEndpoint && platform === 'WordPress/WooCommerce') {
          const wpUrl = `${new URL(c.url).origin}/wp-json/`
          const wp = await probeApiEndpoint(wpUrl, apiKey)
          if (wp.ok) { apiEndpoint = wpUrl; mode = 'api'; apiConnected = true; detected.push('WP REST API accessible') }
        }
      } else if (c.id === 'daraz') {
        if (!c.commission) c.commission = 12
        checklist.store = true
      } else if (c.id === 'facebook') {
        checklist.page = true
      } else if (c.id === 'instagram') {
        checklist.profile = true
      } else if (c.id === 'linkedin') {
        checklist.page = true
      }
    } else if ([401, 403, 405, 999].includes(r.status)) {
      if (c.id === 'facebook') checklist.page = true
      if (c.id === 'instagram') checklist.profile = true
      if (c.id === 'linkedin') checklist.page = true
      if (c.id === 'daraz') checklist.store = true
    }
  }

  // If a custom apiEndpoint is set and not yet verified, probe it directly.
  if (!apiConnected && apiEndpoint) {
    const probe = await probeApiEndpoint(apiEndpoint, apiKey)
    if (probe.ok) {
      apiConnected = true
      mode = 'api'
      detected.push(probe.msg)
    } else {
      detected.push(probe.msg)
    }
  }

  const hasSetup = Boolean(c.url || c.handle || accountId || apiEndpoint)
  checkMsg = apiConnected
    ? `Connected · ${detected.join(' · ')}`
    : detected.length
      ? `Configured (${detected.join(' · ')}) · Add accessible API to connect`
      : hasSetup
        ? 'Configured · Add an accessible API endpoint/token to connect'
        : 'Add a URL, handle, or API endpoint'

  c.integration = {
    ...prevInteg,
    status: apiConnected ? 'connected' : hasSetup ? 'configured' : 'not_connected',
    mode,
    accountId,
    apiEndpoint,
    apiKey,
    checklist,
    lastCheckedAt: Date.now(),
    lastCheckOk: apiConnected,
    lastCheckMsg: checkMsg
  }
  c.updatedAt = Date.now()
  list[idx] = c
  await writeCol('channels', list)
  return sanitizeChannelForClient(c)
}

export async function saveProduct(body) {
  const name = str(body.name, 140)
  if (!name) throw httpError(400, 'Product name is required')
  const list = await readCol('products', [])
  const id = str(body.id, 40) || uid()
  const idx = list.findIndex(p => p.id === id)
  const prev = idx >= 0 ? list[idx] : {}
  const channelPrices = {}
  if (body.channelPrices && typeof body.channelPrices === 'object') {
    for (const [k, v] of Object.entries(body.channelPrices)) {
      if (v !== '' && v != null && Number.isFinite(Number(v))) channelPrices[str(k, 40)] = Math.max(0, Number(v))
    }
  }
  const item = {
    id,
    sku: str(body.sku ?? prev.sku, 40) || `SKU-${id.slice(0, 6).toUpperCase()}`,
    name,
    category: str(body.category ?? prev.category, 60) || 'General',
    unit: str(body.unit ?? prev.unit, 20) || 'pcs',
    costPrice: Math.max(0, num(body.costPrice ?? prev.costPrice, 0)),
    sellPrice: Math.max(0, num(body.sellPrice ?? prev.sellPrice, 0)),
    channelPrices: body.channelPrices ? channelPrices : (prev.channelPrices || {}),
    stock: Math.max(0, num(body.stock ?? prev.stock, 0)),
    lowStock: Math.max(0, num(body.lowStock ?? prev.lowStock, 5)),
    active: body.active !== undefined ? Boolean(body.active) : (prev.active ?? true),
    notes: str(body.notes ?? prev.notes, 600),
    updatedAt: Date.now()
  }
  if (idx >= 0) list[idx] = item
  else list.unshift(item)
  await writeCol('products', list)
  return item
}

export async function adjustStock(id, delta) {
  const list = await readCol('products', [])
  const p = list.find(x => x.id === id)
  if (!p) throw httpError(404, 'Product not found')
  p.stock = Math.max(0, num(p.stock) + num(delta))
  p.updatedAt = Date.now()
  await writeCol('products', list)
  return p
}

export async function deleteProduct(id) {
  const list = await readCol('products', [])
  const next = list.filter(x => x.id !== id)
  if (next.length === list.length) throw httpError(404, 'Product not found')
  await writeCol('products', next)
  return { ok: true }
}

export async function saveCustomer(body) {
  const name = str(body.name, 120)
  if (!name) throw httpError(400, 'Customer name is required')
  const list = await readCol('customers', [])
  const id = str(body.id, 40) || uid()
  const idx = list.findIndex(c => c.id === id)
  const prev = idx >= 0 ? list[idx] : { createdAt: Date.now() }
  const tags = Array.isArray(body.tags)
    ? body.tags.map(t => str(t, 30)).filter(Boolean)
    : str(body.tags ?? (prev.tags || []).join(','), 200).split(',').map(t => t.trim()).filter(Boolean)
  const item = {
    ...prev,
    id,
    name,
    phone: str(body.phone ?? prev.phone, 40),
    email: str(body.email ?? prev.email, 120),
    address: str(body.address ?? prev.address, 240),
    channel: str(body.channel ?? prev.channel, 40) || 'facebook',
    tags,
    notes: str(body.notes ?? prev.notes, 1000),
    updatedAt: Date.now()
  }
  if (idx >= 0) list[idx] = item
  else list.unshift(item)
  await writeCol('customers', list)
  return item
}

export async function deleteCustomer(id) {
  const list = await readCol('customers', [])
  await writeCol('customers', list.filter(x => x.id !== id))
  return { ok: true }
}

async function applyStockDelta(items, sign) {
  if (!items?.length) return
  const products = await readCol('products', [])
  let changed = false
  for (const it of items) {
    if (!it.productId) continue
    const p = products.find(x => x.id === it.productId)
    if (!p) continue
    p.stock = Math.max(0, num(p.stock) + sign * num(it.qty))
    p.updatedAt = Date.now()
    changed = true
  }
  if (changed) await writeCol('products', products)
}

export async function saveSale(body) {
  const [sales, products, channels] = await Promise.all([readCol('sales', []), readCol('products', []), getChannels()])
  const id = str(body.id, 40) || uid()
  const idx = sales.findIndex(s => s.id === id)
  const prev = idx >= 0 ? sales[idx] : null
  const rawItems = Array.isArray(body.items) ? body.items : prev?.items || []
  const items = rawItems.filter(it => str(it.name, 140) || it.productId).map(it => {
    const prod = it.productId ? products.find(p => p.id === it.productId) : null
    const qty = Math.max(1, num(it.qty, 1))
    const price = Math.max(0, num(it.price ?? prod?.sellPrice, 0))
    const costPrice = Math.max(0, num(it.costPrice ?? prod?.costPrice, 0))
    return { productId: prod?.id || str(it.productId, 40), sku: prod?.sku || str(it.sku, 40), name: str(it.name || prod?.name, 140), qty, price, costPrice }
  })
  if (!items.length) throw httpError(400, 'Add at least one item')

  const channel = str(body.channel ?? prev?.channel, 40) || 'shop'
  const chObj = channels.find(c => c.id === channel)
  const subtotal = items.reduce((s, i) => s + i.qty * i.price, 0)
  const cogs = items.reduce((s, i) => s + i.qty * i.costPrice, 0)
  const discount = Math.max(0, num(body.discount ?? prev?.discount, 0))
  const shipping = Math.max(0, num(body.shipping ?? prev?.shipping, 0))
  const tax = Math.max(0, num(body.tax ?? prev?.tax, 0))
  const total = Math.max(0, subtotal - discount + tax + shipping)
  const defaultFee = chObj?.commission ? Math.round((subtotal - discount) * (chObj.commission / 100) * 100) / 100 : 0
  const channelFee = body.channelFee !== undefined && body.channelFee !== '' ? Math.max(0, num(body.channelFee)) : (prev ? num(prev.channelFee) : defaultFee)
  const status = SALE_STATUSES.includes(body.status) ? body.status : (prev?.status || (channel === 'shop' ? 'delivered' : 'new'))
  const paymentMethod = PAY_METHODS.includes(body.paymentMethod) ? body.paymentMethod : (prev?.paymentMethod || (channel === 'shop' ? 'cash' : 'cod'))
  const paidAmount = body.paidAmount !== undefined && body.paidAmount !== ''
    ? Math.max(0, Math.min(total, num(body.paidAmount)))
    : (prev ? num(prev.paidAmount) : (paymentMethod === 'cod' || paymentMethod === 'daraz' ? 0 : total))
  const paymentStatus = paidAmount >= total ? 'paid' : paidAmount > 0 ? 'partial' : 'unpaid'

  const item = {
    id,
    orderNo: prev?.orderNo || `ORD-${String(sales.length + 1).padStart(4, '0')}`,
    date: str(body.date ?? prev?.date, 20) || todayStr(),
    channel,
    customerId: str(body.customerId ?? prev?.customerId, 40),
    customerName: str(body.customerName ?? prev?.customerName, 120) || (channel === 'shop' ? 'Walk-in Customer' : 'Customer'),
    customerPhone: str(body.customerPhone ?? prev?.customerPhone, 40),
    items,
    subtotal,
    discount,
    tax,
    shipping,
    channelFee,
    total,
    cogs,
    paymentMethod,
    paidAmount,
    paymentStatus,
    status,
    courier: str(body.courier ?? prev?.courier, 60),
    trackingId: str(body.trackingId ?? prev?.trackingId, 80),
    invoiceId: prev?.invoiceId || '',
    notes: str(body.notes ?? prev?.notes, 600),
    createdAt: prev?.createdAt || Date.now(),
    updatedAt: Date.now()
  }

  // Reconcile stock cleanly on create or status/item edits.
  if (prev && !SALE_INACTIVE.has(prev.status)) await applyStockDelta(prev.items, +1)
  if (!SALE_INACTIVE.has(item.status)) await applyStockDelta(item.items, -1)

  if (idx >= 0) sales[idx] = item
  else sales.unshift(item)
  await writeCol('sales', sales)

  // Auto-add new customer to CRM when phone or named non-walk-in customer is recorded.
  if (!item.customerId && item.customerName && item.customerName !== 'Walk-in Customer' && item.customerName !== 'Customer') {
    const customers = await readCol('customers', [])
    const match = customers.find(c =>
      (item.customerPhone && c.phone && c.phone === item.customerPhone) ||
      c.name.toLowerCase() === item.customerName.toLowerCase()
    )
    if (!match) {
      const nc = { id: uid(), name: item.customerName, phone: item.customerPhone, email: '', address: '', channel: item.channel, tags: [], notes: '', createdAt: Date.now(), updatedAt: Date.now() }
      customers.unshift(nc)
      await writeCol('customers', customers)
      item.customerId = nc.id
      await writeCol('sales', sales)
    }
  }
  return item
}

export async function deleteSale(id) {
  const sales = await readCol('sales', [])
  const prev = sales.find(s => s.id === id)
  if (!prev) throw httpError(404, 'Sale not found')
  if (!SALE_INACTIVE.has(prev.status)) await applyStockDelta(prev.items, +1)
  await writeCol('sales', sales.filter(s => s.id !== id))
  return { ok: true }
}

export async function saveInvoice(body) {
  const [invoices, config] = await Promise.all([readCol('invoices', []), getConfig()])
  const id = str(body.id, 40) || uid()
  const idx = invoices.findIndex(x => x.id === id)
  const prev = idx >= 0 ? invoices[idx] : null
  const items = (Array.isArray(body.items) ? body.items : prev?.items || [])
    .filter(it => str(it.name, 140))
    .map(it => ({ name: str(it.name, 140), qty: Math.max(1, num(it.qty, 1)), price: Math.max(0, num(it.price, 0)) }))
  if (!items.length) throw httpError(400, 'Add at least one line item')

  const subtotal = items.reduce((s, i) => s + i.qty * i.price, 0)
  const discount = Math.max(0, num(body.discount ?? prev?.discount, 0))
  const tax = Math.max(0, num(body.tax ?? prev?.tax, 0))
  const shipping = Math.max(0, num(body.shipping ?? prev?.shipping, 0))
  const total = Math.max(0, subtotal - discount + tax + shipping)
  const paidAmount = Math.max(0, Math.min(total, num(body.paidAmount ?? prev?.paidAmount, 0)))
  const status = INV_STATUSES.includes(body.status) ? body.status : (paidAmount >= total && total > 0 ? 'paid' : prev?.status || 'sent')

  let number = prev?.number || str(body.number, 40)
  if (!number) {
    const yr = new Date().getFullYear()
    number = `${config.invoicePrefix}-${yr}-${String(config.nextInvoice).padStart(4, '0')}`
    await writeCol('config', { ...config, nextInvoice: config.nextInvoice + 1 })
  }

  const item = {
    id,
    number,
    saleId: str(body.saleId ?? prev?.saleId, 40),
    date: str(body.date ?? prev?.date, 20) || todayStr(),
    dueDate: str(body.dueDate ?? prev?.dueDate, 20) || todayStr(),
    customerId: str(body.customerId ?? prev?.customerId, 40),
    customerName: str(body.customerName ?? prev?.customerName, 120) || 'Customer',
    customerPhone: str(body.customerPhone ?? prev?.customerPhone, 40),
    customerAddress: str(body.customerAddress ?? prev?.customerAddress, 240),
    channel: str(body.channel ?? prev?.channel, 40) || 'shop',
    items,
    subtotal,
    discount,
    tax,
    shipping,
    total,
    paidAmount: status === 'paid' ? total : paidAmount,
    paymentMethod: PAY_METHODS.includes(body.paymentMethod) ? body.paymentMethod : (prev?.paymentMethod || 'cash'),
    status,
    notes: str(body.notes ?? prev?.notes, 600),
    createdAt: prev?.createdAt || Date.now(),
    updatedAt: Date.now()
  }

  if (idx >= 0) invoices[idx] = item
  else invoices.unshift(item)
  await writeCol('invoices', invoices)
  return item
}

export async function invoiceFromSale(saleId) {
  const [sales, customers] = await Promise.all([readCol('sales', []), readCol('customers', [])])
  const sale = sales.find(s => s.id === saleId)
  if (!sale) throw httpError(404, 'Sale not found')
  if (sale.invoiceId) {
    const existing = (await readCol('invoices', [])).find(i => i.id === sale.invoiceId)
    if (existing) return existing
  }
  const cust = sale.customerId ? customers.find(c => c.id === sale.customerId) : null
  const inv = await saveInvoice({
    saleId: sale.id,
    date: sale.date,
    dueDate: sale.date,
    customerId: sale.customerId,
    customerName: sale.customerName,
    customerPhone: sale.customerPhone || cust?.phone || '',
    customerAddress: cust?.address || '',
    channel: sale.channel,
    items: sale.items.map(i => ({ name: i.name, qty: i.qty, price: i.price })),
    discount: sale.discount,
    tax: sale.tax,
    shipping: sale.shipping,
    paidAmount: sale.paidAmount,
    paymentMethod: sale.paymentMethod,
    status: sale.paymentStatus === 'paid' ? 'paid' : 'sent',
    notes: sale.notes
  })
  sale.invoiceId = inv.id
  await writeCol('sales', sales)
  return inv
}

export async function deleteInvoice(id) {
  const list = await readCol('invoices', [])
  await writeCol('invoices', list.filter(x => x.id !== id))
  return { ok: true }
}

export async function savePurchase(body) {
  const list = await readCol('purchases', [])
  const id = str(body.id, 40) || uid()
  const idx = list.findIndex(x => x.id === id)
  const prev = idx >= 0 ? list[idx] : null
  const type = body.type === 'restock' ? 'restock' : 'expense'
  const items = Array.isArray(body.items)
    ? body.items.filter(i => str(i.name, 140) || i.productId).map(i => ({
      productId: str(i.productId, 40),
      name: str(i.name, 140),
      qty: Math.max(1, num(i.qty, 1)),
      unitCost: Math.max(0, num(i.unitCost, 0))
    }))
    : (prev?.items || [])
  const calcAmt = items.length ? items.reduce((s, i) => s + i.qty * i.unitCost, 0) : 0
  const amount = Math.max(0, num(body.amount, calcAmt))
  if (amount <= 0 && !items.length) throw httpError(400, 'Amount or items required')
  const status = ['ordered', 'received', 'paid'].includes(body.status) ? body.status : (prev?.status || 'paid')
  const paidAmount = status === 'paid' ? amount : Math.max(0, Math.min(amount, num(body.paidAmount ?? prev?.paidAmount, 0)))

  let restocked = Boolean(prev?.restocked)
  if (type === 'restock' && !restocked && (status === 'received' || status === 'paid') && items.length) {
    const products = await readCol('products', [])
    let touched = false
    for (const it of items) {
      if (!it.productId) continue
      const p = products.find(x => x.id === it.productId)
      if (!p) continue
      p.stock = Math.max(0, num(p.stock) + it.qty)
      if (it.unitCost > 0) p.costPrice = it.unitCost
      p.updatedAt = Date.now()
      touched = true
    }
    if (touched) await writeCol('products', products)
    restocked = true
  }

  const item = {
    id,
    type,
    date: str(body.date ?? prev?.date, 20) || todayStr(),
    supplierId: str(body.supplierId ?? prev?.supplierId, 40),
    supplierName: str(body.supplierName ?? prev?.supplierName, 120) || (type === 'restock' ? 'Supplier' : 'Vendor'),
    category: str(body.category ?? prev?.category, 60) || (type === 'restock' ? 'Inventory' : 'Operations'),
    items,
    amount,
    paidAmount,
    paymentMethod: PAY_METHODS.includes(body.paymentMethod) ? body.paymentMethod : (prev?.paymentMethod || 'cash'),
    status,
    restocked,
    notes: str(body.notes ?? prev?.notes, 600),
    createdAt: prev?.createdAt || Date.now(),
    updatedAt: Date.now()
  }
  if (idx >= 0) list[idx] = item
  else list.unshift(item)
  await writeCol('purchases', list)
  return item
}

export async function deletePurchase(id) {
  const list = await readCol('purchases', [])
  await writeCol('purchases', list.filter(x => x.id !== id))
  return { ok: true }
}

export async function saveSupplier(body) {
  const name = str(body.name, 120)
  if (!name) throw httpError(400, 'Supplier name is required')
  const list = await readCol('suppliers', [])
  const id = str(body.id, 40) || uid()
  const idx = list.findIndex(x => x.id === id)
  const prev = idx >= 0 ? list[idx] : { createdAt: Date.now() }
  const item = {
    ...prev,
    id,
    name,
    phone: str(body.phone ?? prev.phone, 40),
    email: str(body.email ?? prev.email, 120),
    address: str(body.address ?? prev.address, 240),
    category: str(body.category ?? prev.category, 60),
    notes: str(body.notes ?? prev.notes, 600),
    updatedAt: Date.now()
  }
  if (idx >= 0) list[idx] = item
  else list.unshift(item)
  await writeCol('suppliers', list)
  return item
}

export async function deleteSupplier(id) {
  const list = await readCol('suppliers', [])
  await writeCol('suppliers', list.filter(x => x.id !== id))
  return { ok: true }
}

export async function savePost(body) {
  const title = str(body.title, 160)
  if (!title) throw httpError(400, 'Post title is required')
  const m = await getMarketing()
  const id = str(body.id, 40) || uid()
  const idx = m.posts.findIndex(x => x.id === id)
  const prev = idx >= 0 ? m.posts[idx] : { createdAt: Date.now() }
  const item = {
    ...prev,
    id,
    title,
    channel: str(body.channel ?? prev.channel, 40) || 'facebook',
    kind: str(body.kind ?? prev.kind, 40) || 'post',
    status: ['idea', 'draft', 'scheduled', 'published'].includes(body.status) ? body.status : (prev.status || 'idea'),
    scheduledDate: str(body.scheduledDate ?? prev.scheduledDate, 20) || todayStr(),
    url: str(body.url ?? prev.url, 300),
    caption: str(body.caption ?? prev.caption, 4000),
    notes: str(body.notes ?? prev.notes, 600),
    updatedAt: Date.now()
  }
  if (idx >= 0) m.posts[idx] = item
  else m.posts.unshift(item)
  await writeCol('marketing', m)
  return item
}

export async function deletePost(id) {
  const m = await getMarketing()
  m.posts = m.posts.filter(x => x.id !== id)
  await writeCol('marketing', m)
  return { ok: true }
}

export async function saveCampaign(body) {
  const name = str(body.name, 140)
  if (!name) throw httpError(400, 'Campaign name is required')
  const m = await getMarketing()
  const id = str(body.id, 40) || uid()
  const idx = m.campaigns.findIndex(x => x.id === id)
  const prev = idx >= 0 ? m.campaigns[idx] : { createdAt: Date.now() }
  const item = {
    ...prev,
    id,
    name,
    channel: str(body.channel ?? prev.channel, 40) || 'facebook',
    status: ['planned', 'active', 'paused', 'ended'].includes(body.status) ? body.status : (prev.status || 'active'),
    startDate: str(body.startDate ?? prev.startDate, 20) || todayStr(),
    endDate: str(body.endDate ?? prev.endDate, 20),
    budget: Math.max(0, num(body.budget ?? prev.budget, 0)),
    spent: Math.max(0, num(body.spent ?? prev.spent, 0)),
    leads: Math.max(0, num(body.leads ?? prev.leads, 0)),
    revenue: Math.max(0, num(body.revenue ?? prev.revenue, 0)),
    notes: str(body.notes ?? prev.notes, 600),
    updatedAt: Date.now()
  }
  if (idx >= 0) m.campaigns[idx] = item
  else m.campaigns.unshift(item)
  await writeCol('marketing', m)
  return item
}

export async function deleteCampaign(id) {
  const m = await getMarketing()
  m.campaigns = m.campaigns.filter(x => x.id !== id)
  await writeCol('marketing', m)
  return { ok: true }
}

export async function saveTicket(body) {
  const subject = str(body.subject, 180)
  const sup = await getSupport()
  const id = str(body.id, 40) || uid()
  const idx = sup.tickets.findIndex(x => x.id === id)
  const prev = idx >= 0 ? sup.tickets[idx] : null
  if (!subject && !prev) throw httpError(400, 'Subject is required')
  const messages = Array.isArray(prev?.messages) ? [...prev.messages] : []
  if (str(body.note, 2000)) messages.push({ by: str(body.by, 30) || 'me', text: str(body.note, 2000), at: Date.now() })
  const item = {
    id,
    ticketNo: prev?.ticketNo || `SUP-${String(sup.tickets.length + 1).padStart(4, '0')}`,
    channel: str(body.channel ?? prev?.channel, 40) || 'facebook',
    customerId: str(body.customerId ?? prev?.customerId, 40),
    customerName: str(body.customerName ?? prev?.customerName, 120) || 'Customer',
    customerPhone: str(body.customerPhone ?? prev?.customerPhone, 40),
    saleId: str(body.saleId ?? prev?.saleId, 40),
    subject: subject || prev.subject,
    priority: ['low', 'medium', 'high'].includes(body.priority) ? body.priority : (prev?.priority || 'medium'),
    status: ['open', 'waiting', 'resolved'].includes(body.status) ? body.status : (prev?.status || 'open'),
    messages,
    createdAt: prev?.createdAt || Date.now(),
    updatedAt: Date.now()
  }
  if (idx >= 0) sup.tickets[idx] = item
  else sup.tickets.unshift(item)
  await writeCol('support', sup)
  return item
}

export async function deleteTicket(id) {
  const sup = await getSupport()
  sup.tickets = sup.tickets.filter(x => x.id !== id)
  await writeCol('support', sup)
  return { ok: true }
}

export async function saveTemplate(body) {
  const title = str(body.title, 100)
  const text = str(body.body, 2000)
  if (!title || !text) throw httpError(400, 'Title and body are required')
  const sup = await getSupport()
  const id = str(body.id, 40) || uid()
  const idx = sup.templates.findIndex(x => x.id === id)
  const item = { id, title, body: text }
  if (idx >= 0) sup.templates[idx] = item
  else sup.templates.unshift(item)
  await writeCol('support', sup)
  return item
}

export async function deleteTemplate(id) {
  const sup = await getSupport()
  sup.templates = sup.templates.filter(x => x.id !== id)
  await writeCol('support', sup)
  return { ok: true }
}

export async function saveKpi(body) {
  const name = str(body.name, 120)
  if (!name) throw httpError(400, 'KPI name is required')
  const list = await readCol('kpis', [])
  const id = str(body.id, 40) || uid()
  const idx = list.findIndex(x => x.id === id)
  const prev = idx >= 0 ? list[idx] : {}
  const item = {
    id,
    name,
    category: str(body.category ?? prev.category, 50) || 'Growth',
    channel: str(body.channel ?? prev.channel, 40) || 'all',
    unit: str(body.unit ?? prev.unit, 20),
    period: ['daily', 'weekly', 'monthly'].includes(body.period) ? body.period : (prev.period || 'monthly'),
    target: Math.max(0, num(body.target ?? prev.target, 0)),
    current: Math.max(0, num(body.current ?? prev.current, 0)),
    notes: str(body.notes ?? prev.notes, 400),
    updatedAt: Date.now()
  }
  if (idx >= 0) list[idx] = item
  else list.unshift(item)
  await writeCol('kpis', list)
  return item
}

export async function deleteKpi(id) {
  const list = await readCol('kpis', [])
  await writeCol('kpis', list.filter(x => x.id !== id))
  return { ok: true }
}

export async function saveTask(body) {
  const list = await readCol('tasks', [])
  const id = str(body.id, 40) || uid()
  const idx = list.findIndex(x => x.id === id)
  const prev = idx >= 0 ? list[idx] : null
  const text = str(body.text ?? prev?.text, 240)
  if (!text) throw httpError(400, 'Task text is required')
  const item = {
    id,
    text,
    done: body.done !== undefined ? Boolean(body.done) : Boolean(prev?.done),
    due: str(body.due ?? prev?.due, 20),
    channel: str(body.channel ?? prev?.channel, 40) || 'all',
    createdAt: prev?.createdAt || Date.now()
  }
  if (idx >= 0) list[idx] = item
  else list.unshift(item)
  await writeCol('tasks', list)
  return item
}

export async function deleteTask(id) {
  const list = await readCol('tasks', [])
  await writeCol('tasks', list.filter(x => x.id !== id))
  return { ok: true }
}

const csvEsc = v => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function parseCsvLines(text) {
  const rows = []
  let row = []
  let cell = ''
  let inQ = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') inQ = false
      else cell += ch
    } else if (ch === '"') {
      inQ = true
    } else if (ch === ',') {
      row.push(cell.trim()); cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell.trim())
      if (row.some(Boolean)) rows.push(row)
      row = []; cell = ''
    } else {
      cell += ch
    }
  }
  row.push(cell.trim())
  if (row.some(Boolean)) rows.push(row)
  return rows
}

export async function importCsv(kind, csvText, defaultChannel = 'daraz') {
  const rows = parseCsvLines(String(csvText || ''))
  if (rows.length < 2) throw httpError(400, 'CSV needs a header row and at least one data row')
  const headers = rows[0].map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''))
  const col = (...names) => headers.findIndex(h => names.some(n => h.includes(n)))
  const dataRows = rows.slice(1)
  let imported = 0

  if (kind === 'products') {
    const iName = col('name', 'product', 'title', 'item')
    if (iName < 0) throw httpError(400, 'CSV missing product name column')
    const iSku = col('sku', 'code')
    const iCat = col('category', 'cat')
    const iCost = col('cost', 'buy')
    const iPrice = col('sell', 'price', 'mrp')
    const iStock = col('stock', 'qty', 'quantity')
    for (const r of dataRows) {
      if (!r[iName]) continue
      await saveProduct({
        name: r[iName],
        sku: iSku >= 0 ? r[iSku] : '',
        category: iCat >= 0 ? r[iCat] : 'General',
        costPrice: iCost >= 0 ? num(r[iCost]) : 0,
        sellPrice: iPrice >= 0 ? num(r[iPrice]) : 0,
        stock: iStock >= 0 ? num(r[iStock]) : 0
      })
      imported++
    }
    return { ok: true, imported }
  }

  if (kind === 'sales') {
    const iItem = col('item', 'product', 'title')
    const iCust = col('customer', 'buyer', 'name')
    const iPhone = col('phone', 'mobile', 'tel')
    const iDate = col('date', 'created')
    const iCh = col('channel', 'source', 'platform')
    const iQty = col('qty', 'quantity')
    const iTotal = col('total', 'amount', 'price')
    const iStatus = col('status')
    const iCourier = col('courier', 'shippingprovider')
    const iTrack = col('track', 'awb')
    for (const r of dataRows) {
      const totalVal = iTotal >= 0 ? num(r[iTotal]) : 0
      const qty = Math.max(1, iQty >= 0 ? num(r[iQty], 1) : 1)
      const itemName = (iItem >= 0 && r[iItem]) || 'Imported Item'
      if (!totalVal && !r[iCust] && !r[iItem]) continue
      await saveSale({
        date: iDate >= 0 && /^\d{4}-\d{2}-\d{2}/.test(r[iDate]) ? r[iDate].slice(0, 10) : todayStr(),
        channel: (iCh >= 0 && r[iCh] ? r[iCh].toLowerCase() : defaultChannel) || 'daraz',
        customerName: (iCust >= 0 && r[iCust]) || 'Customer',
        customerPhone: iPhone >= 0 ? r[iPhone] : '',
        items: [{ name: itemName, qty, price: Math.round((totalVal / qty) * 100) / 100 }],
        status: iStatus >= 0 && SALE_STATUSES.includes(r[iStatus].toLowerCase()) ? r[iStatus].toLowerCase() : 'confirmed',
        courier: iCourier >= 0 ? r[iCourier] : '',
        trackingId: iTrack >= 0 ? r[iTrack] : ''
      })
      imported++
    }
    return { ok: true, imported }
  }
  throw httpError(400, 'Supported CSV import types: products, sales')
}

export async function exportCsv(kind) {
  const b = await getBusiness('all')
  let headers = []
  let rows = []
  if (kind === 'sales') {
    headers = ['OrderNo', 'Date', 'Channel', 'Customer', 'Phone', 'Subtotal', 'Discount', 'Shipping', 'ChannelFee', 'Total', 'COGS', 'Paid', 'PaymentMethod', 'Status', 'Courier', 'Tracking']
    rows = b.sales.map(s => [s.orderNo, s.date, s.channel, s.customerName, s.customerPhone, s.subtotal, s.discount, s.shipping, s.channelFee, s.total, s.cogs, s.paidAmount, s.paymentMethod, s.status, s.courier, s.trackingId])
  } else if (kind === 'invoices') {
    headers = ['Number', 'Date', 'DueDate', 'Customer', 'Phone', 'Channel', 'Subtotal', 'Discount', 'Tax', 'Shipping', 'Total', 'Paid', 'Status']
    rows = b.invoices.map(i => [i.number, i.date, i.dueDate, i.customerName, i.customerPhone, i.channel, i.subtotal, i.discount, i.tax, i.shipping, i.total, i.paidAmount, i.status])
  } else if (kind === 'products') {
    headers = ['SKU', 'Name', 'Category', 'Unit', 'CostPrice', 'SellPrice', 'Stock', 'LowStock', 'Active']
    rows = b.products.map(p => [p.sku, p.name, p.category, p.unit, p.costPrice, p.sellPrice, p.stock, p.lowStock, p.active])
  } else if (kind === 'customers') {
    headers = ['Name', 'Phone', 'Email', 'Channel', 'Address', 'Tags', 'Notes']
    rows = b.customers.map(c => [c.name, c.phone, c.email, c.channel, c.address, (c.tags || []).join('; '), c.notes])
  } else if (kind === 'purchases') {
    headers = ['Date', 'Type', 'Supplier', 'Category', 'Amount', 'Paid', 'PaymentMethod', 'Status', 'Notes']
    rows = b.purchases.map(p => [p.date, p.type, p.supplierName, p.category, p.amount, p.paidAmount, p.paymentMethod, p.status, p.notes])
  } else {
    throw httpError(400, 'Unknown export type')
  }
  const csv = [headers, ...rows].map(r => r.map(csvEsc).join(',')).join('\n')
  return { data: csv, type: 'text/csv; charset=utf-8' }
}

export async function exportBackup() {
  const b = await getBusiness('all')
  const { summary, ...raw } = b
  return { version: 1, exportedAt: new Date().toISOString(), ...raw }
}

export async function importBackup(body) {
  if (!body || typeof body !== 'object') throw httpError(400, 'Invalid backup file')
  const keys = ['config', 'channels', 'products', 'customers', 'sales', 'invoices', 'purchases', 'suppliers', 'marketing', 'support', 'kpis', 'tasks']
  let restored = 0
  for (const k of keys) {
    if (body[k] === undefined) continue
    await writeCol(k, body[k])
    restored++
  }
  if (!restored) throw httpError(400, 'Backup contained no business data')
  return { ok: true, restored }
}

async function resolveFacebookPage() {
  const list = await getChannels()
  const fb = list.find(c => c.id === 'facebook')
  const token = fb?.integration?.apiKey || ''
  if (!token) throw httpError(400, 'Facebook API token not configured. Connect Facebook in Business → Settings first.')
  let pageId = fb.integration?.accountId || ''
  let pageName = fb.handle || 'Facebook Page'
  let pageToken = token

  const accsRes = await fetchSnippet(`https://graph.facebook.com/v20.0/me/accounts?fields=id,name,access_token&access_token=${encodeURIComponent(token)}`, 7000)
  if (accsRes.ok && accsRes.html) {
    try {
      const pages = JSON.parse(accsRes.html).data || []
      if (pages.length) {
        const hint = String(pageId || fb.handle || '').toLowerCase().replace(/^@/, '')
        const picked = (hint && pages.find(p => p.id === hint || (p.name || '').toLowerCase().includes(hint))) || pages[0]
        pageId = picked.id
        pageName = picked.name || pageName
        if (picked.access_token) pageToken = picked.access_token
      }
    } catch {}
  }
  if (!pageId) {
    const me = await fetchSnippet(`https://graph.facebook.com/v20.0/me?fields=id,name&access_token=${encodeURIComponent(token)}`, 6000)
    if (me.ok && me.html) {
      try {
        const u = JSON.parse(me.html)
        if (u.id) pageId = u.id
        if (u.name) pageName = u.name
      } catch {}
    }
  }
  if (!pageId) throw httpError(400, 'Could not resolve Facebook Page ID from token')
  return { pageId, pageName, pageToken }
}

async function metaJson(url, opts = {}) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 8000)
  try {
    const res = await safeFetch(url, { ...opts, signal: ctrl.signal })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return { ok: false, status: res.status, error: data?.error?.message || `HTTP ${res.status}`, data }
    return { ok: true, status: res.status, data }
  } catch (e) {
    return { ok: false, status: 0, error: e.name === 'AbortError' ? 'Timed out' : e.message, data: {} }
  } finally {
    clearTimeout(timer)
  }
}

export async function getFacebookFeed() {
  const { pageId, pageName, pageToken } = await resolveFacebookPage()
  const encT = encodeURIComponent(pageToken)
  const [postsRes, convRes] = await Promise.all([
    metaJson(`https://graph.facebook.com/v20.0/${pageId}/posts?fields=id,message,story,created_time,permalink_url,likes.summary(true),comments.limit(10){id,from,message,created_time}&limit=15&access_token=${encT}`),
    metaJson(`https://graph.facebook.com/v20.0/${pageId}/conversations?fields=id,updated_time,participants,messages.limit(8){id,from,message,created_time}&limit=15&access_token=${encT}`)
  ])
  const posts = (postsRes.ok ? postsRes.data.data || [] : []).map(p => ({
    id: p.id,
    message: p.message || p.story || '(No text)',
    createdAt: p.created_time,
    url: p.permalink_url || '',
    likes: p.likes?.summary?.total_count || 0,
    comments: (p.comments?.data || []).map(c => ({
      id: c.id,
      from: c.from?.name || 'User',
      message: c.message || '',
      createdAt: c.created_time
    }))
  }))
  const conversations = (convRes.ok ? convRes.data.data || [] : []).map(cv => {
    const other = (cv.participants?.data || []).find(x => x.id !== pageId) || cv.participants?.data?.[0]
    return {
      id: cv.id,
      updatedAt: cv.updated_time,
      participantId: other?.id || '',
      participantName: other?.name || 'Facebook User',
      messages: (cv.messages?.data || []).reverse().map(m => ({
        id: m.id,
        from: m.from?.name || 'User',
        isPage: m.from?.id === pageId,
        message: m.message || '',
        createdAt: m.created_time
      }))
    }
  })
  return {
    connected: true,
    pageId,
    pageName,
    posts,
    conversations,
    postsError: postsRes.ok ? '' : postsRes.error,
    messagesError: convRes.ok ? '' : convRes.error
  }
}

export async function replyFacebookComment(body) {
  const objectId = str(body.objectId, 120)
  const message = str(body.message, 2000)
  if (!objectId || !message) throw httpError(400, 'Post/comment ID and reply message are required')
  const { pageToken } = await resolveFacebookPage()
  const r = await metaJson(`https://graph.facebook.com/v20.0/${encodeURIComponent(objectId)}/comments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message, access_token: pageToken })
  })
  if (!r.ok) throw httpError(400, r.error)
  return { ok: true, id: r.data.id }
}

export async function sendFacebookMessage(body) {
  const recipientId = str(body.recipientId, 120)
  const message = str(body.message, 2000)
  if (!recipientId || !message) throw httpError(400, 'Recipient ID and message are required')
  const { pageId, pageToken } = await resolveFacebookPage()
  const r = await metaJson(`https://graph.facebook.com/v20.0/${encodeURIComponent(pageId)}/messages`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ recipient: { id: recipientId }, message: { text: message }, messaging_type: 'RESPONSE', access_token: pageToken })
  })
  if (!r.ok) throw httpError(400, r.error)
  return { ok: true, id: r.data.message_id || r.data.id }
}

export async function publishMultiSocial(body) {
  const title = str(body.title, 160)
  const caption = str(body.caption, 4000)
  const link = str(body.url, 300)
  const kind = str(body.kind, 40) || 'post'
  const scheduledDate = str(body.scheduledDate, 20) || todayStr()
  const targets = Array.isArray(body.channels) ? body.channels.map(x => str(x, 40)).filter(Boolean) : []
  if (!caption && !title) throw httpError(400, 'Write a caption or title')
  if (!targets.length) throw httpError(400, 'Select at least one channel')

  const allChannels = await getChannels()
  const results = []
  for (const chId of targets) {
    const ch = allChannels.find(c => c.id === chId)
    let status = 'scheduled'
    let liveUrl = link
    let note = 'Queued in Content Calendar'
    let live = false

    if (chId === 'facebook' && ch?.integration?.apiKey) {
      try {
        const { pageId, pageToken } = await resolveFacebookPage()
        const payload = { message: caption || title, access_token: pageToken }
        if (link && isPublicHttpUrl(link)) payload.link = link
        const r = await metaJson(`https://graph.facebook.com/v20.0/${encodeURIComponent(pageId)}/feed`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload)
        })
        if (r.ok) {
          status = 'published'
          live = true
          if (r.data.id) liveUrl = `https://www.facebook.com/${r.data.id}`
          note = 'Published live to Facebook'
        } else {
          note = `Saved as draft (FB API: ${r.error})`
          status = 'draft'
        }
      } catch (e) {
        note = `Saved as draft (${e.message})`
        status = 'draft'
      }
    } else if (ch?.integration?.mode === 'webhook' && ch.integration?.apiEndpoint && isPublicHttpUrl(ch.integration.apiEndpoint)) {
      const headers = { 'content-type': 'application/json' }
      if (ch.integration.apiKey) headers.authorization = `Bearer ${ch.integration.apiKey}`
      const r = await metaJson(ch.integration.apiEndpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ channel: chId, title, caption, url: link, kind })
      })
      if (r.ok) {
        status = 'published'
        live = true
        note = 'Published via webhook'
      } else {
        note = `Saved as draft (Webhook: ${r.error})`
        status = 'draft'
      }
    }

    await savePost({
      title: title || caption.slice(0, 70),
      channel: chId,
      kind,
      status,
      scheduledDate,
      url: liveUrl,
      caption,
      notes: note
    })
    results.push({ channel: chId, name: ch?.name || chId, status, live, note })
  }
  return { ok: true, results }
}

export async function aiBusiness(kind, payload = {}) {
  const b = await getBusiness(30)
  const sym = b.config.symbol
  if (kind === 'brief') {
    const s = b.summary
    const topCh = [...s.byChannel].sort((a, b2) => b2.revenue - a.revenue).slice(0, 4).map(c => `${c.name}: ${sym}${Math.round(c.revenue)} (${c.orders} orders)`).join(', ')
    const low = b.products.filter(p => p.stock <= p.lowStock).slice(0, 5).map(p => `${p.name} (${p.stock})`).join(', ') || 'none'
    const prompt = `You are a practical solo-business advisor for "${b.config.name}".
Last 30 days snapshot:
- Revenue: ${sym}${Math.round(s.revenue)}, Gross Profit: ${sym}${Math.round(s.grossProfit)}, Net Profit: ${sym}${Math.round(s.netProfit)} (${Math.round(s.margin * 100)}%)
- Orders: ${s.orders}, Pending to ship: ${s.pendingShipCount}, Unpaid invoices: ${s.unpaidInvoices} (${sym}${Math.round(s.unpaidTotal)})
- Cash collected: ${sym}${Math.round(s.collected)}, Pending COD/Daraz settlement: ${sym}${Math.round(s.pendingSettlement)}, Customer dues: ${sym}${Math.round(s.customerDue)}, Supplier dues: ${sym}${Math.round(s.supplierDue)}
- Top channels: ${topCh || 'none yet'}
- Low stock items: ${low}
- Open support tickets: ${s.openTicketsCount}, Scheduled posts: ${s.scheduledPostsCount}

Write a short, punchy brief (max 180 words) with:
1. Health snapshot (2 bullets)
2. Top 3 concrete actions for today.`
    return { text: await askAI(prompt, { task: 'business' }) }
  }
  if (kind === 'copy') {
    const channel = str(payload.channel, 40) || 'facebook'
    const topic = str(payload.topic, 300)
    const tone = str(payload.tone, 40) || 'friendly and persuasive'
    if (!topic) throw httpError(400, 'Enter a product or topic')
    const prompt = `Write a ready-to-post ${channel} marketing ${str(payload.kind, 40) || 'post'} for "${b.config.name}" (currency: ${sym}).
Topic/Product: ${topic}
Tone: ${tone}
Keep it natural, scannable, with a clear call to action and 4-6 relevant hashtags. Output only the post copy.`
    return { text: await askAI(prompt, { task: 'business' }) }
  }
  if (kind === 'reply') {
    const subject = str(payload.subject, 180)
    const context = str(payload.context, 1500)
    const channel = str(payload.channel, 40) || 'facebook'
    const prompt = `Draft a polite, concise customer support reply from "${b.config.name}" on ${channel}.
Subject: ${subject}
Customer message / history:
${context}
Output only the reply text, ready to send.`
    return { text: await askAI(prompt, { task: 'business' }) }
  }
  throw httpError(400, 'Unknown AI action')
}
