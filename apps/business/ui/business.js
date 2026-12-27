import { icon } from '../../shell/ui/icons.js'
import { $, esc, safeHref, api, fmt, run, modal, closeLayer, confirmBox, empty } from '../../shell/ui/core.js'
import { pages, on, top, state, renderSide } from '../../shell/ui/shared.js'
import { setNavBadge } from '../../shell/ui/navbadge.js'
import { ordersBadge } from '../../shell/shared/badges.js'
import { createCanvas } from '../../shell/ui/canvas.js'
import { B, CH_COLORS, chIcon, money, chOptions, datalist } from './biz-shared.js'
import { renderBusinessSettings } from './biz-channels.js'
import { renderSales, renderInvoices, renderProducts, renderCustomers, renderPurchases, openSaleModal } from './biz-commerce.js'
import { renderMarketing, renderSupport } from './biz-growth.js'
import { renderDashboard, renderKpisPanel, renderChannelPanel } from './biz-panels.js'
import { renderAiChatPanel, primeBizAiChat } from './biz-aichat.js'
import { dockWinBtns, ensurePopupHandles, resetPopup, setPopup, snapWindow, hasFloatingWindows, focusWindowByKey, closeFloatingWindow } from '../../shell/ui/dockwin.js'

const LAYOUT_KEY = 'hub.biz.layout.v1'
const COLLAPSE_KEY = 'hub.biz.collapsed.v1'
const NODE_W = 194
const GROUP_W = 176
const CARD_H = 104
const CARD_GAP = 18

const QUICK_TABS = [
  ['center', 'gauge', 'Dashboard'],
  ['m:products', 'box', 'Products'],
  ['m:sales', 'cart', 'Sales'],
  ['m:purchases', 'truck', 'Purchases'],
  ['m:customers', 'users', 'Customers'],
  ['m:invoices', 'receipt', 'Invoices'],
  ['m:marketing', 'megaphone', 'Marketing'],
  ['m:support', 'headphones', 'Support'],
  ['m:aichat', 'sparkles', 'AION'],
  ['m:settings', 'settings', 'Settings']
]

const GROUPS = [
  { id: 'g:channels', name: 'Channels', sub: 'Sales & social platforms', icon: 'globe', color: 'var(--series-3)' },
  { id: 'g:commerce', name: 'Commerce', sub: 'Orders, catalog & billing', icon: 'cart', color: 'var(--accent)' },
  { id: 'g:growth', name: 'Growth & Ops', sub: 'Marketing, support & AI', icon: 'megaphone', color: 'var(--series-2)' },
  { id: 'g:finance', name: 'Finance & KPIs', sub: 'Purchases, suppliers & goals', icon: 'coins', color: 'var(--good)' }
]

const MODULES = [
  { id: 'm:sales', group: 'g:commerce', tab: 'sales', name: 'Sales & POS', icon: 'cart', color: '#2fb36b', searchable: true },
  { id: 'm:products', group: 'g:commerce', tab: 'products', name: 'Products', icon: 'box', color: '#3b82f6', searchable: true },
  { id: 'm:customers', group: 'g:commerce', tab: 'customers', name: 'Customers', icon: 'users', color: '#8b5cf6', searchable: true },
  { id: 'm:invoices', group: 'g:commerce', tab: 'invoices', name: 'Invoices', icon: 'receipt', color: '#f59e0b', searchable: true },
  { id: 'm:marketing', group: 'g:growth', tab: 'marketing', name: 'Marketing', icon: 'megaphone', color: '#ec4899', searchable: true },
  { id: 'm:support', group: 'g:growth', tab: 'support', name: 'Support', icon: 'headphones', color: '#ef4444', searchable: true },
  { id: 'm:aichat', group: 'g:growth', tab: 'aichat', name: 'AION', icon: 'sparkles', color: '#a855f7', searchable: false },
  { id: 'm:settings', group: 'g:growth', tab: 'settings', name: 'Settings & AI', icon: 'settings', color: '#64748b', searchable: false },
  { id: 'm:purchases', group: 'g:finance', tab: 'purchases', name: 'Purchases', icon: 'truck', color: '#f97316', searchable: true },
  { id: 'm:kpis', group: 'g:finance', tab: 'kpis', name: 'KPIs & Targets', icon: 'target', color: '#06b6d4', searchable: false }
]

let mainRef = null
let canvas = null
let savedView = null
let positions = {}
let collapsed = new Set()
let selectedNode = null
let panelFull = false
let canvasQuery = ''

const readJson = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key) || '')
  } catch {
    return fallback
  }
}
const writeLayout = () => {
  try {
    localStorage.setItem(LAYOUT_KEY, JSON.stringify(positions))
  } catch {}
}
const writeCollapsed = () => {
  try {
    localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...collapsed]))
  } catch {}
}

function allLeaves() {
  const chNodes = (B.data?.channels || []).map(c => ({
    id: `ch:${c.id}`,
    group: 'g:channels',
    kind: 'channel',
    channel: c,
    name: c.name
  }))
  const modNodes = MODULES.map(m => ({ ...m, kind: 'module' }))
  return [...chNodes, ...modNodes]
}

function groupChildren(gid) {
  return allLeaves().filter(n => n.group === gid)
}

function visibleLeaves() {
  return allLeaves().filter(n => !collapsed.has(n.group))
}

function posOf(id) {
  return id === 'center' ? { x: 0, y: 0 } : positions[id]
}

function sizeOf(id) {
  const el = $(`#biznodes [data-node="${CSS.escape(id)}"]`)
  const isGroup = id.startsWith('g:')
  return { w: el?.offsetWidth || (isGroup ? GROUP_W : NODE_W), h: el?.offsetHeight || (isGroup ? 66 : CARD_H) }
}

function centerBox() {
  const c = $('#biznodes .cnode')
  return { x: 0, y: 0, w: c?.offsetWidth || 244, h: c?.offsetHeight || 150 }
}

function nearestFree(x, y, size, others) {
  const free = (px, py) => others.every(o => Math.abs(px - o.x) >= (size.w + o.w) / 2 + CARD_GAP || Math.abs(py - o.y) >= (size.h + o.h) / 2 + CARD_GAP)
  if (free(x, y)) return { x: Math.round(x), y: Math.round(y) }
  for (let r = 20; r < 3200; r += 20) {
    for (let a = 0; a < 360; a += 12) {
      const px = x + r * Math.cos((a * Math.PI) / 180)
      const py = y + r * Math.sin((a * Math.PI) / 180)
      if (free(px, py)) return { x: Math.round(px), y: Math.round(py) }
    }
  }
  return { x: Math.round(x), y: Math.round(y) }
}

function idealSpots() {
  const leaves = allLeaves()
  const weights = GROUPS.map(g => ({ g, kids: leaves.filter(n => n.group === g.id) }))
  const total = weights.reduce((a, w) => a + w.kids.length + 1.2, 0) || 1
  const outer = Math.max(480, (leaves.length * 220) / (2 * Math.PI))
  const inner = Math.max(255, outer * 0.48)
  const at = (a, r) => ({ x: Math.cos(a) * r, y: Math.sin(a) * r * 0.8 })
  const spots = {}
  let cursor = -Math.PI * 0.36
  for (const { g, kids } of weights) {
    const span = ((kids.length + 1.2) / total) * Math.PI * 2
    const mid = cursor + span / 2
    spots[g.id] = at(mid, inner)
    kids.forEach((n, i) => {
      spots[n.id] = at(cursor + ((i + 1) / (kids.length + 1)) * span, outer)
    })
    cursor += span
  }
  return spots
}

