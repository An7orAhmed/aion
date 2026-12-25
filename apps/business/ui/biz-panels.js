import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, fmt, ago, run } from '../../shell/ui/core.js'
import { on, chartWidth } from '../../shell/ui/shared.js'
import { stackedBars, meter } from '../../shell/ui/charts.js'
import { B, CH_COLORS, chIcon, money, chBadge, statusPill, todayStr } from './biz-shared.js'
import { CHANNEL_GUIDES, DEFAULT_GUIDE } from './biz-channels.js'
import { loadFacebookLive } from './biz-growth.js'
import { loadDarazLiveTab } from './biz-daraz.js'

function panelChartWidth(el) {
  const w = el?.clientWidth || chartWidth()
  return Math.max(260, Math.min(w - 40, 720))
}

function pnlBreakdownCard(s) {
  if (s.revenue <= 0) return ''
  const pnlTotal = Math.max(1, s.cogs + s.channelFees + s.opExpenses + s.adSpend + Math.max(0, s.netProfit))
  const pnlParts = [
    ['COGS', s.cogs, 'var(--series-1)'],
    ['Channel Fees', s.channelFees, 'var(--warn)'],
    ['Expenses & Ads', s.opExpenses + s.adSpend, 'var(--series-2)'],
    ['Net Profit', Math.max(0, s.netProfit), 'var(--good)']
  ]
  return `<div class="card">
    <div class="row"><h3 style="margin:0">${icon('dollar')}Profit & Cost Breakdown</h3><div class="sp"></div><span class="small muted">Margin <b>${Math.round(s.margin * 100)}%</b></span></div>
    <div class="biz-pnl-bar">${pnlParts.map(([lbl, val, col]) => val > 0 ? `<i style="width:${(val / pnlTotal) * 100}%;background:${col}" title="${lbl}: ${money(val)}"></i>` : '').join('')}</div>
    <div class="biz-pnl-legend">${pnlParts.map(([lbl, val, col]) => `<span><i style="background:${col}"></i>${lbl}: <b>${money(val)}</b></span>`).join('')}</div>
  </div>`
}

