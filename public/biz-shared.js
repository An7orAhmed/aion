import { icon } from './icons.js'
import { $, esc, api, fmt, run, modal, closeLayer, toast } from './core.js'

export const B = {
  data: null,
  tab: 'dashboard',
  days: 30,
  q: '',
  channelFilter: 'all',
  panelFull: false,
  sub: {},
  brief: '',
  reload: async () => {}
}

export const CH_COLORS = {
  facebook: '#1877f2',
  daraz: '#f85606',
  instagram: '#e1306c',
  linkedin: '#0a66c2',
  website: '#2fb36b',
  youtube: '#ff0000',
  shop: '#8b5cf6'
}

export const CH_ICONS = {
  facebook: 'ch_facebook',
  daraz: 'ch_daraz',
  instagram: 'ch_instagram',
  linkedin: 'ch_linkedin',
  website: 'globe',
  youtube: 'ch_youtube',
  shop: 'store'
}

export const chIcon = id => icon(CH_ICONS[id] || 'globe')

export const PAY_LABELS = {
  cash: 'Cash',
  bkash: 'bKash',
  nagad: 'Nagad',
  bank: 'Bank',
  card: 'Card',
  cod: 'COD',
  daraz: 'Daraz Payout'
}

export const SALE_STATUSES = ['new', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled', 'returned']
export const INV_STATUSES = ['draft', 'sent', 'paid', 'overdue']

export const todayStr = () => new Date().toLocaleDateString('en-CA')

export function uniqueList(values, defaults = []) {
  const seen = new Set()
  const out = []
  for (const v of [...values, ...defaults]) {
    const s = String(v ?? '').trim()
    if (!s || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase())
    out.push(s)
  }
  return out
}

export function datalist(id, items) {
  return `<datalist id="${esc(id)}">${uniqueList(items).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`
}

export function suggestCustomers() {
  const d = B.data || {}
  return uniqueList([
    ...(d.customers || []).map(c => c.name),
    ...(d.sales || []).map(s => s.customerName)
  ])
}

export function findCustomerByName(name) {
  const q = String(name || '').trim().toLowerCase()
  if (!q) return null
  const d = B.data || {}
  return (d.customers || []).find(c => c.name.toLowerCase() === q) ||
    (d.sales || []).find(s => (s.customerName || '').toLowerCase() === q && s.customerPhone) ||
    null
}

export function suggestCouriers() {
  return uniqueList(
    (B.data?.sales || []).map(s => s.courier),
    ['Steadfast', 'Pathao', 'RedX', 'Daraz Express', 'Sundarban', 'Paperfly', 'Self Pickup']
  )
}

export function suggestProdCategories() {
  return uniqueList(
    (B.data?.products || []).map(p => p.category),
    ['General', 'Electronics', 'Accessories', 'Apparel', 'Home & Living', 'Beauty', 'Digital']
  )
}

export function suggestUnits() {
  return uniqueList(
    (B.data?.products || []).map(p => p.unit),
    ['pcs', 'box', 'pack', 'set', 'pair', 'kg', 'unit']
  )
}

export function suggestSuppliers() {
  return uniqueList([
    ...(B.data?.suppliers || []).map(s => s.name),
    ...(B.data?.purchases || []).map(p => p.supplierName)
  ])
}

export function suggestExpenseCategories() {
  return uniqueList(
    (B.data?.purchases || []).map(p => p.category),
    ['Inventory', 'Rent', 'Packaging', 'Shipping', 'Ads & Marketing', 'Utilities', 'Internet', 'Tools & Software', 'Operations']
  )
}

export function suggestTags() {
  return uniqueList(
    (B.data?.customers || []).flatMap(c => c.tags || []),
    ['VIP', 'Repeat', 'Wholesale', 'B2B', 'Regular']
  )
}

export function money(n, compact = false) {
  const sym = B.data?.config?.symbol || '৳'
  const v = Number(n) || 0
  if (compact && Math.abs(v) >= 10000) return `${sym}${fmt(v)}`
  return `${sym}${Math.round(v).toLocaleString()}`
}

export function chObj(id) {
  return B.data?.channels?.find(c => c.id === id) || { id, name: id || 'Direct' }
}

export function chBadge(id) {
  const c = chObj(id)
  const col = CH_COLORS[c.id] || '#6b7280'
  return `<span class="biz-pill"><i style="width:8px;height:8px;border-radius:50%;background:${col};display:inline-block"></i>${esc(c.name)}</span>`
}

export function chOptions(selected = '', includeAll = false) {
  const list = B.data?.channels || []
  return (includeAll ? `<option value="all" ${selected === 'all' ? 'selected' : ''}>All channels</option>` : '') +
    list.map(c => `<option value="${esc(c.id)}" ${c.id === selected ? 'selected' : ''}>${esc(c.name)}</option>`).join('')
}

export function statusPill(st) {
  const cls = {
    delivered: 'ok', paid: 'ok', received: 'ok', published: 'ok', active: 'ok', resolved: 'ok',
    new: 'info', confirmed: 'info', packed: 'info', shipped: 'info', sent: 'info', scheduled: 'info', ordered: 'info', planned: 'info',
    partial: 'warn', waiting: 'warn', draft: 'warn', paused: 'warn', medium: 'warn', idea: 'warn',
    cancelled: 'bad', returned: 'bad', overdue: 'bad', unpaid: 'bad', open: 'bad', high: 'bad'
  }[st] || ''
  return `<span class="biz-pill ${cls}">${esc(st)}</span>`
}

export function downloadCsv(kind) {
  const a = document.createElement('a')
  a.href = `/api/business/export?kind=${encodeURIComponent(kind)}`
  a.download = `business-${kind}-${todayStr()}.csv`
  a.click()
}

export function openSettingsModal() {
  const cfg = B.data.config
  const m = modal('Business Settings', `
    <form class="biz-form" id="bizcfg">
      <div class="biz-field"><label>Business Name</label><input name="name" value="${esc(cfg.name)}" required></div>
      <div class="biz-field"><label>Tagline</label><input name="tagline" value="${esc(cfg.tagline)}"></div>
      <div class="biz-field"><label>Phone</label><input name="phone" value="${esc(cfg.phone)}"></div>
      <div class="biz-field"><label>Email</label><input name="email" value="${esc(cfg.email)}"></div>
      <div class="biz-field full"><label>Address (shown on invoices)</label><input name="address" value="${esc(cfg.address)}"></div>
      <div class="biz-field"><label>Website</label><input name="website" value="${esc(cfg.website)}"></div>
      <div class="biz-field"><label>Default Tax %</label><input name="taxRate" type="number" step="0.1" min="0" max="100" value="${cfg.taxRate}"></div>
      <div class="biz-field"><label>Currency Code</label><input name="currency" value="${esc(cfg.currency)}" placeholder="BDT / USD"></div>
      <div class="biz-field"><label>Currency Symbol</label><input name="symbol" value="${esc(cfg.symbol)}" placeholder="৳ / $"></div>
      <div class="biz-field"><label>Invoice Prefix</label><input name="invoicePrefix" value="${esc(cfg.invoicePrefix)}"></div>
      <div class="biz-field"><label>Next Invoice #</label><input name="nextInvoice" type="number" min="1" value="${cfg.nextInvoice}"></div>
    </form>
    <div class="row" style="margin-top:14px;padding-top:12px;border-top:1px solid var(--line);gap:8px;flex-wrap:wrap">
      <button type="button" class="btn sm" id="bizbkdl">${icon('download')}Export JSON Backup</button>
      <label class="btn sm" style="cursor:pointer">${icon('upload')}Restore Backup<input type="file" id="bizbkup" accept=".json,application/json" style="display:none"></label>
    </div>`, `<button class="btn primary" id="bizcfgsave">${icon('save')}Save</button>`)

  $('#bizbkdl', m).onclick = async () => {
    const data = await run(api('/api/business/backup'))
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `business-backup-${todayStr()}.json`
    a.click()
    URL.revokeObjectURL(url)
    toast('Backup exported')
  }
  $('#bizbkup', m).onchange = async e => {
    const f = e.target.files?.[0]
    if (!f) return
    try {
      const json = JSON.parse(await f.text())
      await run(api('/api/business/backup', { method: 'POST', body: json }), 'Backup restored')
      closeLayer()
      await B.reload()
    } catch (err) {
      toast(err.message || 'Invalid backup JSON', 'bad')
    }
  }
  $('#bizcfgsave', m).onclick = async () => {
    const fd = new FormData($('#bizcfg', m))
    await run(api('/api/business/config', { method: 'PUT', body: Object.fromEntries(fd.entries()) }), 'Settings saved')
    closeLayer()
    await B.reload()
  }
}