function layout() {
  if (!B.data) return false
  const spots = idealSpots()
  const placed = [centerBox()]
  let changed = false
  const put = (id, target) => {
    const size = sizeOf(id)
    const spot = nearestFree(target.x, target.y, size, placed)
    if (spot.x !== positions[id]?.x || spot.y !== positions[id]?.y) changed = true
    positions[id] = spot
    placed.push({ ...spot, ...size })
  }
  const ids = [...GROUPS.map(g => g.id), ...allLeaves().map(n => n.id)]
  for (const id of ids.filter(k => positions[k])) put(id, positions[id])
  for (const id of ids.filter(k => !positions[k])) put(id, spots[id] || { x: 0, y: 0 })
  if (changed) writeLayout()
  return changed
}

function settle(id) {
  const ids = [...GROUPS.map(g => g.id), ...visibleLeaves().map(n => n.id)].filter(k => k !== id)
  const others = [centerBox(), ...ids.map(k => ({ ...positions[k], ...sizeOf(k) }))]
  positions[id] = nearestFree(positions[id].x, positions[id].y, sizeOf(id), others)
}

function bbox() {
  const pts = [{ x: 0, y: 0 }, ...GROUPS.map(g => positions[g.id]), ...visibleLeaves().map(n => positions[n.id])].filter(Boolean)
  const xs = pts.map(p => p.x)
  const ys = pts.map(p => p.y)
  return {
    x: Math.min(...xs) - NODE_W / 2 - 30,
    y: Math.min(...ys) - 70,
    w: Math.max(...xs) - Math.min(...xs) + NODE_W + 60,
    h: Math.max(...ys) - Math.min(...ys) + 160
  }
}

function matchesSearch(id, text) {
  if (!canvasQuery) return true
  return text.toLowerCase().includes(canvasQuery)
}

function centerHtml() {
  const d = B.data
  const s = d.summary
  const cfg = d.config
  const activeProds = d.products.filter(p => p.active !== false)
  const stockHealth = activeProds.length ? Math.max(0, 1 - s.lowStockCount / activeProds.length) : 1
  const connCount = d.channels.filter(c => c.integration?.status === 'connected').length
  const meter = (label, v, title, invertRisk = false) => {
    const pct = Math.round(Math.max(0, Math.min(1, v)) * 100)
    const risk = invertRisk ? 1 - v : v
    const col = risk > 0.75 ? 'var(--bad)' : risk > 0.45 ? 'var(--warn)' : 'var(--good)'
    return `<div class="cm" title="${esc(title)}"><span>${label}</span><div class="cmbar"><div style="width:${pct}%;background:${col}"></div></div></div>`
  }
  const sel = selectedNode === 'center'
  return `<div class="node cnode biz-cnode ${sel ? 'on' : ''}" data-node="center" data-draggable="false" data-x="0" data-y="0" style="left:0;top:0">
    <div class="row" style="gap:10px">
      <div class="laptop">${icon('store')}</div>
      <div class="col" style="flex:1;min-width:0">
        <b class="ellipsis">${esc(cfg.name || 'My Business')}</b>
        <span class="small muted ellipsis">${esc(cfg.tagline || `${B.days === 'all' ? 'All time' : `Last ${B.days}d`} · ${cfg.currency || 'BDT'}`)}</span>
      </div>
    </div>
    <div class="cms">
      ${meter('Margin', Math.max(0, s.margin), `Net margin ${Math.round(s.margin * 100)}%`, true)}
      ${meter('Fulfill', s.fulfillmentRate, `Fulfillment ${Math.round(s.fulfillmentRate * 100)}%`, true)}
      ${meter('Repeat', s.repeatRate, `Repeat buyers ${Math.round(s.repeatRate * 100)}%`, true)}
      ${meter('Stock', stockHealth, `${s.lowStockCount} low stock items`, true)}
    </div>
    <div class="chips" style="justify-content:center">
      <span class="chip ok" title="Revenue">${icon('coins')}${money(s.revenue, true)}</span>
      <span class="chip ${s.netProfit >= 0 ? 'ok' : 'bad'}" title="Net Profit">${icon('dollar')}${money(s.netProfit, true)}</span>
      <span class="chip" title="Orders">${icon('cart')}${s.orders}</span>
      <span class="chip ${connCount ? 'on' : ''}" title="Connected channels">${icon('plug')}${connCount}/${d.channels.length}</span>
    </div>
  </div>`
}

function groupHtml(g) {
  const pos = positions[g.id]
  if (!pos) return ''
  const open = !collapsed.has(g.id)
  const kids = groupChildren(g.id)
  const s = B.data.summary
  let live = false
  let badge = ''
  if (g.id === 'g:channels') {
    const conn = B.data.channels.filter(c => c.integration?.status === 'connected').length
    live = conn > 0
    badge = conn ? `<span class="chip ok"><span class="live-dot"></span>${conn} live</span>` : `<span class="chip">${kids.length}</span>`
  } else if (g.id === 'g:commerce') {
    live = s.orders > 0
    badge = s.pendingShipCount ? `<span class="chip on">${s.pendingShipCount} to ship</span>` : `<span class="chip">${s.orders} orders</span>`
  } else if (g.id === 'g:growth') {
    live = s.openTicketsCount > 0 || s.scheduledPostsCount > 0
    badge = s.openTicketsCount ? `<span class="chip bad">${s.openTicketsCount} open</span>` : `<span class="chip">${s.scheduledPostsCount} posts</span>`
  } else if (g.id === 'g:finance') {
    live = B.data.kpis.length > 0
    badge = `<span class="chip">${B.data.kpis.length} KPIs</span>`
  }
  const match = matchesSearch(g.id, `${g.name} ${g.sub} ${kids.map(k => k.name).join(' ')}`)
  return `<div class="node gnode ${open ? 'open' : ''} ${live ? 'running' : ''} ${match ? '' : 'dim'}" data-node="${esc(g.id)}" data-x="${pos.x}" data-y="${pos.y}" style="left:${pos.x}px;top:${pos.y}px;width:${GROUP_W}px">
    <div class="row" style="gap:7px">
      <div class="gicon" style="color:${g.color};background:color-mix(in srgb, ${g.color} 15%, transparent)">${icon(g.icon)}</div>
      <div class="col" style="flex:1;min-width:0">
        <b class="ellipsis">${esc(g.name)}</b>
        <span class="small muted ellipsis">${esc(g.sub)}</span>
      </div>
      <span class="gchev">${icon('right')}</span>
    </div>
    <div class="nmeta">
      <span class="chip">${icon('layers')}${kids.length}</span>
      ${badge}
    </div>
  </div>`
}