export function renderDashboard(el) {
  const view = B.sub.dash || 'overview'
  const s = B.data.summary
  const lowProducts = B.data.products.filter(p => p.active !== false && (p.stock || 0) <= (p.lowStock ?? 5)).slice(0, 6)
  const pendingOrders = B.data.sales.filter(x => ['new', 'confirmed', 'packed'].includes(x.status)).slice(0, 6)
  const openTickets = B.data.support.tickets.filter(t => t.status !== 'resolved').slice(0, 5)
  const upcomingPosts = B.data.marketing.posts.filter(p => p.status === 'scheduled' || p.status === 'draft').slice(0, 5)
  const tasks = B.data.tasks
  const openTaskCount = tasks.filter(t => !t.done).length
  const opsCount = openTaskCount + pendingOrders.length + lowProducts.length + openTickets.length

  const series = [
    { key: 'revenue', label: 'Revenue', color: '--series-3' },
    { key: 'expenses', label: 'Purchases & Expenses', color: '--series-2' }
  ]
  const byChId = new Map(s.byChannel.map(c => [c.id, c]))
  const maxChRev = Math.max(1, ...s.byChannel.map(c => c.revenue || 0))
  const chRows = B.data.channels.map(c => {
    const st = byChId.get(c.id) || { revenue: 0, orders: 0 }
    const col = CH_COLORS[c.id] || '#6b7280'
    const cStatus = c.integration?.status || 'not_connected'
    const subTxt = cStatus === 'connected' ? '<span style="color:var(--good)">Connected</span>'
      : cStatus === 'configured' ? '<span style="color:var(--warn)">Configured</span>'
        : `${st.orders} orders`
    const pct = st.revenue > 0 ? Math.max(4, Math.round((st.revenue / maxChRev) * 100)) : 0
    return `<div class="biz-ch-row">
      <span class="ic" style="background:${col}">${chIcon(c.id)}</span>
      <div class="col" style="width:112px;flex:none;min-width:0">
        <b class="small ellipsis">${esc(c.name)}</b>
        <span class="small muted">${subTxt}</span>
      </div>
      <div class="track"><i style="width:${pct}%;background:${col}"></i></div>
      <span class="small mono" style="width:64px;text-align:right;font-weight:600">${money(st.revenue, true)}</span>
      <button class="btn sm icon" data-act="bizNodeOpen" data-id="ch:${esc(c.id)}" title="Inspect ${esc(c.name)}">${icon('right')}</button>
    </div>`
  }).join('')

  const pipeStages = [
    ['new', 'New'],
    ['confirmed', 'Confirmed'],
    ['packed', 'Packed'],
    ['shipped', 'Shipped'],
    ['delivered', 'Delivered'],
    ['returned', 'Returned']
  ]

  const overviewHtml = `
    ${!B.data.products.length && !B.data.sales.length ? `<div class="card" style="border-left:3px solid var(--accent)">
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <div class="col" style="flex:1;min-width:180px">
          <b>Welcome to your Solo Business Hub</b>
          <span class="small muted">Set up your business interactively with AION, or click any node to manage it directly.</span>
        </div>
        <button class="btn sm primary" data-act="bizAiChat" data-mode="setup">${icon('sparkles')}Setup with AION</button>
        <button class="btn sm" data-act="bizNodeOpen" data-id="m:products">${icon('box')}Add Products</button>
      </div>
    </div>` : ''}
    <div class="biz-kpis">
      <div class="biz-kpi good"><div class="k">${icon('coins')}Revenue</div><div class="v">${money(s.revenue)}</div><div class="s">${s.orders} orders · AOV ${money(s.aov)}</div></div>
      <div class="biz-kpi ${s.netProfit >= 0 ? 'good' : 'bad'}"><div class="k">${icon('dollar')}Net Profit</div><div class="v">${money(s.netProfit)}</div><div class="s">Margin ${Math.round(s.margin * 100)}% · Gross ${money(s.grossProfit)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('check')}Cash Collected</div><div class="v">${money(s.collected)}</div><div class="s">COD/Daraz pending ${money(s.pendingSettlement)}</div></div>
      <div class="biz-kpi ${(s.customerDue + s.supplierDue) > 0 ? 'warn' : ''}"><div class="k">${icon('receipt')}Due / Payables</div><div class="v">${money(s.customerDue)}</div><div class="s">Payables ${money(s.supplierDue)} · ${s.unpaidInvoices} inv</div></div>
    </div>
    <div class="biz-pipe">${pipeStages.map(([st, label]) => `
      <button type="button" class="biz-pipe-step" data-act="bizPipeGo" data-st="${st}">
        <span class="k">${label}</span>
        <span class="v">${s.statusCounts[st] || 0}</span>
      </button>`).join('')}
    </div>
    ${pnlBreakdownCard(s)}
    <div class="card">
      <h3>${icon('globe')}Channel Performance</h3>
      <div>${chRows}</div>
    </div>`

  const cashflowHtml = `
    <div class="biz-kpis">
      <div class="biz-kpi good"><div class="k">${icon('trend')}Gross Profit</div><div class="v">${money(s.grossProfit)}</div><div class="s">COGS ${money(s.cogs)} · Fees ${money(s.channelFees)}</div></div>
      <div class="biz-kpi ${s.customerDue > 0 ? 'warn' : ''}"><div class="k">${icon('receipt')}Receivables</div><div class="v">${money(s.customerDue)}</div><div class="s">${s.unpaidInvoices} unpaid (${money(s.unpaidTotal)})</div></div>
      <div class="biz-kpi ${s.supplierDue > 0 ? 'warn' : ''}"><div class="k">${icon('truck')}Payables</div><div class="v">${money(s.supplierDue)}</div><div class="s">Expenses ${money(s.opExpenses)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('megaphone')}Ad Spend</div><div class="v">${money(s.adSpend)}</div><div class="s">ROAS ${s.roas.toFixed(2)}x</div></div>
    </div>
    <div class="card col">
      <h3>${icon('chart')}Revenue vs Purchases</h3>
      ${s.daily.length
        ? stackedBars(s.daily, series, { width: panelChartWidth(el), format: n => money(n, true) })
        : `<div class="col" style="align-items:center;text-align:center;gap:10px;padding:18px 10px">
            ${icon('chart', 'muted')}
            <div class="small muted">No daily cash-flow data for this period.</div>
            <div class="row" style="gap:8px;flex-wrap:wrap;justify-content:center">
              <button class="btn sm primary" data-act="bizQuickSale">${icon('cart')}Record Sale</button>
              <button class="btn sm" data-act="bizPurEdit">${icon('truck')}Log Expense</button>
            </div>
          </div>`}
    </div>
    ${pnlBreakdownCard(s)}
    <div class="card">
      <h3>${icon('sparkles')}AION<span class="sp"></span><button class="btn sm primary" data-act="bizAiChat">${icon('sparkles')}Open Chat</button></h3>
      <div class="small muted" style="margin-bottom:10px">Interactive business co-pilot synced with your live AION data & Business Memory.</div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <button class="btn sm" data-act="bizAiChat" data-mode="setup">${icon('wrench')}Setup Guide</button>
        <button class="btn sm" data-act="bizAiChat" data-mode="keywords">${icon('search')}Keyword Research</button>
        <button class="btn sm" data-act="bizAiChat" data-mode="competitors">${icon('target')}Competitors</button>
        <button class="btn sm" data-act="bizAiChat" data-mode="scope">${icon('trend')}Business Scope</button>
        <button class="btn sm" data-act="bizAiChat" data-mode="brief" data-send="1" data-prompt="Give me a live business health check based on my current numbers, bottlenecks, and top 3 priorities for today.">${icon('pulse')}Health Check</button>
      </div>
    </div>`

  const opsHtml = `
    <div class="card">
      <h3>${icon('checkbox')}Solo Ops Checklist<span class="chip">${openTaskCount} open</span></h3>
      <form id="biztaskf" class="row" style="gap:6px;margin-bottom:10px">
        <input class="input" name="text" placeholder="Add today's business task…" style="flex:1;min-width:0">
        <button class="btn sm primary">${icon('plus')}</button>
      </form>
      ${tasks.length ? tasks.map(t => `<div class="biz-task ${t.done ? 'done' : ''}">
        <button class="btn sm icon" data-act="bizTaskToggle" data-id="${t.id}" data-done="${t.done ? 1 : 0}" aria-label="Toggle task">${icon(t.done ? 'checkbox' : 'square')}</button>
        <span class="t" style="flex:1;font-size:13px">${esc(t.text)}</span>
        <button class="btn sm icon danger" data-act="bizTaskDel" data-id="${t.id}">${icon('x')}</button>
      </div>`).join('') : '<div class="biz-empty-sm"><span>No tasks yet.</span><span>Type above + Enter</span></div>'}
    </div>
    <div class="grid g2">
      <div class="card">
        <h3>${icon('cart')}To Fulfill (${pendingOrders.length})<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:sales">Sales</button></h3>
        ${pendingOrders.length ? `<div class="list">${pendingOrders.map(o => `<div class="item" data-act="bizSaleEdit" data-id="${o.id}">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(o.orderNo)} · ${esc(o.customerName)}</b><span class="small muted">${esc(o.date)} · ${money(o.total)}</span></div>
          ${chBadge(o.channel)}
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>All orders fulfilled!</span></div>`}
      </div>
      <div class="card">
        <h3>${icon('alert')}Low Stock (${lowProducts.length})<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:products">Stock</button></h3>
        ${lowProducts.length ? `<div class="list">${lowProducts.map(p => `<div class="item" style="cursor:default">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.name)}</b><span class="small muted mono">${esc(p.sku)}</span></div>
          <span class="biz-pill bad">${p.stock}</span>
          <button class="btn sm" data-act="bizStock" data-id="${p.id}" data-d="5">+5</button>
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>Stock levels healthy.</span></div>`}
      </div>
    </div>
    <div class="grid g2">
      <div class="card">
        <h3>${icon('headphones')}Open Tickets (${openTickets.length})<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:support">Inbox</button></h3>
        ${openTickets.length ? `<div class="list">${openTickets.map(t => `<div class="item" data-act="bizTicketOpen" data-id="${t.id}">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(t.subject)}</b><span class="small muted">${esc(t.customerName)}</span></div>
          ${chBadge(t.channel)}
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>Inbox zero.</span></div>`}
      </div>
      <div class="card">
        <h3>${icon('megaphone')}Upcoming Posts (${upcomingPosts.length})<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:marketing">Calendar</button></h3>
        ${upcomingPosts.length ? `<div class="list">${upcomingPosts.map(p => `<div class="item" data-act="bizPostEdit" data-id="${p.id}">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.title)}</b><span class="small muted mono">${esc(p.scheduledDate)} · ${esc(p.kind)}</span></div>
          ${chBadge(p.channel)}
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No scheduled posts.</span></div>`}
      </div>
    </div>`

  el.innerHTML = `
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'overview' ? 'on' : ''}" data-act="bizDashView" data-v="overview">Overview</button>
        <button class="tab ${view === 'cashflow' ? 'on' : ''}" data-act="bizDashView" data-v="cashflow">Cash Flow</button>
        <button class="tab ${view === 'ops' ? 'on' : ''}" data-act="bizDashView" data-v="ops">Ops Queue (${opsCount})</button>
      </div>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizGoPos" title="Shortcut: P">${icon('store')}POS</button>
      <button class="btn sm" data-act="bizQuickSale" title="Shortcut: N">${icon('plus')}Order</button>
    </div>
    ${view === 'cashflow' ? cashflowHtml : view === 'ops' ? opsHtml : overviewHtml}`

  const tf = $('#biztaskf', el)
  if (tf) {
    tf.onsubmit = async e => {
      e.preventDefault()
      const input = e.target.text
      if (!input.value.trim()) return
      await run(api('/api/business/tasks', { method: 'POST', body: { text: input.value.trim(), due: todayStr() } }))
      await B.reload()
    }
  }
}

