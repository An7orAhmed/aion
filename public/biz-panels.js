import { icon } from './icons.js'
import { $, esc, api, fmt, run } from './core.js'
import { chartWidth } from './shared.js'
import { stackedBars, meter } from './charts.js'
import { B, CH_COLORS, chIcon, money, chBadge, statusPill, todayStr } from './biz-shared.js'

function panelChartWidth(el) {
  const w = el?.clientWidth || chartWidth()
  return Math.max(260, Math.min(w - 40, 720))
}

export function renderDashboard(el) {
  const s = B.data.summary
  const lowProducts = B.data.products.filter(p => p.active !== false && (p.stock || 0) <= (p.lowStock ?? 5)).slice(0, 6)
  const pendingOrders = B.data.sales.filter(x => ['new', 'confirmed', 'packed'].includes(x.status)).slice(0, 6)
  const openTickets = B.data.support.tickets.filter(t => t.status !== 'resolved').slice(0, 5)
  const upcomingPosts = B.data.marketing.posts.filter(p => p.status === 'scheduled' || p.status === 'draft').slice(0, 5)
  const tasks = B.data.tasks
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
    const isConn = cStatus === 'connected'
    const isCfg = cStatus === 'configured'
    const subTxt = isConn ? '<span style="color:var(--good)">Connected</span>'
      : isCfg ? '<span style="color:var(--warn)">Configured</span>'
        : `${st.orders} orders`
    const pct = st.revenue > 0 ? Math.max(4, Math.round((st.revenue / maxChRev) * 100)) : 0
    return `<div class="biz-ch-row">
      <span class="ic" style="background:${col}">${chIcon(c.id)}</span>
      <div class="col" style="width:118px;flex:none;min-width:0">
        <b class="small ellipsis">${esc(c.name)}</b>
        <span class="small muted">${subTxt}</span>
      </div>
      <div class="track"><i style="width:${pct}%;background:${col}"></i></div>
      <span class="small mono" style="width:70px;text-align:right;font-weight:600">${money(st.revenue, true)}</span>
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
  const customKpis = B.data.kpis
  const pnlTotal = Math.max(1, s.cogs + s.channelFees + s.opExpenses + s.adSpend + Math.max(0, s.netProfit))
  const pnlParts = [
    ['COGS', s.cogs, 'var(--series-1)'],
    ['Channel Fees', s.channelFees, 'var(--warn)'],
    ['Expenses & Ads', s.opExpenses + s.adSpend, 'var(--series-2)'],
    ['Net Profit', Math.max(0, s.netProfit), 'var(--good)']
  ]

  el.innerHTML = `
    <div class="biz-quick">
      <button class="btn sm primary" data-act="bizQuickSale" title="Shortcut: N">${icon('cart')}New Order</button>
      <button class="btn sm" data-act="bizGoPos" title="Shortcut: P">${icon('store')}POS</button>
      <button class="btn sm" data-act="bizPurEdit">${icon('truck')}Expense</button>
      <button class="btn sm" data-act="bizMultiPost">${icon('send')}Post</button>
      <button class="btn sm" data-act="bizTicketNew">${icon('headphones')}Ticket</button>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizAiBrief">${icon('sparkles')}AI Brief</button>
    </div>
    ${!B.data.products.length && !B.data.sales.length ? `<div class="card" style="border-left:3px solid var(--accent)">
      <div class="row" style="gap:10px;flex-wrap:wrap">
        <div class="col" style="flex:1;min-width:200px">
          <b>Welcome to your Solo Business Hub</b>
          <span class="small muted">Click any node on the canvas to manage it, or start with your business info, channels, and first products.</span>
        </div>
        <button class="btn sm" data-act="bizNodeOpen" data-id="m:settings">${icon('settings')}Settings & Channels</button>
        <button class="btn sm primary" data-act="bizNodeOpen" data-id="m:products">${icon('box')}Add Products</button>
      </div>
    </div>` : ''}
    <div class="biz-kpis">
      <div class="biz-kpi good"><div class="k">${icon('coins')}Revenue</div><div class="v">${money(s.revenue)}</div><div class="s">${s.orders} orders · AOV ${money(s.aov)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('trend')}Gross Profit</div><div class="v">${money(s.grossProfit)}</div><div class="s">COGS ${money(s.cogs)} · Fees ${money(s.channelFees)}</div></div>
      <div class="biz-kpi ${s.netProfit >= 0 ? 'good' : 'bad'}"><div class="k">${icon('dollar')}Net Profit</div><div class="v">${money(s.netProfit)}</div><div class="s">Margin ${Math.round(s.margin * 100)}% · Ads ${money(s.adSpend)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('check')}Cash Collected</div><div class="v">${money(s.collected)}</div><div class="s">COD/Daraz pending ${money(s.pendingSettlement)}</div></div>
      <div class="biz-kpi ${s.customerDue > 0 ? 'warn' : ''}"><div class="k">${icon('receipt')}Receivables / Due</div><div class="v">${money(s.customerDue)}</div><div class="s">${s.unpaidInvoices} unpaid (${money(s.unpaidTotal)})</div></div>
      <div class="biz-kpi ${s.supplierDue > 0 ? 'warn' : ''}"><div class="k">${icon('truck')}Supplier Payables</div><div class="v">${money(s.supplierDue)}</div><div class="s">Expenses ${money(s.opExpenses)}</div></div>
      <div class="biz-kpi ${s.pendingShipCount ? 'warn' : ''}"><div class="k">${icon('cart')}To Ship</div><div class="v">${s.pendingShipCount}</div><div class="s">${s.lowStockCount} low stock items</div></div>
      <div class="biz-kpi ${s.openTicketsCount ? 'bad' : 'good'}"><div class="k">${icon('headphones')}Open Support</div><div class="v">${s.openTicketsCount}</div><div class="s">${s.scheduledPostsCount} scheduled posts</div></div>
    </div>
    <div class="biz-pipe">${pipeStages.map(([st, label]) => `
      <button type="button" class="biz-pipe-step" data-act="bizPipeGo" data-st="${st}">
        <span class="k">${label}</span>
        <span class="v">${s.statusCounts[st] || 0}</span>
      </button>`).join('')}
    </div>
    ${s.revenue > 0 ? `<div class="card">
      <div class="row"><h3 style="margin:0">${icon('dollar')}Profit & Cost Breakdown</h3><div class="sp"></div><span class="small muted">Net Margin <b>${Math.round(s.margin * 100)}%</b></span></div>
      <div class="biz-pnl-bar">${pnlParts.map(([lbl, val, col]) => val > 0 ? `<i style="width:${(val / pnlTotal) * 100}%;background:${col}" title="${lbl}: ${money(val)}"></i>` : '').join('')}</div>
      <div class="biz-pnl-legend">${pnlParts.map(([lbl, val, col]) => `<span><i style="background:${col}"></i>${lbl}: <b>${money(val)}</b></span>`).join('')}</div>
    </div>` : ''}
    ${B.brief ? `<div class="card"><h3>${icon('sparkles')}AI Business Brief</h3><div class="biz-ai-box">${esc(B.brief)}</div></div>` : ''}
    <div class="grid g2">
      <div class="card col">
        <h3>${icon('chart')}Revenue vs Purchases</h3>
        ${s.daily.length
          ? stackedBars(s.daily, series, { width: panelChartWidth(el), format: n => money(n, true) })
          : `<div class="col" style="flex:1;justify-content:center;align-items:center;text-align:center;gap:12px;padding:18px 10px">
              ${icon('chart', 'muted')}
              <div class="small muted" style="max-width:260px">No daily cash-flow data yet for this period.</div>
              <div class="row" style="gap:8px;flex-wrap:wrap;justify-content:center">
                <button class="btn sm primary" data-act="bizQuickSale">${icon('cart')}Record Sale</button>
                <button class="btn sm" data-act="bizPurEdit">${icon('truck')}Log Expense</button>
              </div>
            </div>`}
      </div>
      <div class="card">
        <h3>${icon('globe')}Channels Overview<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:settings">Manage all</button></h3>
        <div>${chRows}</div>
      </div>
    </div>
    <div class="card">
      <div class="row" style="gap:8px;flex-wrap:wrap;margin-bottom:10px">
        <h3 style="margin:0">${icon('target')}KPIs & Targets</h3>
        <div class="chips">
          <span class="chip">Fulfillment <b>${Math.round(s.fulfillmentRate * 100)}%</b></span>
          <span class="chip">Repeat <b>${Math.round(s.repeatRate * 100)}%</b></span>
          <span class="chip">ROAS <b>${s.roas.toFixed(2)}x</b></span>
          <span class="chip">AOV <b>${money(s.aov)}</b></span>
        </div>
        <div class="sp"></div>
        <button class="btn sm primary" data-act="bizKpiEdit">${icon('plus')}Add KPI</button>
      </div>
      ${renderKpiCardsHtml(customKpis)}
    </div>
    <div class="grid g3">
      <div class="card">
        <h3>${icon('checkbox')}Solo Ops Checklist</h3>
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
      <div class="card">
        <h3>${icon('cart')}Orders To Fulfill<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:sales">View all</button></h3>
        ${pendingOrders.length ? `<div class="list">${pendingOrders.map(o => `<div class="item" data-act="bizSaleEdit" data-id="${o.id}">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(o.orderNo)} · ${esc(o.customerName)}</b><span class="small muted">${esc(o.date)} · ${money(o.total)}</span></div>
          ${chBadge(o.channel)}
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>All orders fulfilled!</span><button class="btn sm" data-act="bizQuickSale">${icon('plus')}Order</button></div>`}
      </div>
      <div class="card">
        <h3>${icon('alert')}Low Stock Alerts<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:products">Inventory</button></h3>
        ${lowProducts.length ? `<div class="list">${lowProducts.map(p => `<div class="item" style="cursor:default">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.name)}</b><span class="small muted mono">${esc(p.sku)}</span></div>
          <span class="biz-pill bad">${p.stock} left</span>
          <button class="btn sm" data-act="bizStock" data-id="${p.id}" data-d="5">+5</button>
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>Stock levels healthy.</span><button class="btn sm" data-act="bizNodeOpen" data-id="m:products">${icon('box')}Products</button></div>`}
      </div>
    </div>
    <div class="grid g2">
      <div class="card">
        <h3>${icon('headphones')}Open Support Tickets<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:support">Inbox</button></h3>
        ${openTickets.length ? `<div class="list">${openTickets.map(t => `<div class="item" data-act="bizTicketOpen" data-id="${t.id}">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(t.subject)}</b><span class="small muted">${esc(t.customerName)}</span></div>
          ${chBadge(t.channel)}
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>Inbox zero — no open tickets.</span><button class="btn sm" data-act="bizTicketNew">${icon('plus')}Ticket</button></div>`}
      </div>
      <div class="card">
        <h3>${icon('megaphone')}Upcoming Content<span class="sp"></span><button class="btn sm" data-act="bizNodeOpen" data-id="m:marketing">Calendar</button></h3>
        ${upcomingPosts.length ? `<div class="list">${upcomingPosts.map(p => `<div class="item" data-act="bizPostEdit" data-id="${p.id}">
          <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.title)}</b><span class="small muted mono">${esc(p.scheduledDate)} · ${esc(p.kind)}</span></div>
          ${chBadge(p.channel)}
        </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No scheduled posts yet.</span><button class="btn sm" data-act="bizPostEdit">${icon('plus')}Post</button></div>`}
      </div>
    </div>`

  $('#biztaskf', el).onsubmit = async e => {
    e.preventDefault()
    const input = e.target.text
    if (!input.value.trim()) return
    await run(api('/api/business/tasks', { method: 'POST', body: { text: input.value.trim(), due: todayStr() } }))
    await B.reload()
  }
}

function renderKpiCardsHtml(customKpis) {
  if (!customKpis.length) {
    return `<div class="biz-empty-sm"><span>Track custom goals like Monthly Revenue, YouTube Subscribers, Daraz Rating, or Website Visits.</span><button class="btn sm" data-act="bizKpiEdit">${icon('plus')}New KPI</button></div>`
  }
  return `<div class="biz-kpi-targets">${customKpis.map(k => {
    const ratio = k.target > 0 ? k.current / k.target : 0
    const pctVal = Math.round(ratio * 100)
    return `<div class="biz-mini col" style="gap:6px;padding:10px 12px">
      <div class="row" style="gap:6px">
        <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(k.name)}</b><span class="small muted">${esc(k.category)} · ${esc(k.period)}</span></div>
        ${k.channel && k.channel !== 'all' ? chBadge(k.channel) : ''}
      </div>
      <div class="row" style="align-items:baseline;gap:6px">
        <b style="font-size:18px">${fmt(k.current)}${esc(k.unit ? ` ${k.unit}` : '')}</b>
        <span class="small muted">/ ${fmt(k.target)} (${pctVal}%)</span>
      </div>
      ${meter(ratio, { progress: true })}
      <div class="row" style="gap:6px">
        <span class="small muted ellipsis" style="flex:1">${esc(k.notes)}</span>
        <button class="btn sm" data-act="bizKpiBump" data-id="${k.id}" title="Quick update current value">${icon('plus')}Update</button>
        <button class="btn sm icon" data-act="bizKpiEdit" data-id="${k.id}">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizKpiDel" data-id="${k.id}">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>`
}

export function renderKpisPanel(el) {
  const s = B.data.summary
  const pnlTotal = Math.max(1, s.cogs + s.channelFees + s.opExpenses + s.adSpend + Math.max(0, s.netProfit))
  const pnlParts = [
    ['COGS', s.cogs, 'var(--series-1)'],
    ['Channel Fees', s.channelFees, 'var(--warn)'],
    ['Expenses & Ads', s.opExpenses + s.adSpend, 'var(--series-2)'],
    ['Net Profit', Math.max(0, s.netProfit), 'var(--good)']
  ]
  el.innerHTML = `
    <div class="biz-quick">
      <button class="btn sm primary" data-act="bizKpiEdit">${icon('plus')}Add KPI Target</button>
      <button class="btn sm" data-act="bizAiBrief">${icon('sparkles')}AI Business Brief</button>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizNodeOpen" data-id="center">${icon('gauge')}Full Dashboard</button>
    </div>
    <div class="biz-kpis cols-3">
      <div class="biz-kpi good"><div class="k">${icon('coins')}Net Margin</div><div class="v">${Math.round(s.margin * 100)}%</div><div class="s">Net ${money(s.netProfit)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('check')}Fulfillment</div><div class="v">${Math.round(s.fulfillmentRate * 100)}%</div><div class="s">Repeat ${Math.round(s.repeatRate * 100)}%</div></div>
      <div class="biz-kpi"><div class="k">${icon('trend')}ROAS / AOV</div><div class="v">${s.roas.toFixed(2)}x</div><div class="s">AOV ${money(s.aov)}</div></div>
    </div>
    ${s.revenue > 0 ? `<div class="card">
      <div class="row"><h3 style="margin:0">${icon('dollar')}Profit & Cost Breakdown</h3><div class="sp"></div><span class="small muted">Revenue <b>${money(s.revenue)}</b></span></div>
      <div class="biz-pnl-bar">${pnlParts.map(([lbl, val, col]) => val > 0 ? `<i style="width:${(val / pnlTotal) * 100}%;background:${col}" title="${lbl}: ${money(val)}"></i>` : '').join('')}</div>
      <div class="biz-pnl-legend">${pnlParts.map(([lbl, val, col]) => `<span><i style="background:${col}"></i>${lbl}: <b>${money(val)}</b></span>`).join('')}</div>
    </div>` : ''}
    ${B.brief ? `<div class="card"><h3>${icon('sparkles')}AI Business Brief</h3><div class="biz-ai-box">${esc(B.brief)}</div></div>` : ''}
    <div class="card">
      <h3>${icon('target')}Custom KPI Targets</h3>
      ${renderKpiCardsHtml(B.data.kpis)}
    </div>`
}

export function renderChannelPanel(el, channelId) {
  const c = B.data.channels.find(x => x.id === channelId)
  if (!c) return renderDashboard(el)
  const st = B.data.summary.byChannel.find(x => x.id === c.id) || { revenue: 0, orders: 0, fees: 0 }
  const col = CH_COLORS[c.id] || '#6b7280'
  const cStatus = c.integration?.status || 'not_connected'
  const isConn = cStatus === 'connected'
  const isCfg = cStatus === 'configured'
  const pill = isConn ? '<span class="biz-pill ok">Connected</span>'
    : isCfg ? '<span class="biz-pill warn">Configured</span>'
      : '<span class="biz-pill">Not connected</span>'
  const sales = B.data.sales.filter(x => x.channel === c.id).slice(0, 8)
  const posts = B.data.marketing.posts.filter(x => x.channel === c.id).slice(0, 6)
  const tickets = B.data.support.tickets.filter(x => x.channel === c.id && x.status !== 'resolved').slice(0, 6)
  const followers = c.metrics?.followers || c.metrics?.subscribers || 0
  const isFb = c.id === 'facebook'

  el.innerHTML = `
    <div class="card" style="border-top:3px solid ${col}">
      <div class="row" style="gap:10px;align-items:center;flex-wrap:wrap">
        <span class="biz-ch-dot" style="background:${col};width:38px;height:38px">${chIcon(c.id)}</span>
        <div class="col" style="flex:1;min-width:0">
          <div class="row" style="gap:8px;flex-wrap:wrap"><b style="font-size:15px">${esc(c.name)}</b>${pill}</div>
          <span class="small muted ellipsis">${esc(c.handle || c.url || c.kind || 'Sales & social channel')}</span>
        </div>
        ${c.url ? `<a class="btn sm icon" href="${esc(c.url)}" target="_blank" rel="noopener" title="Open ${esc(c.name)}">${icon('external')}</a>` : ''}
      </div>
      <div class="row" style="gap:6px;flex-wrap:wrap;margin-top:12px">
        <button class="btn sm primary" data-act="bizChGuide" data-id="${esc(c.id)}">${icon('plug')}${isConn || isCfg ? 'Manage Connection' : 'Connect Channel'}</button>
        ${isConn || isCfg ? `<button class="btn sm" data-act="bizChSync" data-id="${esc(c.id)}">${icon('refresh')}Sync Now</button>` : ''}
        <button class="btn sm" data-act="bizChQuickSale" data-ch="${esc(c.id)}">${icon('cart')}New Order</button>
        <button class="btn sm" data-act="bizMultiPost">${icon('send')}Publish</button>
        <button class="btn sm" data-act="bizTicketNew">${icon('headphones')}Ticket</button>
      </div>
      ${isFb ? `<div class="row" style="gap:6px;flex-wrap:wrap;margin-top:8px;padding-top:8px;border-top:1px solid var(--line)">
        <button class="btn sm" data-act="bizOpenFbLive">${icon('megaphone')}FB Live Posts & Comments</button>
        <button class="btn sm" data-act="bizOpenFbInbox">${icon('headphones')}FB Page Inbox</button>
      </div>` : ''}
    </div>
    <div class="biz-kpis cols-3">
      <div class="biz-kpi good"><div class="k">${icon('coins')}Revenue</div><div class="v">${money(st.revenue)}</div><div class="s">${st.orders} orders</div></div>
      <div class="biz-kpi"><div class="k">${icon('users')}${c.id === 'youtube' ? 'Subscribers' : 'Followers'}</div><div class="v">${followers ? fmt(followers) : '—'}</div><div class="s">${c.integration?.lastVerifiedAt ? `Synced ${esc(c.integration.lastVerifiedAt.slice(0, 10))}` : 'Not synced yet'}</div></div>
      <div class="biz-kpi"><div class="k">${icon('dollar')}Fee Rate</div><div class="v">${Number(c.feePct || 0)}%</div><div class="s">Fees ${money(st.fees || 0)}</div></div>
    </div>
    <div class="card">
      <h3>${icon('cart')}Recent Orders (${sales.length})<span class="sp"></span><button class="btn sm" data-act="bizChFilter" data-ch="${esc(c.id)}" data-to="sales">Open Sales</button></h3>
      ${sales.length ? `<div class="list">${sales.map(o => `<div class="item" data-act="bizSaleEdit" data-id="${o.id}">
        <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(o.orderNo)} · ${esc(o.customerName)}</b><span class="small muted">${esc(o.date)} · ${money(o.total)}</span></div>
        ${statusPill(o.status)}
      </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No orders on ${esc(c.name)} yet.</span><button class="btn sm" data-act="bizChQuickSale" data-ch="${esc(c.id)}">${icon('plus')}Order</button></div>`}
    </div>
    <div class="card">
      <h3>${icon('megaphone')}Content & Posts (${posts.length})<span class="sp"></span><button class="btn sm" data-act="bizChFilter" data-ch="${esc(c.id)}" data-to="marketing">Marketing</button></h3>
      ${posts.length ? `<div class="list">${posts.map(p => `<div class="item" data-act="bizPostEdit" data-id="${p.id}">
        <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(p.title)}</b><span class="small muted mono">${esc(p.scheduledDate)} · ${esc(p.kind)}</span></div>
        ${statusPill(p.status)}
      </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No posts scheduled for ${esc(c.name)}.</span><button class="btn sm" data-act="bizMultiPost">${icon('send')}Publish</button></div>`}
    </div>
    <div class="card">
      <h3>${icon('headphones')}Open Support Tickets (${tickets.length})<span class="sp"></span><button class="btn sm" data-act="bizChFilter" data-ch="${esc(c.id)}" data-to="support">Support</button></h3>
      ${tickets.length ? `<div class="list">${tickets.map(t => `<div class="item" data-act="bizTicketOpen" data-id="${t.id}">
        <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(t.subject)}</b><span class="small muted">${esc(t.customerName)}</span></div>
        ${statusPill(t.priority || t.status)}
      </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No open tickets from ${esc(c.name)}.</span><button class="btn sm" data-act="bizTicketNew">${icon('plus')}Ticket</button></div>`}
    </div>`
}