function channelNodeHtml(leaf) {
  const c = leaf.channel
  const pos = positions[leaf.id]
  if (!pos) return ''
  const col = CH_COLORS[c.id] || '#6b7280'
  const st = B.data.summary.byChannel.find(x => x.id === c.id) || { revenue: 0, orders: 0 }
  const cStatus = c.integration?.status || 'not_connected'
  const isConn = cStatus === 'connected'
  const isCfg = cStatus === 'configured'
  const followers = Number(c.followers || 0)
  const sel = selectedNode === leaf.id
  const match = matchesSearch(leaf.id, `${c.name} ${c.id} ${c.handle || ''} ${c.url || ''} channel`)
  const sub = isConn ? '<span style="color:var(--good)">Connected</span>'
    : isCfg ? '<span style="color:var(--warn)">Configured</span>'
      : esc(c.handle || 'Not connected')

  return `<div class="node pnode biz-node ${sel ? 'on' : ''} ${isConn ? 'running' : ''} ${match ? '' : 'dim'}" data-node="${esc(leaf.id)}" data-x="${pos.x}" data-y="${pos.y}" style="left:${pos.x}px;top:${pos.y}px;width:${NODE_W}px;--nc:${col}">
    <div class="row" style="gap:7px">
      <div class="tbadge" style="--c:${col}">${chIcon(c.id)}</div>
      <div class="col" style="flex:1;min-width:0">
        <b class="ellipsis">${esc(c.name)}</b>
        <span class="small muted ellipsis">${sub}</span>
      </div>
    </div>
    <div class="nmeta">
      ${isConn ? '<span class="chip ok"><span class="live-dot"></span>Live</span>' : ''}
      <span class="chip" title="Revenue">${money(st.revenue, true)}</span>
      <span class="chip" title="Orders">${st.orders} ord</span>
      ${followers ? `<span class="chip" title="Audience">${fmt(followers)}</span>` : ''}
    </div>
    <div class="nactions">
      ${isConn
        ? `<button class="btn sm" data-act="bizChSync" data-id="${esc(c.id)}" title="Sync ${esc(c.name)}">${icon('refresh')}<span>Sync</span></button>`
        : `<button class="btn sm" data-act="bizChGuide" data-id="${esc(c.id)}" title="Connect ${esc(c.name)}">${icon('plug')}<span>${isCfg ? 'Manage' : 'Connect'}</span></button>`}
      <button class="btn sm icon" data-act="bizChQuickSale" data-ch="${esc(c.id)}" title="New order on ${esc(c.name)}">${icon('cart')}</button>
      <button class="btn sm icon" data-act="bizChFilter" data-ch="${esc(c.id)}" data-to="sales" title="Channel sales">${icon('list')}</button>
      ${c.id === 'facebook' ? `<button class="btn sm icon" data-act="bizOpenFbLive" title="Facebook Live Feed">${icon('megaphone')}</button>` : ''}
    </div>
  </div>`
}

function moduleNodeHtml(m) {
  const pos = positions[m.id]
  if (!pos) return ''
  const d = B.data
  const s = d.summary
  const sel = selectedNode === m.id
  let sub = ''
  let chips = ''
  let actions = ''
  let alertClass = ''
  let live = false
  let searchBlob = `${m.name} ${m.tab}`

  if (m.id === 'm:sales') {
    sub = `${s.orders} orders · AOV ${money(s.aov, true)}`
    chips = `<span class="chip ok">${money(s.revenue, true)}</span>${s.pendingShipCount ? `<span class="chip on">${s.pendingShipCount} ship</span>` : ''}`
    actions = `<button class="btn sm primary" data-act="bizQuickSale">${icon('plus')}<span>Order</span></button><button class="btn sm" data-act="bizGoPos" title="Local Shop POS">${icon('store')}<span>POS</span></button>`
    live = s.orders > 0
    searchBlob += ' pos orders revenue checkout'
  } else if (m.id === 'm:products') {
    const active = d.products.filter(p => p.active !== false).length
    sub = `${active} active · ${d.products.length} total`
    chips = `<span class="chip">${icon('box')}${d.products.length}</span>${s.lowStockCount ? `<span class="chip bad">${s.lowStockCount} low</span>` : '<span class="chip ok">Stock OK</span>'}`
    actions = `<button class="btn sm" data-act="bizProdEdit">${icon('plus')}<span>Product</span></button><button class="btn sm icon" data-act="bizNodeOpen" data-id="m:products" title="Inventory">${icon('list')}</button>`
    alertClass = s.lowStockCount ? 'biz-alert' : ''
    searchBlob += ' inventory stock sku catalog ' + d.products.slice(0, 12).map(p => p.name).join(' ')
  } else if (m.id === 'm:customers') {
    sub = `Repeat ${Math.round(s.repeatRate * 100)}%`
    chips = `<span class="chip">${icon('users')}${d.customers.length}</span>${s.customerDue > 0 ? `<span class="chip on">Due ${money(s.customerDue, true)}</span>` : ''}`
    actions = `<button class="btn sm" data-act="bizCustEdit">${icon('plus')}<span>Customer</span></button><button class="btn sm icon" data-act="bizNodeOpen" data-id="m:customers" title="CRM">${icon('list')}</button>`
    searchBlob += ' crm buyers contacts due ' + d.customers.slice(0, 12).map(c => c.name).join(' ')
  } else if (m.id === 'm:invoices') {
    sub = s.unpaidInvoices ? `${s.unpaidInvoices} unpaid · ${money(s.unpaidTotal, true)}` : 'All invoices settled'
    chips = `<span class="chip">${icon('receipt')}${d.invoices.length}</span>${s.unpaidInvoices ? `<span class="chip on">${s.unpaidInvoices} due</span>` : '<span class="chip ok">Paid</span>'}`
    actions = `<button class="btn sm" data-act="bizInvEdit">${icon('plus')}<span>Invoice</span></button><button class="btn sm icon" data-act="bizNodeOpen" data-id="m:invoices" title="Invoices">${icon('printer')}</button>`
    searchBlob += ' billing pdf print unpaid'
  } else if (m.id === 'm:purchases') {
    sub = `${d.suppliers.length} suppliers`
    chips = `<span class="chip">${money(s.opExpenses, true)}</span>${s.supplierDue > 0 ? `<span class="chip on">Pay ${money(s.supplierDue, true)}</span>` : ''}`
    actions = `<button class="btn sm" data-act="bizPurEdit">${icon('plus')}<span>Expense</span></button><button class="btn sm icon" data-act="bizSupEdit" title="Add Supplier">${icon('users')}</button>`
    searchBlob += ' expenses restock suppliers payables'
  } else if (m.id === 'm:kpis') {
    sub = `ROAS ${s.roas.toFixed(2)}x · Margin ${Math.round(s.margin * 100)}%`
    chips = `<span class="chip">${icon('target')}${d.kpis.length} goals</span><span class="chip ${s.netProfit >= 0 ? 'ok' : 'bad'}">${money(s.netProfit, true)}</span>`
    actions = `<button class="btn sm" data-act="bizKpiEdit">${icon('plus')}<span>KPI</span></button><button class="btn sm icon" data-act="bizAiChat" data-mode="brief" title="AION">${icon('sparkles')}</button>`
    live = d.kpis.length > 0
    searchBlob += ' targets goals profit margin roas ai chat'
  } else if (m.id === 'm:marketing') {
    sub = `${d.marketing.campaigns.length} campaigns · Ads ${money(s.adSpend, true)}`
    chips = `<span class="chip">${d.marketing.posts.length} posts</span>${s.scheduledPostsCount ? `<span class="chip on">${s.scheduledPostsCount} sched</span>` : ''}`
    actions = `<button class="btn sm" data-act="bizMultiPost">${icon('send')}<span>Publish</span></button><button class="btn sm icon" data-act="bizAiCopy" title="AI Copywriter">${icon('sparkles')}</button><button class="btn sm icon" data-act="bizOpenFbLive" title="Facebook Live">${icon('facebook')}</button>`
    live = s.scheduledPostsCount > 0
    searchBlob += ' social posts campaigns ads copywriter facebook'
  } else if (m.id === 'm:support') {
    sub = `${d.support.templates.length} quick replies`
    chips = s.openTicketsCount
      ? `<span class="chip bad">${s.openTicketsCount} open</span>`
      : '<span class="chip ok">Inbox zero</span>'
    actions = `<button class="btn sm" data-act="bizTicketNew">${icon('plus')}<span>Ticket</span></button><button class="btn sm icon" data-act="bizOpenFbInbox" title="Facebook Inbox">${icon('facebook')}</button>`
    alertClass = s.openTicketsCount ? 'thinking biz-alert' : ''
    searchBlob += ' tickets inbox helpdesk replies messages'
  } else if (m.id === 'm:aichat') {
    const tCount = B.chat?.threads?.length || 0
    sub = tCount ? `${tCount} chat${tCount > 1 ? 's' : ''} · Setup & research` : 'Setup, keywords & competitors'
    chips = `<span class="chip">${icon('search')}Keywords</span><span class="chip">${icon('target')}Rivals</span>`
    actions = `<button class="btn sm primary" data-act="bizAiChat">${icon('sparkles')}<span>Open Chat</span></button><button class="btn sm icon" data-act="bizAiChat" data-mode="setup" title="Interactive Setup">${icon('wrench')}</button>`
    live = true
    searchBlob += ' ai chat advisor setup keywords seo competitors scope growth memory brief'
  } else if (m.id === 'm:settings') {
    const conn = d.channels.filter(c => c.integration?.status === 'connected').length
    sub = `${conn}/${d.channels.length} APIs · ${d.config.currency || 'BDT'}`
    chips = `<span class="chip">${icon('plug')}${d.channels.length} ch</span><span class="chip">${icon('sparkles')}AI</span>`
    actions = `<button class="btn sm" data-act="bizNodeOpen" data-id="m:settings">${icon('settings')}<span>Configure</span></button>`
    searchBlob += ' config backup csv ai agent channels'
  }

  const match = matchesSearch(m.id, searchBlob)
  return `<div class="node pnode biz-node ${sel ? 'on' : ''} ${live ? 'running' : ''} ${alertClass} ${match ? '' : 'dim'}" data-node="${esc(m.id)}" data-x="${pos.x}" data-y="${pos.y}" style="left:${pos.x}px;top:${pos.y}px;width:${NODE_W}px;--nc:${m.color}">
    <div class="row" style="gap:7px">
      <div class="tbadge" style="--c:${m.color}">${icon(m.icon)}</div>
      <div class="col" style="flex:1;min-width:0">
        <b class="ellipsis">${esc(m.name)}</b>
        <span class="small muted ellipsis">${esc(sub)}</span>
      </div>
    </div>
    <div class="nmeta">${chips}</div>
    <div class="nactions">${actions}</div>
  </div>`
}