on('bizDashView', el => { B.sub.dash = el.dataset.v; B.reload(true) })

function renderKpiCardsHtml(customKpis) {
  if (!customKpis.length) {
    return `<div class="biz-empty-sm"><span>Track custom goals like Monthly Revenue, YouTube Subscribers, Daraz Rating, or Website Visits.</span><button class="btn sm" data-act="bizKpiEdit">${icon('plus')}New KPI</button></div>`
  }
  return `<div class="biz-kpi-targets">${customKpis.map(k => {
    const ratio = k.target > 0 ? k.current / k.target : 0
    const pctVal = Math.round(ratio * 100)
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <b class="ellipsis">${esc(k.name)}</b>
          <span class="small muted">${esc(k.category)} · ${esc(k.period)}</span>
        </div>
        ${k.channel && k.channel !== 'all' ? chBadge(k.channel) : `<span class="biz-pill ${pctVal >= 80 ? 'ok' : pctVal >= 40 ? 'info' : 'warn'}">${pctVal}%</span>`}
      </div>
      <div class="row" style="align-items:baseline;gap:6px">
        <b style="font-size:19px">${fmt(k.current)}${esc(k.unit ? ` ${k.unit}` : '')}</b>
        <span class="small muted">/ ${fmt(k.target)} (${pctVal}%)</span>
      </div>
      ${meter(ratio, { progress: true })}
      <div class="biz-rcard-foot">
        <span class="small muted ellipsis" style="flex:1">${esc(k.notes)}</span>
        <button class="btn sm" data-act="bizKpiBump" data-id="${k.id}" title="Quick update current value">${icon('plus')}Update</button>
        <button class="btn sm icon" data-act="bizKpiEdit" data-id="${k.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizKpiDel" data-id="${k.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>`
}