function edgePath(ax, ay, bx, by) {
  const mx = (ax + bx) / 2
  const my = (ay + by) / 2
  return `M${ax},${ay} Q${mx + (ay - by) * 0.11},${my + (bx - ax) * 0.11} ${bx},${by}`
}

function alertSatellites() {
  if (!B.data) return []
  const s = B.data.summary
  const out = []
  const openTasks = B.data.tasks.filter(t => !t.done).length
  if (openTasks > 0) out.push({ parent: 'center', id: 'sat:tasks', label: `${openTasks} ops tasks`, status: 'queued', icon: 'checkbox' })
  if (!collapsed.has('g:commerce') && s.pendingShipCount > 0) out.push({ parent: 'm:sales', id: 'sat:ship', label: `${s.pendingShipCount} to ship`, status: 'queued', icon: 'cart' })
  if (!collapsed.has('g:commerce') && s.lowStockCount > 0) out.push({ parent: 'm:products', id: 'sat:stock', label: `${s.lowStockCount} low stock`, status: 'failed', icon: 'alert' })
  if (!collapsed.has('g:commerce') && s.unpaidInvoices > 0) out.push({ parent: 'm:invoices', id: 'sat:unpaid', label: `${s.unpaidInvoices} unpaid`, status: 'queued', icon: 'receipt' })
  if (!collapsed.has('g:growth') && s.openTicketsCount > 0) out.push({ parent: 'm:support', id: 'sat:tickets', label: `${s.openTicketsCount} open tickets`, status: 'failed', icon: 'headphones' })
  if (!collapsed.has('g:growth') && s.scheduledPostsCount > 0) out.push({ parent: 'm:marketing', id: 'sat:posts', label: `${s.scheduledPostsCount} scheduled`, status: 'running', icon: 'megaphone' })
  return out
}

function renderLinks() {
  if (!B.data || !$('#bizedges')) return
  let edges = ''
  let sats = ''
  const shown = visibleLeaves()
  for (const g of GROUPS) {
    const to = posOf(g.id)
    if (!to) continue
    const live = g.id === 'g:channels' && B.data.channels.some(c => c.integration?.status === 'connected')
    edges += `<path class="edge ${live ? 'live' : ''}" d="${edgePath(0, 0, to.x, to.y)}"/>`
  }
  for (const leaf of shown) {
    const from = posOf(leaf.group)
    const to = posOf(leaf.id)
    if (!from || !to) continue
    const live = leaf.kind === 'channel' && leaf.channel.integration?.status === 'connected'
    edges += `<path class="edge child ${live ? 'live' : ''}" d="${edgePath(from.x, from.y, to.x, to.y)}"/>`
  }
  for (const sat of alertSatellites()) {
    const p = posOf(sat.parent)
    if (!p) continue
    const size = sat.parent === 'center' ? centerBox() : sizeOf(sat.parent)
    const side = sat.parent === 'center' ? 'b' : p.x >= 0 ? 'r' : 'l'
    const sx = side === 'r' ? p.x + size.w / 2 + 28 : side === 'l' ? p.x - size.w / 2 - 28 : p.x
    const sy = side === 'b' ? p.y + size.h / 2 + 26 : p.y - 26
    const fx = side === 'r' ? p.x + size.w / 2 : side === 'l' ? p.x - size.w / 2 : p.x
    const fy = side === 'b' ? p.y + size.h / 2 : p.y
    edges += `<path class="edge sat ${sat.status}" d="${edgePath(fx, fy, sx, sy)}"/>`
    sats += `<div class="node snode ${sat.status} side-${side}" data-node="${esc(sat.id)}" data-draggable="false" data-x="${sx}" data-y="${sy}" style="left:${sx}px;top:${sy}px">${icon(sat.icon)}<span>${esc(sat.label)}</span></div>`
  }
  $('#bizedges').innerHTML = edges
  $('#bizsats').innerHTML = sats
}

function renderTicker() {
  const el = $('#bizticker')
  if (!el || !B.data) return
  const s = B.data.summary
  el.innerHTML = `
    <button class="min-chip" data-act="bizNodeOpen" data-id="center" title="Open Dashboard">${icon('coins')}<span class="small"><b>${money(s.revenue, true)}</b> rev</span></button>
    <button class="min-chip ${s.netProfit >= 0 ? '' : 'glow bad'}" data-act="bizNodeOpen" data-id="m:kpis" title="Profit & KPIs">${icon('dollar')}<span class="small"><b>${money(s.netProfit, true)}</b> net</span></button>
    ${s.pendingShipCount ? `<button class="min-chip glow ask" data-act="bizNodeOpen" data-id="m:sales">${icon('cart')}<span class="small"><b>${s.pendingShipCount}</b> to ship</span></button>` : ''}
    ${s.openTicketsCount ? `<button class="min-chip glow bad" data-act="bizNodeOpen" data-id="m:support">${icon('headphones')}<span class="small"><b>${s.openTicketsCount}</b> open</span></button>` : ''}
    <button class="min-chip" data-act="bizAiChat" title="Open AION">${icon('sparkles')}<span class="small">AION</span></button>`
}

function renderCanvas() {
  if (!B.data || !$('#biznodes')) return
  if (canvas?.isDragging()) return renderLinks()
  const shown = visibleLeaves()
  $('#biznodes').innerHTML = centerHtml() +
    GROUPS.map(g => groupHtml(g)).join('') +
    shown.map(n => (n.kind === 'channel' ? channelNodeHtml(n) : moduleNodeHtml(n))).join('')
  renderLinks()
  renderTicker()
}

function nodeMeta(id) {
  const d = B.data
  const s = d?.summary
  if (id === 'center') {
    return {
      title: d?.config?.name || 'Business Hub',
      sub: `${B.days === 'all' ? 'All time' : `Last ${B.days}d`} · ${money(s?.revenue || 0, true)} rev · ${s?.orders || 0} orders`,
      icon: 'store',
      color: 'var(--accent)',
      searchable: false,
      tab: 'dashboard',
      actionHtml: `<button class="btn sm primary" data-act="bizAiChat" title="Open AION">${icon('sparkles')}<span>AION</span></button>`
    }
  }
  if (id.startsWith('ch:')) {
    const cid = id.slice(3)
    const c = d?.channels?.find(x => x.id === cid)
    const cStatus = c?.integration?.status || 'not_connected'
    const isConn = cStatus === 'connected'
    const isCfg = cStatus === 'configured'
    const statusChip = isConn ? '<span class="biz-pill ok">Connected</span>'
      : isCfg ? '<span class="biz-pill warn">Configured</span>'
        : '<span class="biz-pill">Not connected</span>'
    const ext = safeHref(c?.url) ? `<a class="btn sm icon" href="${esc(safeHref(c.url))}" target="_blank" rel="noopener" title="Open ${esc(c.name)}">${icon('external')}</a>` : ''
    const primary = isConn
      ? `<button class="btn sm" data-act="bizChSync" data-id="${esc(cid)}" title="Sync ${esc(c?.name || cid)}">${icon('refresh')}<span>Sync</span></button>`
      : `<button class="btn sm primary" data-act="bizChGuide" data-id="${esc(cid)}" title="Connect ${esc(c?.name || cid)}">${icon('plug')}<span>${isCfg ? 'Manage' : 'Connect'}</span></button>`
    return {
      title: c?.name || cid,
      sub: c?.handle || c?.url || c?.kind || 'Channel',
      badgeHtml: statusChip,
      icon: null,
      customIcon: chIcon(cid),
      color: CH_COLORS[cid] || '#6b7280',
      searchable: false,
      tab: 'channel',
      channelId: cid,
      actionHtml: `${ext}${primary}`
    }
  }
  const m = MODULES.find(x => x.id === id)
  if (m && d && s) {
    const subs = {
      'm:sales': `${s.orders} orders · ${s.pendingShipCount} to ship · ${money(s.revenue, true)}`,
      'm:products': `${d.products.filter(p => p.active !== false).length} active · ${s.lowStockCount} low stock`,
      'm:customers': `${d.customers.length} contacts · ${Math.round(s.repeatRate * 100)}% repeat`,
      'm:invoices': `${d.invoices.length} invoices · ${s.unpaidInvoices ? `${s.unpaidInvoices} unpaid` : 'all settled'}`,
      'm:purchases': `${d.purchases.length} entries · ${d.suppliers.length} suppliers`,
      'm:marketing': `${d.marketing.posts.length} posts · ${d.marketing.campaigns.length} campaigns`,
      'm:support': `${s.openTicketsCount} open · ${d.support.templates.length} quick replies`,
      'm:aichat': 'Interactive setup, keyword research, competitor analysis & growth advisor',
      'm:kpis': `${d.kpis.length} goals · Margin ${Math.round(s.margin * 100)}%`,
      'm:settings': `${d.channels.filter(c => c.integration?.status === 'connected').length}/${d.channels.length} connected · ${d.config.currency || 'BDT'}`
    }
    const actions = {
      'm:sales': `<button class="btn sm primary" data-act="bizSaleEdit">${icon('plus')}<span>Order</span></button>`,
      'm:products': `<button class="btn sm primary" data-act="bizProdEdit">${icon('plus')}<span>Product</span></button>`,
      'm:customers': `<button class="btn sm primary" data-act="bizCustEdit">${icon('plus')}<span>Customer</span></button>`,
      'm:invoices': `<button class="btn sm primary" data-act="bizInvEdit">${icon('plus')}<span>Invoice</span></button>`,
      'm:purchases': `<button class="btn sm primary" data-act="bizPurEdit">${icon('plus')}<span>Expense</span></button>`,
      'm:marketing': `<button class="btn sm primary" data-act="bizMultiPost">${icon('send')}<span>Publish</span></button>`,
      'm:support': `<button class="btn sm primary" data-act="bizTicketNew">${icon('plus')}<span>Ticket</span></button>`,
      'm:kpis': `<button class="btn sm primary" data-act="bizKpiEdit">${icon('plus')}<span>KPI</span></button>`,
      'm:settings': `<button class="btn sm primary" data-act="bizChEdit">${icon('plus')}<span>Channel</span></button>`
    }
    return {
      title: m.name,
      sub: subs[m.id] || 'Focused workspace',
      icon: m.icon,
      color: m.color,
      searchable: m.searchable,
      tab: m.tab,
      actionHtml: actions[m.id] || ''
    }
  }
  return nodeMeta('center')
}

function paintPanelBody() {
  const el = $('#bizview')
  if (!el || !B.data || !selectedNode) return
  const meta = nodeMeta(selectedNode)
  B.tab = meta.tab
  B.panelFull = panelFull
  if (meta.tab === 'dashboard') return renderDashboard(el)
  if (meta.tab === 'kpis') return renderKpisPanel(el)
  if (meta.tab === 'channel') return renderChannelPanel(el, meta.channelId)
  if (meta.tab === 'settings') return renderBusinessSettings(el)
  if (meta.tab === 'sales') return renderSales(el)
  if (meta.tab === 'invoices') return renderInvoices(el)
  if (meta.tab === 'products') return renderProducts(el)
  if (meta.tab === 'customers') return renderCustomers(el)
  if (meta.tab === 'purchases') return renderPurchases(el)
  if (meta.tab === 'marketing') return renderMarketing(el)
  if (meta.tab === 'support') return renderSupport(el)
  if (meta.tab === 'aichat') return renderAiChatPanel(el)
  renderDashboard(el)
}