export function renderKpisPanel(el) {
  const s = B.data.summary
  el.innerHTML = `
    <div class="biz-kpis">
      <div class="biz-kpi ${s.margin >= 0 ? 'good' : 'bad'}"><div class="k">${icon('coins')}Net Margin</div><div class="v">${Math.round(s.margin * 100)}%</div><div class="s">Net ${money(s.netProfit)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('check')}Fulfillment</div><div class="v">${Math.round(s.fulfillmentRate * 100)}%</div><div class="s">${s.orders} total orders</div></div>
      <div class="biz-kpi"><div class="k">${icon('users')}Repeat Rate</div><div class="v">${Math.round(s.repeatRate * 100)}%</div><div class="s">AOV ${money(s.aov)}</div></div>
      <div class="biz-kpi ${s.roas >= 2 ? 'good' : ''}"><div class="k">${icon('trend')}Ad ROAS</div><div class="v">${s.roas.toFixed(2)}x</div><div class="s">Ads ${money(s.adSpend)}</div></div>
    </div>
    ${pnlBreakdownCard(s)}
    <div class="card">
      <h3>${icon('target')}Goal Trackers (${B.data.kpis.length})<span class="sp"></span><button class="btn sm" data-act="bizAiChat" data-mode="brief">${icon('sparkles')}AION</button></h3>
      ${renderKpiCardsHtml(B.data.kpis)}
    </div>`
}