function renderBizInto(panel, nodeId) {
  const meta = nodeMeta(nodeId)
  panel.hidden = false
  panel.dataset.node = nodeId
  panel.style.setProperty('--dock-c', meta.color)
  panel.innerHTML = `
    <div class="dock-grip"></div>
    <div class="pp-head biz-dock-head">
      <div class="tbadge" style="--c:${meta.color}">${meta.customIcon || icon(meta.icon)}</div>
      <div class="col" style="flex:1;min-width:0">
        <div class="row" style="gap:6px;min-width:0">
          <b class="ellipsis" style="font-size:15px">${esc(meta.title)}</b>
          ${meta.badgeHtml || ''}
        </div>
        <span class="small muted ellipsis">${esc(meta.sub)}</span>
      </div>
      <div class="row" style="gap:6px;flex:none">
        ${meta.actionHtml || ''}
        ${dockWinBtns({ sm: true, closeAct: 'bizPanelClose', closeTitle: 'Close panel' })}
      </div>
    </div>
    ${meta.searchable ? `<div class="biz-panel-search">
      <div class="search" style="width:100%">${icon('search')}<input id="bizpq" placeholder="Filter ${esc(meta.title.toLowerCase())}…" value="${esc(B.q || '')}" autocomplete="off"></div>
    </div>` : ''}
    <div class="pp-body">
      <div id="bizview"></div>
    </div>`
  ensurePopupHandles(panel)

  const paintThis = () => {
    const el = $('#bizview', panel)
    if (!el || !B.data) return
    if (meta.tab === 'dashboard') return renderDashboard(el)
    if (meta.tab === 'kpis') return renderKpisPanel(el)
    if (meta.tab === 'channel') return renderChannelPanel(el, meta.channelId)
    if (meta.tab === 'settings') return renderBusinessSettings(el)
    if (meta.tab === 'sales') return renderSales(el)
    if (meta.tab === 'invoices') return renderInvoices(el)
    if (meta.tab === 'products') return renderProducts(el)
    if (meta.tab === 'customers') return renderCustomers(el)
    if (meta.tab === 'purchases') return renderPurchases(el)
    if (meta.tab === 'marketing') return renderMarketing(el)
    if (meta.tab === 'support') return renderSupport(el)
    if (meta.tab === 'aichat') return renderAiChatPanel(el)
    renderDashboard(el)
  }
  if (meta.searchable) {
    $('#bizpq', panel).addEventListener('input', e => {
      B.q = e.target.value
      paintThis()
    })
  }
  paintThis()
}

function renderSidePanel() {
  const panel = $('#bizpanel')
  const home = $('.biz-canvas')
  if (!panel || !home) return
  if (!selectedNode || !B.data) {
    resetPopup(panel)
    panel.hidden = true
    panel.dataset.node = ''
    panel.classList.remove('full')
    home.classList.remove('with-panel', 'panel-floating')
    B.panelFull = false
    return
  }
  B.panelFull = panelFull
  if (panelFull) resetPopup(panel)
  panel.classList.toggle('full', panelFull)
  home.classList.add('with-panel')
  renderBizInto(panel, selectedNode)
}

function revealNode(id) {
  const leaf = allLeaves().find(n => n.id === id)
  if (leaf && collapsed.has(leaf.group)) {
    collapsed.delete(leaf.group)
    writeCollapsed()
  }
}

function openNodePanel(id, { full, forceDock = false } = {}) {
  if (!B.data) return
  if (!forceDock && focusWindowByKey(`business:${id}`)) {
    selectedNode = id
    revealNode(id)
    renderCanvas()
    return
  }
  const dockedPanel = $('#bizpanel')
  const stage = $('#win-stage')
  const inWinMode = !forceDock && !full && stage && hasFloatingWindows() && (!dockedPanel || dockedPanel.hidden)
  if (inWinMode) {
    selectedNode = id
    revealNode(id)
    renderCanvas()
    const winEl = document.createElement('aside')
    winEl.className = 'ppanel biz-panel'
    stage.append(winEl)
    renderBizInto(winEl, id)
    setPopup(winEl, true)
    return
  }
  if (typeof full === 'boolean') panelFull = full
  if (selectedNode !== id) B.q = ''
  selectedNode = id
  revealNode(id)
  renderCanvas()
  renderSidePanel()
}

addEventListener('dock:redock', e => {
  if (e.detail?.kind !== 'business' || !e.detail.node) return
  if ($('.biz-canvas')) openNodePanel(e.detail.node, { forceDock: true })
  else location.hash = `#/business/${encodeURIComponent(e.detail.node)}`
})

addEventListener('dock:active', e => {
  if (!$('.biz-canvas') || !B.data) return
  if (e.detail?.kind === 'business' && e.detail.node) {
    if (selectedNode !== e.detail.node) {
      selectedNode = e.detail.node
      revealNode(selectedNode)
      renderCanvas()
    }
  } else if ($('#bizpanel')?.hidden && selectedNode) {
    selectedNode = null
    renderCanvas()
  }
})

function closeSidePanel() {
  selectedNode = null
  panelFull = false
  renderSidePanel()
  renderCanvas()
}

function toggleGroup(gid) {
  if (collapsed.has(gid)) collapsed.delete(gid)
  else collapsed.add(gid)
  writeCollapsed()
  renderCanvas()
}

function argToNode(arg) {
  if (!arg) return null
  if (arg === 'dashboard' || arg === 'center') return 'center'
  if (arg === 'channels') return 'm:settings'
  if (arg.startsWith('ch:')) return arg
  const mod = MODULES.find(m => m.tab === arg || m.id === arg)
  if (mod) return mod.id
  if (B.data?.channels?.some(c => c.id === arg)) return `ch:${arg}`
  return null
}

async function loadAndPaint(skipFetch = false) {
  if (!mainRef) return
  if (!skipFetch || !B.data) {
    B.data = await api(`/api/business?days=${encodeURIComponent(B.days)}`)
    setNavBadge('business', ordersBadge({ ship: B.data.summary.pendingShipCount, tickets: B.data.summary.openTicketsCount }))
  }
  layout()
  renderCanvas()
  if (layout()) renderCanvas()
  if (selectedNode) renderSidePanel()
}

B.reload = loadAndPaint

const ctxItem = (ic, label, act, attrs = '', cls = '') => `<button class="ctx-item ${cls}" data-act="${act}" ${attrs}>${icon(ic)}<span>${label}</span></button>`
const CTX_SEP = '<div class="ctx-sep"></div>'

function closeBizMenu() {
  $('#bizctx')?.remove()
}

function openBizMenu(e) {
  closeBizMenu()
  const id = e.target.closest('[data-node]')?.dataset.node
  let html = ''
  if (id?.startsWith('ch:')) {
    const cid = id.slice(3)
    const c = B.data?.channels?.find(x => x.id === cid)
    html = [
      ctxItem('right', 'Inspect channel', 'bizNodeOpen', `data-id="${esc(id)}"`),
      ctxItem('plug', 'Connect / Manage', 'bizChGuide', `data-id="${esc(cid)}"`),
      ctxItem('refresh', 'Sync now', 'bizChSync', `data-id="${esc(cid)}"`),
      CTX_SEP,
      ctxItem('cart', 'New order', 'bizChQuickSale', `data-ch="${esc(cid)}"`),
      ctxItem('list', 'View channel sales', 'bizChFilter', `data-ch="${esc(cid)}" data-to="sales"`),
      c?.id === 'facebook' ? ctxItem('megaphone', 'Facebook Live Feed', 'bizOpenFbLive') : ''
    ].join('')
  } else if (id?.startsWith('m:')) {
    html = [
      ctxItem('right', 'Open in side panel', 'bizNodeOpen', `data-id="${esc(id)}"`),
      ctxItem('expand', 'Open full screen', 'bizNodeFull', `data-id="${esc(id)}"`),
      ctxItem('target', 'Focus node', 'bizFocus', `data-id="${esc(id)}"`)
    ].join('')
  } else if (id?.startsWith('g:')) {
    const open = !collapsed.has(id)
    html = [
      ctxItem(open ? 'shrink' : 'expand', open ? 'Collapse branch' : 'Expand branch', 'bizGroupToggle', `data-id="${esc(id)}"`),
      ctxItem('target', 'Focus branch', 'bizFocus', `data-id="${esc(id)}"`)
    ].join('')
  } else {
    html = [
      ctxItem('gauge', 'Open Dashboard', 'bizNodeOpen', 'data-id="center"'),
      ctxItem('cart', 'New Order', 'bizQuickSale'),
      ctxItem('store', 'Local Shop POS', 'bizGoPos'),
      ctxItem('send', 'Publish to Socials', 'bizMultiPost'),
      ctxItem('truck', 'Log Expense', 'bizPurEdit'),
      ctxItem('sparkles', 'AION', 'bizAiChat'),
      CTX_SEP,
      ctxItem('target', 'Fit to screen', 'bizFit'),
      ctxItem('grid', 'Reset layout', 'bizResetLayout')
    ].join('')
  }
  const m = document.createElement('div')
  m.id = 'bizctx'
  m.className = 'ctx-menu'
  m.innerHTML = html
  document.body.append(m)
  const r = m.getBoundingClientRect()
  m.style.left = `${Math.min(e.clientX, innerWidth - r.width - 6)}px`
  m.style.top = `${Math.min(e.clientY, innerHeight - r.height - 6)}px`
  m.addEventListener('click', () => setTimeout(closeBizMenu))
}

addEventListener('pointerdown', e => !e.target.closest('#bizctx') && closeBizMenu(), true)
addEventListener('blur', closeBizMenu)
addEventListener('wheel', closeBizMenu, { passive: true })

on('bizNodeOpen', el => openNodePanel(el.dataset.id))
on('bizNodeFull', el => {
  openNodePanel(el.dataset.id)
  const win = $(`#win-stage .biz-panel[data-node="${CSS.escape(el.dataset.id)}"]`) || $('#bizpanel')
  if (win && !win.hidden) snapWindow(win, 'max')
})
on('bizPanelClose', el => {
  const floatWin = el?.closest?.('#win-stage .biz-panel.is-popup')
  if (floatWin) return closeFloatingWindow(floatWin)
  closeSidePanel()
})

export function openBizNode(id) {
  openNodePanel(id)
}
on('bizGroupToggle', el => toggleGroup(el.dataset.id))
on('bizFocus', el => {
  const pos = posOf(el.dataset.id)
  if (pos) canvas?.focus(pos.x, pos.y)
})
on('bizZoom', el => canvas?.zoomBy(Number(el.dataset.z)))
on('bizFit', () => B.data && canvas?.fit(bbox()))
on('bizResetLayout', async () => {
  if (!B.data || !await confirmBox('Reset mind map layout', 'Place all business nodes back in their default positions?', 'Reset')) return
  positions = {}
  collapsed = new Set()
  writeCollapsed()
  layout()
  writeLayout()
  renderCanvas()
  canvas?.fit(bbox())
})

on('bizQuickSale', () => openSaleModal(''))
on('bizChQuickSale', el => {
  B.channelFilter = el.dataset.ch || 'all'
  openSaleModal('')
})
on('bizGoPos', () => {
  B.sub.sales = 'pos'
  openNodePanel('m:sales')
})
on('bizPipeGo', el => {
  B.sub.sales = 'orders'
  B.sub.saleSt = el.dataset.st
  openNodePanel('m:sales')
})
on('bizOpenFbLive', () => {
  B.sub.mkt = 'fb'
  openNodePanel('m:marketing')
})
on('bizOpenFbInbox', () => {
  B.sub.sup = 'fbmsg'
  openNodePanel('m:support')
})
on('bizChFilter', el => {
  B.channelFilter = el.dataset.ch
  openNodePanel(`m:${el.dataset.to}`)
})

on('bizKpiBump', async el => {
  const k = B.data.kpis.find(x => x.id === el.dataset.id)
  if (!k) return
  const raw = window.prompt(`Update "${k.name}" current value:`, String(k.current ?? 0))
  if (raw === null || raw.trim() === '' || !Number.isFinite(Number(raw))) return
  await run(api('/api/business/kpis', { method: 'POST', body: { id: k.id, name: k.name, current: Number(raw) } }), 'KPI updated')
  await B.reload()
})
on('bizRange', async el => {
  B.days = el.dataset.r === 'all' ? 'all' : Number(el.dataset.r)
  document.querySelectorAll('#bizrange .chip').forEach(b => b.classList.toggle('on', b.dataset.r === String(B.days)))
  await B.reload()
})
on('bizAiChat', el => {
  const mode = el.dataset.mode || ''
  const prompt = el.dataset.prompt || ''
  const autoSend = el.dataset.send === '1'
  if (mode || prompt) primeBizAiChat({ mode, prompt, autoSend })
  openNodePanel('m:aichat')
})
on('bizTaskToggle', async el => {
  await run(api('/api/business/tasks', { method: 'POST', body: { id: el.dataset.id, done: el.dataset.done !== '1' } }))
  await B.reload()
})
on('bizTaskDel', async el => {
  await run(api(`/api/business/tasks/${el.dataset.id}`, { method: 'DELETE' }))
  await B.reload()
})