export function renderChannelPanel(el, channelId) {
  const c = B.data.channels.find(x => x.id === channelId)
  if (!c) return renderDashboard(el)
  const st = B.data.summary.byChannel.find(x => x.id === c.id) || { revenue: 0, orders: 0, fees: 0 }
  const col = CH_COLORS[c.id] || '#6b7280'
  const guide = CHANNEL_GUIDES[c.id] || DEFAULT_GUIDE
  const doneSteps = guide.steps.filter(([k]) => c.integration?.checklist?.[k]).length
  const setupPct = Math.round((doneSteps / Math.max(1, guide.steps.length)) * 100)
  const cStatus = c.integration?.status || 'not_connected'
  const isConn = cStatus === 'connected'
  const isCfg = cStatus === 'configured'
  const followers = Number(c.followers || 0)
  const commission = Number(c.commission || 0)
  const metricLabel = c.metricLabel || 'Key Metric'
  const metricValue = Number(c.metricValue || 0)
  const lastSynced = c.integration?.lastCheckedAt ? `Checked ${ago(c.integration.lastCheckedAt)}` : 'Not synced yet'

  const sales = B.data.sales.filter(x => x.channel === c.id).slice(0, 8)
  const posts = B.data.marketing.posts.filter(x => x.channel === c.id).slice(0, 8)
  const tickets = B.data.support.tickets.filter(x => x.channel === c.id && x.status !== 'resolved').slice(0, 6)
  const chKpis = B.data.kpis.filter(k => k.channel === c.id)
  const pendingPayout = sales.filter(s => s.paymentStatus !== 'paid' && s.status !== 'cancelled' && s.status !== 'returned')
    .reduce((a, s) => a + Math.max(0, (s.total || 0) - (s.paidAmount || 0)), 0)

  const fbTab = c.id === 'facebook' ? (B.sub.fbDock || 'overview') : 'overview'
  const drzTab = c.id === 'daraz' ? (B.sub.drzDock || 'overview') : 'overview'

  const setupStrip = `<div class="biz-ch-strip" style="--ch-c:${col}">
    <div class="row" style="gap:8px;flex-wrap:wrap">
      <span class="small"><b>Setup ${doneSteps}/${guide.steps.length}</b> · <span class="muted">${esc(c.integration?.lastCheckMsg || lastSynced)}</span></span>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizChGuide" data-id="${esc(c.id)}">${icon('sliders')}${isConn || isCfg ? 'Manage' : 'Setup'}</button>
    </div>
    <div class="meter" style="height:5px"><div style="width:${setupPct}%;background:${col}"></div></div>
  </div>`

  const ordersSection = `<div class="card">
    <h3>${icon('cart')}${c.id === 'shop' ? 'Recent Walk-in Sales' : 'Recent Orders'} (${sales.length})<span class="sp"></span><button class="btn sm" data-act="bizChQuickSale" data-ch="${esc(c.id)}">${icon('plus')}Order</button></h3>
    ${sales.length ? `<div class="list">${sales.map(o => `<div class="item" data-act="bizSaleEdit" data-id="${o.id}">
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(o.orderNo)} · ${esc(o.customerName)}</b><span class="small muted">${esc(o.date)} · ${money(o.total)}</span></div>
      ${statusPill(o.status)}
    </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No orders on ${esc(c.name)} yet.</span></div>`}
  </div>`

  const postsSection = `<div class="card">
    <h3>${icon('megaphone')}${c.id === 'youtube' ? 'Video Pipeline' : 'Content & Posts'} (${posts.length})<span class="sp"></span><button class="btn sm" data-act="bizMultiPost">${icon('send')}Publish</button></h3>
    ${posts.length ? `<div class="list">${posts.map(p => `<div class="item" data-act="bizPostEdit" data-id="${p.id}">
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.title)}</b><span class="small muted mono">${esc(p.scheduledDate)} · ${esc(p.kind)}</span></div>
      ${statusPill(p.status)}
    </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No content scheduled for ${esc(c.name)}.</span></div>`}
  </div>`

  const ticketsSection = `<div class="card">
    <h3>${icon('headphones')}Open Tickets (${tickets.length})<span class="sp"></span><button class="btn sm" data-act="bizTicketNew">${icon('plus')}Ticket</button></h3>
    ${tickets.length ? `<div class="list">${tickets.map(t => `<div class="item" data-act="bizTicketOpen" data-id="${t.id}">
      <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(t.subject)}</b><span class="small muted">${esc(t.customerName)}</span></div>
      ${statusPill(t.priority || t.status)}
    </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No open tickets from ${esc(c.name)}.</span></div>`}
  </div>`

  // Channel-type specialized hero KPIs & unique sections
  let heroKpis = ''
  let specialSection = ''

  if (c.kind === 'marketplace') {
    const priced = B.data.products.filter(p => p.channelPrices?.[c.id] != null)
    heroKpis = `<div class="biz-kpis">
      <div class="biz-kpi good"><div class="k">${icon('coins')}Revenue</div><div class="v">${money(st.revenue)}</div><div class="s">${st.orders} orders</div></div>
      <div class="biz-kpi"><div class="k">${icon('star')}${esc(metricLabel)}</div><div class="v">${metricValue ? `${metricValue}%` : '—'}</div><div class="s">${followers ? `${fmt(followers)} followers` : 'Store health'}</div></div>
      <div class="biz-kpi"><div class="k">${icon('dollar')}Commission</div><div class="v">${commission}%</div><div class="s">Fees ${money(st.fees || 0)}</div></div>
      <div class="biz-kpi ${pendingPayout > 0 ? 'warn' : ''}"><div class="k">${icon('truck')}Pending Payout</div><div class="v">${money(pendingPayout)}</div><div class="s">Settlement queue</div></div>
    </div>`
    specialSection = `<div class="card">
      <h3>${icon('box')}${esc(c.name)} Pricing Overrides (${priced.length})<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:products">Catalog</button></h3>
      ${priced.length ? `<div class="list">${priced.map(p => {
        const cp = p.channelPrices[c.id]
        const net = Math.round(cp * (1 - commission / 100) - (p.costPrice || 0))
        return `<div class="item" data-act="bizProdEdit" data-id="${p.id}">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.name)}</b><span class="small muted">Base ${money(p.sellPrice)} · Est. net ${money(net)}</span></div>
          <b class="mono">${money(cp)}</b>
        </div>`
      }).join('')}</div>` : `<div class="biz-empty-sm"><span>No ${esc(c.name)}-specific prices set yet.</span></div>`}
    </div>`
  } else if (c.kind === 'media') {
    heroKpis = `<div class="biz-kpis">
      <div class="biz-kpi"><div class="k">${icon('users')}Subscribers</div><div class="v">${followers ? fmt(followers) : '—'}</div><div class="s">${esc(c.handle || 'Channel')}</div></div>
      <div class="biz-kpi"><div class="k">${icon('trend')}${esc(metricLabel)}</div><div class="v">${metricValue ? fmt(metricValue) : '—'}</div><div class="s">Audience reach</div></div>
      <div class="biz-kpi good"><div class="k">${icon('coins')}Attributed Rev</div><div class="v">${money(st.revenue)}</div><div class="s">${st.orders} orders</div></div>
      <div class="biz-kpi"><div class="k">${icon('megaphone')}Videos Planned</div><div class="v">${posts.filter(p => p.status !== 'published').length}</div><div class="s">${posts.length} in pipeline</div></div>
    </div>`
    if (chKpis.length) {
      specialSection = `<div class="card"><h3>${icon('target')}${esc(c.name)} Growth Goals</h3>${renderKpiCardsHtml(chKpis)}</div>`
    }
  } else if (c.kind === 'offline') {
    const lowShelf = B.data.products.filter(p => p.active !== false && (p.stock || 0) <= (p.lowStock ?? 5)).slice(0, 5)
    heroKpis = `<div class="biz-kpis cols-3">
      <div class="biz-kpi good"><div class="k">${icon('coins')}Counter Revenue</div><div class="v">${money(st.revenue)}</div><div class="s">${st.orders} walk-in sales</div></div>
      <div class="biz-kpi"><div class="k">${icon('users')}${esc(metricLabel)}</div><div class="v">${metricValue ? fmt(metricValue) : '—'}</div><div class="s">Avg visitors</div></div>
      <div class="biz-kpi ${lowShelf.length ? 'warn' : 'good'}"><div class="k">${icon('box')}Shelf Alerts</div><div class="v">${lowShelf.length}</div><div class="s">Low stock SKUs</div></div>
    </div>`
    specialSection = `<div class="card" style="border-left:3px solid ${col}">
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <div class="col" style="flex:1;min-width:160px">
          <b>Walk-in Counter Checkout</b>
          <span class="small muted">Fast touch POS for cash, bKash, Nagad & receipt printing.</span>
        </div>
        <button class="btn sm primary" data-act="bizGoPos">${icon('store')}Launch POS</button>
      </div>
    </div>
    ${lowShelf.length ? `<div class="card">
      <h3>${icon('alert')}Shelf Restock Alerts</h3>
      <div class="list">${lowShelf.map(p => `<div class="item" style="cursor:default">
        <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.name)}</b><span class="small muted mono">${esc(p.sku)}</span></div>
        <span class="biz-pill bad">${p.stock} ${esc(p.unit)}</span>
        <button class="btn sm" data-act="bizStock" data-id="${p.id}" data-d="5">+5</button>
      </div>`).join('')}</div>
    </div>` : ''}`
  } else {
    heroKpis = `<div class="biz-kpis">
      <div class="biz-kpi good"><div class="k">${icon('coins')}Revenue</div><div class="v">${money(st.revenue)}</div><div class="s">${st.orders} orders</div></div>
      <div class="biz-kpi"><div class="k">${icon('users')}${c.kind === 'web' ? 'Subscribers' : 'Followers'}</div><div class="v">${followers ? fmt(followers) : '—'}</div><div class="s">${esc(lastSynced)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('trend')}${esc(metricLabel)}</div><div class="v">${metricValue ? fmt(metricValue) : '—'}</div><div class="s">Channel metric</div></div>
      <div class="biz-kpi"><div class="k">${icon('dollar')}Fee Rate</div><div class="v">${commission}%</div><div class="s">Fees ${money(st.fees || 0)}</div></div>
    </div>`
  }

  const fbTabsBar = c.id === 'facebook' ? `<div class="biz-bar">
    <div class="tabs">
      <button class="tab ${fbTab === 'overview' ? 'on' : ''}" data-act="bizFbDockTab" data-v="overview">Overview</button>
      <button class="tab ${fbTab === 'posts' ? 'on' : ''}" data-act="bizFbDockTab" data-v="posts">Live Posts</button>
      <button class="tab ${fbTab === 'inbox' ? 'on' : ''}" data-act="bizFbDockTab" data-v="inbox">Page Inbox</button>
    </div>
    <div class="sp"></div>
    <button class="btn sm" data-act="bizMultiPost">${icon('send')}Publish</button>
  </div>` : ''

  if (c.id === 'facebook' && (fbTab === 'posts' || fbTab === 'inbox')) {
    el.innerHTML = `${fbTabsBar}<div id="bizchfb" class="col" style="gap:12px"></div>`
    loadFacebookLive($('#bizchfb', el), fbTab === 'posts' ? 'posts' : 'messages')
    return
  }

  const drzTabsBar = c.id === 'daraz' ? `<div class="biz-bar">
    <div class="tabs">
      <button class="tab ${drzTab === 'overview' ? 'on' : ''}" data-act="bizDrzDockTab" data-v="overview">Overview</button>
      <button class="tab ${drzTab === 'orders' ? 'on' : ''}" data-act="bizDrzDockTab" data-v="orders">Orders</button>
      <button class="tab ${drzTab === 'products' ? 'on' : ''}" data-act="bizDrzDockTab" data-v="products">Products</button>
      <button class="tab ${drzTab === 'payouts' ? 'on' : ''}" data-act="bizDrzDockTab" data-v="payouts">Payouts</button>
      <button class="tab ${drzTab === 'chat' ? 'on' : ''}" data-act="bizDrzDockTab" data-v="chat">Chat</button>
      <button class="tab ${drzTab === 'reviews' ? 'on' : ''}" data-act="bizDrzDockTab" data-v="reviews">Reviews</button>
      <button class="tab ${drzTab === 'promos' ? 'on' : ''}" data-act="bizDrzDockTab" data-v="promos">Promos</button>
    </div>
    <div class="sp"></div>
    <button class="btn sm" data-act="bizChSync" data-id="daraz">${icon('refresh')}Sync</button>
  </div>` : ''

  if (c.id === 'daraz' && drzTab !== 'overview') {
    el.innerHTML = `${drzTabsBar}<div id="bizchdrz" class="col" style="gap:12px"></div>`
    loadDarazLiveTab($('#bizchdrz', el), drzTab)
    return
  }

  el.innerHTML = `
    ${fbTabsBar}${drzTabsBar}
    ${heroKpis}
    ${setupStrip}
    ${specialSection}
    ${c.kind === 'media' ? postsSection + ordersSection : c.kind === 'offline' ? ordersSection : ordersSection + postsSection + ticketsSection}
    ${c.notes ? `<div class="card"><h3>${icon('file')}Channel Notes</h3><div class="small muted" style="white-space:pre-wrap">${esc(c.notes)}</div></div>` : ''}`
}

on('bizFbDockTab', el => { B.sub.fbDock = el.dataset.v; B.reload(true) })
on('bizDrzDockTab', el => { B.sub.drzDock = el.dataset.v; B.reload(true) })