on('bizKpiEdit', el => {
  const k = el.dataset.id ? B.data.kpis.find(x => x.id === el.dataset.id) : null
  const m = modal(k ? 'Edit KPI' : 'Add KPI Target', `
    <form class="biz-form" id="bizkpif">
      <div class="biz-field full"><label>KPI Name</label><input name="name" list="dl-kpi-name" value="${esc(k?.name || '')}" required placeholder="e.g. Monthly Revenue / YouTube Subscribers / Daraz Rating">${datalist('dl-kpi-name', ['Monthly Revenue', 'YouTube Subscribers', 'Monthly Views', 'Facebook Reach', 'Instagram Followers', 'Daraz Seller Rating', 'Website Visitors', 'Repeat Customers'])}</div>
      <div class="biz-field"><label>Category</label><input name="category" list="dl-kpi-cat" value="${esc(k?.category || 'Growth')}">${datalist('dl-kpi-cat', ['Sales', 'Growth', 'Marketing', 'Operations', 'Finance'])}</div>
      <div class="biz-field"><label>Channel</label><select name="channel">${chOptions(k?.channel || 'all', true)}</select></div>
      <div class="biz-field"><label>Period</label><select name="period">${['daily', 'weekly', 'monthly'].map(p => `<option value="${p}" ${(k?.period || 'monthly') === p ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Unit (optional)</label><input name="unit" list="dl-kpi-unit" value="${esc(k?.unit || '')}" placeholder="৳ / subs / % / orders">${datalist('dl-kpi-unit', ['৳', '$', 'subs', 'views', '%', 'orders', 'leads', 'visits'])}</div>
      <div class="biz-field"><label>Current Value</label><input name="current" type="number" step="any" value="${k?.current ?? 0}"></div>
      <div class="biz-field"><label>Target Value</label><input name="target" type="number" step="any" value="${k?.target ?? 100}"></div>
      <div class="biz-field full"><label>Notes</label><input name="notes" value="${esc(k?.notes || '')}"></div>
    </form>`, `<button class="btn primary" id="bizkpisave">${icon('save')}Save KPI</button>`)
  $('#bizkpisave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizkpif', m)).entries())
    if (k) body.id = k.id
    await run(api('/api/business/kpis', { method: 'POST', body }), 'KPI saved')
    closeLayer()
    await B.reload()
  }
})

on('bizKpiDel', async el => {
  if (!await confirmBox('Delete KPI?', 'Remove this KPI target?')) return
  await run(api(`/api/business/kpis/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizEnableNow', async () => {
  const saved = await run(api('/api/settings', { method: 'PUT', body: { businessEnabled: true } }), 'Business page enabled').catch(() => null)
  if (!saved) return
  state.businessEnabled = true
  renderSide('business')
  pages.business(mainRef)
})

document.addEventListener('keydown', e => {
  if (!location.hash.startsWith('#/business')) return
  if (e.key === 'Escape') {
    closeBizMenu()
    if (!$('#layer')?.innerHTML && selectedNode) {
      if (panelFull) {
        panelFull = false
        renderSidePanel()
      } else closeSidePanel()
    }
    return
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || $('#layer')?.innerHTML) return
  const k = e.key.toLowerCase()
  if (k === 'n') { e.preventDefault(); openSaleModal('') }
  else if (k === 'p') { e.preventDefault(); B.sub.sales = 'pos'; openNodePanel('m:sales') }
  else if (k >= '1' && k <= '9' && QUICK_TABS[Number(k) - 1]) { openNodePanel(QUICK_TABS[Number(k) - 1][0]) }
})

pages.business = async (main, arg) => {
  mainRef = main
  if (state.businessEnabled === false) {
    main.classList.remove('canvas-page')
    main.innerHTML = top('Business') + `<div class="card" style="max-width:480px;margin:48px auto;text-align:center;padding:28px">
      ${empty('store', 'Business page is turned off in Settings.')}
      <div class="row" style="justify-content:center;gap:8px;margin-top:8px">
        <button class="btn primary" data-act="bizEnableNow">${icon('power')}Enable Business Page</button>
        <a class="btn" href="#/settings/general">${icon('settings')}Open Settings</a>
      </div>
    </div>`
    return
  }

  main.classList.add('canvas-page')
  if ($('#bizvp', main) && B.data) {
    const target = argToNode(arg)
    if (target) openNodePanel(target)
    return
  }

  positions = readJson(LAYOUT_KEY, {})
  collapsed = new Set(readJson(COLLAPSE_KEY, []))
  canvasQuery = ''

  main.innerHTML = `<div class="home biz-canvas">
    <div class="viewport" id="bizvp">
      <div class="world" id="bizworld">
        <svg class="edges" id="bizedges"></svg>
        <div id="bizsats"></div>
        <div id="biznodes"></div>
      </div>
    </div>
    <div class="hud tl">
      <div class="search">${icon('search')}<input id="bizq" placeholder="Find channel, module, product…" autocomplete="off"></div>
      <div class="btngroup biz-range-hud" id="bizrange">
        ${[7, 30, 90, 'all'].map(r => `<button class="btn sm chip ${String(B.days) === String(r) ? 'on' : ''}" data-act="bizRange" data-r="${r}">${r === 'all' ? 'All' : `${r}d`}</button>`).join('')}
      </div>
    </div>
    <div class="hud tr">
      <button class="btn primary" data-act="bizQuickSale" title="New Order (N)">${icon('plus')}<span class="hide-sm">Order</span></button>
      <button class="btn" data-act="bizMultiPost" title="Publish to Socials">${icon('send')}<span class="hide-sm">Post</span></button>
      <div class="btngroup biz-zoom-group">
        <button class="btn icon" data-act="bizZoom" data-z="0.8" title="Zoom out">−</button>
        <button class="btn icon" data-act="bizFit" title="Fit mind map">${icon('target')}</button>
        <button class="btn icon" data-act="bizZoom" data-z="1.25" title="Zoom in">+</button>
      </div>
      <button class="btn icon" data-act="bizResetLayout" title="Reset layout">${icon('grid')}</button>
    </div>
    <div class="canvas-loading" id="bizload"><div class="loader-orbit"><span></span><span></span><span></span>${icon('store')}</div><div class="small muted">Loading business hub</div></div>
    <div class="hud bl min-dock biz-ticker" id="bizticker"></div>
    <aside class="ppanel biz-panel" id="bizpanel" hidden></aside>
  </div>`

  const restore = savedView
  const vp = $('#bizvp')
  canvas = createCanvas(vp, $('#bizworld'), {
    onMove: v => {
      if (vp.clientWidth) savedView = { ...v, x: v.x - vp.clientWidth / 2 }
    },
    onDrag: (id, x, y) => {
      if (!positions[id]) return
      const dx = Math.round(x) - positions[id].x
      const dy = Math.round(y) - positions[id].y
      const moved = id.startsWith('g:') ? [id, ...groupChildren(id).map(n => n.id)] : [id]
      for (const k of moved) {
        if (!positions[k]) continue
        positions[k] = { x: positions[k].x + dx, y: positions[k].y + dy }
        const el = $(`#biznodes [data-node="${CSS.escape(k)}"]`)
        if (!el) continue
        el.style.left = `${positions[k].x}px`
        el.style.top = `${positions[k].y}px`
        el.dataset.x = positions[k].x
        el.dataset.y = positions[k].y
      }
      renderLinks()
    },
    onDragEnd: id => {
      if (positions[id]) settle(id)
      writeLayout()
      renderCanvas()
    },
    onTap: id => {
      if (!id) return
      if (id.startsWith('g:')) return toggleGroup(id)
      if (id === 'sat:tasks') return openNodePanel('center')
      if (id === 'sat:ship') {
        B.sub.sales = 'orders'
        B.sub.saleSt = 'new'
        return openNodePanel('m:sales')
      }
      if (id === 'sat:stock') {
        B.sub.prodLow = true
        return openNodePanel('m:products')
      }
      if (id === 'sat:unpaid') return openNodePanel('m:invoices')
      if (id === 'sat:tickets') return openNodePanel('m:support')
      if (id === 'sat:posts') return openNodePanel('m:marketing')
      openNodePanel(id)
    }
  })

  vp.addEventListener('contextmenu', e => {
    e.preventDefault()
    openBizMenu(e)
  })

  $('#bizq').addEventListener('input', e => {
    canvasQuery = e.target.value.toLowerCase().trim()
    renderCanvas()
  })
  $('#bizq').addEventListener('keydown', e => {
    if (e.key !== 'Enter') return
    const q = e.target.value.toLowerCase().trim()
    if (!q) return
    const match = allLeaves().find(n => n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q))
    if (match) openNodePanel(match.id)
  })

  try {
    await loadAndPaint()
  } catch (e) {
    $('#bizload')?.remove()
    $('#biznodes').innerHTML = empty('alert', e.message)
    return
  }

  const loader = $('#bizload')
  if (loader) {
    loader.classList.add('done')
    setTimeout(() => loader.remove(), 350)
  }

  if (restore) {
    Object.assign(canvas.view, restore, { x: restore.x + vp.clientWidth / 2 })
    canvas.apply()
  } else {
    canvas.fit(bbox())
  }

  const deepNode = argToNode(arg)
  if (deepNode) openNodePanel(deepNode)
}
