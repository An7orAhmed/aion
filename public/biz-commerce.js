import { icon } from './icons.js'
import { $, $$, esc, api, run, modal, drawer, closeLayer, confirmBox, empty, toast } from './core.js'
import { on, match } from './shared.js'
import { B, money, chBadge, chOptions, statusPill, PAY_LABELS, SALE_STATUSES, INV_STATUSES, todayStr, downloadCsv, datalist, suggestCustomers, findCustomerByName, suggestCouriers, suggestProdCategories, suggestUnits, suggestSuppliers, suggestExpenseCategories, suggestTags } from './biz-shared.js'

export function renderSales(el) {
  const mode = B.sub.sales || 'orders'
  const q = B.q
  const ch = B.channelFilter
  const st = B.sub.saleSt || 'all'
  const allSales = B.data.sales
  const fulfillList = allSales.filter(s => ['new', 'confirmed', 'packed', 'shipped'].includes(s.status))
  const sales = (mode === 'fulfill' ? fulfillList : allSales).filter(s =>
    (ch === 'all' || s.channel === ch) &&
    (mode === 'fulfill' || st === 'all' || s.status === st) &&
    match(q, s.orderNo, s.customerName, s.customerPhone, s.channel, s.courier, s.trackingId, s.status)
  )
  const sum = B.data.summary

  const saleCards = sales.length ? `<div class="biz-cards">${sales.map(s => {
    const stCls = s.status === 'delivered' ? 'ok' : s.status === 'cancelled' || s.status === 'returned' ? 'bad' : 'info'
    const itemsText = s.items.map(i => `${i.name} ×${i.qty}`).join(', ')
    const due = Math.max(0, (s.total || 0) - (s.paidAmount || 0))
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <b class="mono">${esc(s.orderNo)}</b>
            <span class="small muted">${esc(s.date)}</span>
            ${chBadge(s.channel)}
          </div>
          <b class="ellipsis" style="margin-top:2px">${esc(s.customerName)}${s.customerPhone ? ` <span class="small muted" style="font-weight:400">· ${esc(s.customerPhone)}</span>` : ''}</b>
        </div>
        <div class="col" style="align-items:flex-end;flex:none">
          <b style="font-size:15px">${money(s.total)}</b>
          ${due > 0 ? `<span class="small" style="color:var(--warn)">Due ${money(due)}</span>` : `<span class="small" style="color:var(--good)">Paid</span>`}
        </div>
      </div>
      <div class="small muted biz-clamp2">${esc(itemsText)}</div>
      <div class="row" style="gap:6px;flex-wrap:wrap">
        <span class="biz-pill">${esc(PAY_LABELS[s.paymentMethod] || s.paymentMethod)}</span>
        ${statusPill(s.paymentStatus)}
        ${s.courier ? `<span class="biz-pill">${icon('truck')}${esc(s.courier)}${s.trackingId ? ` · ${esc(s.trackingId)}` : ''}</span>` : ''}
      </div>
      <div class="biz-rcard-foot">
        <select class="biz-inline-sel ${stCls}" data-sale-st="${s.id}">${SALE_STATUSES.map(x => `<option value="${x}" ${s.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select>
        <div class="sp"></div>
        ${s.paymentStatus !== 'paid' && s.status !== 'cancelled' && s.status !== 'returned' ? `<button class="btn sm" data-act="bizSalePaid" data-id="${s.id}" title="Mark fully paid / settled">${icon('check')}Paid</button>` : ''}
        <button class="btn sm icon" data-act="bizMakeInv" data-id="${s.id}" title="${s.invoiceId ? 'View Invoice' : 'Generate Invoice'}">${icon('receipt')}</button>
        <button class="btn sm icon" data-act="bizSaleEdit" data-id="${s.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizSaleDel" data-id="${s.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('cart', mode === 'fulfill' ? 'All orders fulfilled!' : 'No sales match. Record your first order or switch to Local Shop POS.')}</div>`

  const saleTable = `<div class="card biz-table-wrap">
    ${sales.length ? `<table class="biz-table">
      <thead><tr><th>Order</th><th>Channel</th><th>Customer</th><th>Items</th><th class="n">Total</th><th>Payment</th><th>Courier</th><th>Status</th><th></th></tr></thead>
      <tbody>${sales.map(s => {
        const stCls = s.status === 'delivered' ? 'ok' : s.status === 'cancelled' || s.status === 'returned' ? 'bad' : 'info'
        return `<tr>
        <td class="mono small" style="white-space:nowrap"><b>${esc(s.orderNo)}</b><div class="muted">${esc(s.date)}</div></td>
        <td style="white-space:nowrap">${chBadge(s.channel)}</td>
        <td><b>${esc(s.customerName)}</b>${s.customerPhone ? `<div class="small muted">${esc(s.customerPhone)}</div>` : ''}</td>
        <td class="small">${esc(s.items.map(i => `${i.name} ×${i.qty}`).join(', '))}</td>
        <td class="n" style="white-space:nowrap"><b>${money(s.total)}</b>${s.paidAmount < s.total ? `<div class="small muted">Paid ${money(s.paidAmount)}</div>` : ''}</td>
        <td style="white-space:nowrap"><span class="small">${esc(PAY_LABELS[s.paymentMethod] || s.paymentMethod)}</span> ${statusPill(s.paymentStatus)}</td>
        <td class="small muted">${s.courier ? `<div>${esc(s.courier)}</div>${s.trackingId ? `<div class="mono">${esc(s.trackingId)}</div>` : ''}` : '–'}</td>
        <td><select class="biz-inline-sel ${stCls}" data-sale-st="${s.id}">${SALE_STATUSES.map(x => `<option value="${x}" ${s.status === x ? 'selected' : ''}>${x}</option>`).join('')}</select></td>
        <td class="n" style="white-space:nowrap">
          ${s.paymentStatus !== 'paid' && s.status !== 'cancelled' && s.status !== 'returned' ? `<button class="btn sm" data-act="bizSalePaid" data-id="${s.id}" title="Mark fully paid / settled">${icon('check')}Paid</button>` : ''}
          <button class="btn sm icon" data-act="bizMakeInv" data-id="${s.id}" title="${s.invoiceId ? 'View Invoice' : 'Generate Invoice'}">${icon('receipt')}</button>
          <button class="btn sm icon" data-act="bizSaleEdit" data-id="${s.id}" title="Edit">${icon('pencil')}</button>
          <button class="btn sm icon danger" data-act="bizSaleDel" data-id="${s.id}" title="Delete">${icon('trash')}</button>
        </td>
      </tr>`
      }).join('')}</tbody>
    </table>` : empty('cart', 'No sales yet. Record your first order or switch to Local Shop POS.')}
  </div>`

  el.innerHTML = `
    <div class="biz-kpis">
      <div class="biz-kpi"><div class="k">${icon('cart')}Orders</div><div class="v">${sum.orders}</div><div class="s">${sum.pendingShipCount} to ship</div></div>
      <div class="biz-kpi good"><div class="k">${icon('coins')}Revenue</div><div class="v">${money(sum.revenue)}</div><div class="s">AOV ${money(sum.aov)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('check')}Collected</div><div class="v">${money(sum.collected)}</div><div class="s">Paid so far</div></div>
      <div class="biz-kpi ${(sum.pendingSettlement + sum.customerDue) > 0 ? 'warn' : ''}"><div class="k">${icon('truck')}Pending COD / Due</div><div class="v">${money(sum.pendingSettlement + sum.customerDue)}</div><div class="s">COD ${money(sum.pendingSettlement)} · Due ${money(sum.customerDue)}</div></div>
    </div>
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${mode === 'orders' ? 'on' : ''}" data-act="bizSalesMode" data-v="orders">Orders (${allSales.length})</button>
        <button class="tab ${mode === 'fulfill' ? 'on' : ''}" data-act="bizSalesMode" data-v="fulfill">Fulfillment (${fulfillList.length})</button>
        <button class="tab ${mode === 'pos' ? 'on' : ''}" data-act="bizSalesMode" data-v="pos">${icon('store')}POS</button>
      </div>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizImportCsv" data-kind="sales" title="Import CSV">${icon('upload')}Import</button>
      <button class="btn sm" data-act="bizCsv" data-kind="sales" title="Export CSV">${icon('download')}CSV</button>
    </div>
    ${mode !== 'pos' ? `<div class="biz-bar">
      <select class="input" id="bizSaleCh" style="width:auto">${chOptions(ch, true)}</select>
      ${mode === 'orders' ? `<select class="input" id="bizSaleSt" style="width:auto"><option value="all">All statuses</option>${SALE_STATUSES.map(x => `<option value="${x}" ${st === x ? 'selected' : ''}>${x}</option>`).join('')}</select>` : ''}
      <span class="small muted">${sales.length} shown</span>
    </div>` : ''}
    ${mode === 'pos' ? renderPosHtml() : (B.panelFull ? saleTable : saleCards)}`

  if (mode !== 'pos') {
    $('#bizSaleCh', el).onchange = e => { B.channelFilter = e.target.value; renderSales(el) }
    const stSel = $('#bizSaleSt', el)
    if (stSel) stSel.onchange = e => { B.sub.saleSt = e.target.value; renderSales(el) }
    el.querySelectorAll('[data-sale-st]').forEach(sel => {
      sel.onchange = async () => {
        await run(api('/api/business/sales', { method: 'POST', body: { id: sel.dataset.saleSt, status: sel.value } }), `Status → ${sel.value}`)
        await B.reload()
      }
    })
  } else {
    bindPos(el)
  }
}

function renderPosHtml() {
  const prods = B.data.products.filter(p => p.active !== false && match(B.q, p.name, p.sku, p.category))
  const cart = B.sub.posCart || (B.sub.posCart = [])
  const subtotal = cart.reduce((s, i) => s + i.qty * i.price, 0)
  return `<div class="biz-pos">
    <div class="card">
      <h3>${icon('box')}Tap product to add</h3>
      ${prods.length ? `<div class="biz-pos-grid">${prods.map(p => {
        const price = p.channelPrices?.shop ?? p.sellPrice
        return `<button type="button" class="biz-pos-card" data-pos-add="${p.id}">
          <b class="ellipsis">${esc(p.name)}</b>
          <span class="small muted mono">${esc(p.sku)} · Stock ${p.stock}</span>
          <span style="font-weight:700;color:var(--accent)">${money(price)}</span>
        </button>`
      }).join('')}</div>` : empty('box', 'Add products in the Products tab first, or use New Order for custom items.')}
    </div>
    <div class="card col" style="gap:10px">
      <h3>${icon('store')}Walk-in Cart</h3>
      ${cart.length ? `<div class="list">${cart.map((c, idx) => `<div class="item" style="cursor:default">
        <div class="col" style="flex:1"><b>${esc(c.name)}</b><span class="small muted">${money(c.price)} × ${c.qty}</span></div>
        <button class="btn sm icon" data-pos-qty="${idx}" data-d="-1">-</button>
        <span class="mono">${c.qty}</span>
        <button class="btn sm icon" data-pos-qty="${idx}" data-d="1">+</button>
        <b class="mono">${money(c.price * c.qty)}</b>
      </div>`).join('')}</div>` : '<div class="small muted">Cart is empty.</div>'}
      <div class="biz-form">
        <div class="biz-field"><label>Customer Name</label><input id="posName" list="dl-pos-cust" value="Walk-in Customer">${datalist('dl-pos-cust', suggestCustomers())}</div>
        <div class="biz-field"><label>Phone (optional)</label><input id="posPhone" placeholder="01..."></div>
        <div class="biz-field"><label>Discount</label><input id="posDisc" type="number" min="0" value="0"></div>
        <div class="biz-field"><label>Payment</label><select id="posPay">${Object.entries(PAY_LABELS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
        <div class="biz-field full"><label>Paid Amount (leave blank for full)</label><input id="posPaid" type="number" min="0" placeholder="${subtotal}"></div>
      </div>
      <div class="row" style="border-top:1px solid var(--line);padding-top:10px">
        <div class="col"><span class="muted small">Grand Total</span><span class="small muted" id="posChange"></span></div><div class="sp"></div><b style="font-size:18px" id="posTot">${money(subtotal)}</b>
      </div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn sm" id="posClear" ${cart.length ? '' : 'disabled'}>Clear</button>
        <div class="sp"></div>
        <button class="btn sm" id="posCheckoutPrint" ${cart.length ? '' : 'disabled'}>${icon('printer')}Complete & Print</button>
        <button class="btn sm primary" id="posCheckout" ${cart.length ? '' : 'disabled'}>${icon('check')}Complete Sale</button>
      </div>
    </div>
  </div>`
}

function bindPos(el) {
  const cart = B.sub.posCart || (B.sub.posCart = [])
  el.querySelectorAll('[data-pos-add]').forEach(btn => {
    btn.onclick = () => {
      const p = B.data.products.find(x => x.id === btn.dataset.posAdd)
      if (!p) return
      const existing = cart.find(x => x.productId === p.id)
      const price = p.channelPrices?.shop ?? p.sellPrice
      if (existing) existing.qty += 1
      else cart.push({ productId: p.id, sku: p.sku, name: p.name, qty: 1, price, costPrice: p.costPrice })
      renderSales(el)
    }
  })
  el.querySelectorAll('[data-pos-qty]').forEach(btn => {
    btn.onclick = () => {
      const idx = Number(btn.dataset.posQty)
      const d = Number(btn.dataset.d)
      cart[idx].qty += d
      if (cart[idx].qty <= 0) cart.splice(idx, 1)
      renderSales(el)
    }
  })
  const clr = $('#posClear', el)
  if (clr) clr.onclick = () => { B.sub.posCart = []; renderSales(el) }
  const updatePosCalc = () => {
    const sub = cart.reduce((s, i) => s + i.qty * i.price, 0)
    const disc = Number($('#posDisc', el)?.value) || 0
    const grand = Math.max(0, sub - disc)
    const totEl = $('#posTot', el)
    if (totEl) totEl.textContent = money(grand)
    const paidRaw = $('#posPaid', el)?.value
    const chEl = $('#posChange', el)
    if (chEl) {
      if (paidRaw !== '' && paidRaw != null) {
        const diff = Number(paidRaw) - grand
        chEl.textContent = diff > 0 ? `Change: ${money(diff)}` : diff < 0 ? `Due: ${money(-diff)}` : 'Exact'
      } else {
        chEl.textContent = ''
      }
    }
  }
  $('#posDisc', el)?.addEventListener('input', updatePosCalc)
  $('#posPaid', el)?.addEventListener('input', updatePosCalc)
  $('#posName', el)?.addEventListener('change', e => {
    const c = findCustomerByName(e.target.value)
    if (c && $('#posPhone', el) && !$('#posPhone', el).value) $('#posPhone', el).value = c.phone || c.customerPhone || ''
  })
  const submitPos = async (andPrint = false) => {
    const discount = Number($('#posDisc', el).value) || 0
    const subtotal = cart.reduce((s, i) => s + i.qty * i.price, 0)
    const total = Math.max(0, subtotal - discount)
    const paidRaw = $('#posPaid', el).value
    const paidAmount = paidRaw === '' ? total : Math.min(total, Math.max(0, Number(paidRaw)))
    const sale = await run(api('/api/business/sales', {
      method: 'POST',
      body: {
        channel: 'shop',
        customerName: $('#posName', el).value || 'Walk-in Customer',
        customerPhone: $('#posPhone', el).value,
        items: cart,
        discount,
        paymentMethod: $('#posPay', el).value,
        paidAmount,
        status: 'delivered'
      }
    }), 'Local shop sale recorded')
    B.sub.posCart = []
    await B.reload()
    if (sale && andPrint) {
      const inv = await run(api('/api/business/invoices/from-sale', { method: 'POST', body: { saleId: sale.id } }))
      await B.reload()
      if (inv) openInvoicePrint(inv)
    } else if (sale) {
      toast(`Order ${sale.orderNo} · ${money(sale.total)}`)
    }
  }
  const go = $('#posCheckout', el)
  if (go) go.onclick = () => submitPos(false)
  const goPrint = $('#posCheckoutPrint', el)
  if (goPrint) goPrint.onclick = () => submitPos(true)
}

export function renderInvoices(el) {
  const view = B.sub.inv || 'all'
  const q = B.q
  const all = B.data.invoices
  const openList = all.filter(i => i.status !== 'paid')
  const paidList = all.filter(i => i.status === 'paid')
  const base = view === 'unpaid' ? openList : view === 'paid' ? paidList : all
  const list = base.filter(i => match(q, i.number, i.customerName, i.customerPhone, i.status, i.channel))
  const totalInvoiced = all.reduce((s, i) => s + (i.total || 0), 0)
  const paid = paidList.reduce((s, i) => s + (i.total || 0), 0)
  const unpaid = openList.reduce((s, i) => s + Math.max(0, (i.total || 0) - (i.paidAmount || 0)), 0)

  const invCards = list.length ? `<div class="biz-cards">${list.map(i => {
    const pct = i.total > 0 ? Math.min(100, Math.round(((i.paidAmount || 0) / i.total) * 100)) : 0
    const due = Math.max(0, (i.total || 0) - (i.paidAmount || 0))
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <b class="mono">${esc(i.number)}</b>
            ${statusPill(i.status)}
          </div>
          <b class="ellipsis" style="margin-top:2px">${esc(i.customerName)}${i.customerPhone ? ` <span class="small muted" style="font-weight:400">· ${esc(i.customerPhone)}</span>` : ''}</b>
          <span class="small muted mono">Issued ${esc(i.date)} · Due ${esc(i.dueDate)}</span>
        </div>
        <div class="col" style="align-items:flex-end;flex:none">
          <b style="font-size:15px">${money(i.total)}</b>
          ${due > 0 ? `<span class="small" style="color:var(--warn)">Due ${money(due)}</span>` : `<span class="small" style="color:var(--good)">Settled</span>`}
        </div>
      </div>
      <div class="meter" style="height:5px"><div style="width:${pct}%;background:${pct >= 100 ? 'var(--good)' : 'var(--accent)'}"></div></div>
      <div class="biz-rcard-foot">
        ${chBadge(i.channel)}
        <span class="small muted">Paid ${money(i.paidAmount)} (${pct}%)</span>
        <div class="sp"></div>
        ${i.status !== 'paid' ? `<button class="btn sm" data-act="bizInvPaid" data-id="${i.id}">${icon('check')}Paid</button>` : ''}
        <button class="btn sm icon" data-act="bizInvPrint" data-id="${i.id}" title="Print / PDF">${icon('printer')}</button>
        <button class="btn sm icon" data-act="bizInvEdit" data-id="${i.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizInvDel" data-id="${i.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('receipt', 'No invoices match. Create one here or generate from any Sale.')}</div>`

  const invTable = `<div class="card biz-table-wrap">
    ${list.length ? `<table class="biz-table">
      <thead><tr><th>Invoice #</th><th>Date</th><th>Due</th><th>Customer</th><th>Channel</th><th class="n">Total</th><th class="n">Paid</th><th>Status</th><th></th></tr></thead>
      <tbody>${list.map(i => `<tr>
        <td class="mono"><b>${esc(i.number)}</b></td>
        <td class="mono small">${esc(i.date)}</td>
        <td class="mono small">${esc(i.dueDate)}</td>
        <td><b>${esc(i.customerName)}</b>${i.customerPhone ? `<div class="small muted">${esc(i.customerPhone)}</div>` : ''}</td>
        <td>${chBadge(i.channel)}</td>
        <td class="n"><b>${money(i.total)}</b></td>
        <td class="n">${money(i.paidAmount)}</td>
        <td>${statusPill(i.status)}</td>
        <td class="n" style="white-space:nowrap">
          ${i.status !== 'paid' ? `<button class="btn sm" data-act="bizInvPaid" data-id="${i.id}">${icon('check')}Paid</button>` : ''}
          <button class="btn sm icon" data-act="bizInvPrint" data-id="${i.id}" title="Print / PDF">${icon('printer')}</button>
          <button class="btn sm icon" data-act="bizInvEdit" data-id="${i.id}" title="Edit">${icon('pencil')}</button>
          <button class="btn sm icon danger" data-act="bizInvDel" data-id="${i.id}" title="Delete">${icon('trash')}</button>
        </td>
      </tr>`).join('')}</tbody>
    </table>` : empty('receipt', 'No invoices yet. Create one here or click the invoice icon on any Sale.')}
  </div>`

  el.innerHTML = `
    <div class="biz-kpis cols-3">
      <div class="biz-kpi"><div class="k">${icon('receipt')}Total Invoiced</div><div class="v">${money(totalInvoiced)}</div><div class="s">${all.length} invoices</div></div>
      <div class="biz-kpi good"><div class="k">${icon('check')}Paid</div><div class="v">${money(paid)}</div><div class="s">${paidList.length} settled</div></div>
      <div class="biz-kpi ${unpaid > 0 ? 'warn' : ''}"><div class="k">${icon('alert')}Unpaid / Due</div><div class="v">${money(unpaid)}</div><div class="s">${openList.length} open</div></div>
    </div>
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'all' ? 'on' : ''}" data-act="bizInvView" data-v="all">All (${all.length})</button>
        <button class="tab ${view === 'unpaid' ? 'on' : ''}" data-act="bizInvView" data-v="unpaid">Unpaid (${openList.length})</button>
        <button class="tab ${view === 'paid' ? 'on' : ''}" data-act="bizInvView" data-v="paid">Paid (${paidList.length})</button>
      </div>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizCsv" data-kind="invoices">${icon('download')}CSV</button>
    </div>
    ${B.panelFull ? invTable : invCards}`
}

export function renderProducts(el) {
  const view = B.sub.prodView || (B.sub.prodLow ? 'low' : 'catalog')
  const q = B.q
  const cat = B.sub.prodCat || 'all'
  const cats = [...new Set(B.data.products.map(p => p.category || 'General'))].sort()
  const lowItems = B.data.products.filter(p => p.active !== false && (p.stock || 0) <= (p.lowStock ?? 5))
  const list = B.data.products.filter(p =>
    (cat === 'all' || (p.category || 'General') === cat) &&
    (view !== 'low' || (p.stock || 0) <= (p.lowStock ?? 5)) &&
    match(q, p.sku, p.name, p.category, p.notes)
  )
  const totalVal = B.data.products.reduce((s, p) => s + (p.stock || 0) * (p.costPrice || 0), 0)
  const low = lowItems.length

  const prodCards = list.length ? `<div class="biz-cards">${list.map(p => {
    const margin = p.sellPrice > 0 ? Math.round(((p.sellPrice - p.costPrice) / p.sellPrice) * 100) : 0
    const isLow = (p.stock || 0) <= (p.lowStock ?? 5)
    const chEntries = Object.entries(p.channelPrices || {})
    return `<div class="biz-rcard ${isLow ? 'warn-border' : ''}">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <div class="row" style="gap:6px;flex-wrap:wrap">
            <span class="mono small muted">${esc(p.sku)}</span>
            <span class="biz-pill">${esc(p.category || 'General')}</span>
          </div>
          <b class="ellipsis" style="margin-top:2px">${esc(p.name)}</b>
        </div>
        <div class="col" style="align-items:flex-end;flex:none">
          <b style="font-size:15px">${money(p.sellPrice)}</b>
          <span class="small muted">Cost ${money(p.costPrice)} · <span style="color:${margin >= 25 ? 'var(--good)' : margin > 0 ? 'var(--warn)' : 'var(--bad)'}">${margin}%</span></span>
        </div>
      </div>
      ${chEntries.length ? `<div class="chips">${chEntries.map(([k, v]) => `<span class="chip">${esc(k)}: <b>${money(v)}</b></span>`).join('')}</div>` : ''}
      <div class="biz-rcard-foot">
        <div class="row" style="gap:4px">
          <button class="btn sm icon" data-act="bizStock" data-id="${p.id}" data-d="-1" title="-1">−</button>
          <span class="biz-pill ${isLow ? 'bad' : 'ok'}">${p.stock} ${esc(p.unit)}</span>
          <button class="btn sm icon" data-act="bizStock" data-id="${p.id}" data-d="1" title="+1">+</button>
          ${isLow ? `<button class="btn sm" data-act="bizStock" data-id="${p.id}" data-d="5" title="Quick restock +5">+5</button>` : ''}
        </div>
        <div class="sp"></div>
        <button class="btn sm icon" data-act="bizProdEdit" data-id="${p.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizProdDel" data-id="${p.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('box', view === 'low' ? 'All products are well stocked!' : 'No products match. Add catalog items or import a CSV.')}</div>`

  const pricingView = list.length ? `<div class="biz-cards">${list.map(p => {
    const chEntries = Object.entries(p.channelPrices || {})
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <b class="ellipsis">${esc(p.name)}</b>
          <span class="small muted mono">${esc(p.sku)} · Cost ${money(p.costPrice)} · Base ${money(p.sellPrice)}</span>
        </div>
        <button class="btn sm" data-act="bizProdEdit" data-id="${p.id}">${icon('pencil')}Prices</button>
      </div>
      <div class="biz-rcard-stats">
        <div class="biz-mini"><div class="k">Base Sell</div><div class="v">${money(p.sellPrice)}</div></div>
        ${chEntries.length ? chEntries.map(([k, v]) => {
          const m = v > 0 ? Math.round(((v - p.costPrice) / v) * 100) : 0
          return `<div class="biz-mini"><div class="k">${esc(k)}</div><div class="v">${money(v)} <span class="small muted">${m}%</span></div></div>`
        }).join('') : `<div class="biz-mini" style="grid-column:span 2"><div class="k">Channel Overrides</div><div class="v small muted" style="font-weight:400">Uses base price everywhere</div></div>`}
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('box', 'No products match.')}</div>`

  const prodTable = `<div class="card biz-table-wrap">
    ${list.length ? `<table class="biz-table">
      <thead><tr><th>SKU</th><th>Product</th><th>Category</th><th class="n">Cost</th><th class="n">Sell Price</th><th class="n">Margin</th><th style="text-align:center">Stock</th><th>Channel Prices</th><th></th></tr></thead>
      <tbody>${list.map(p => {
        const margin = p.sellPrice > 0 ? Math.round(((p.sellPrice - p.costPrice) / p.sellPrice) * 100) : 0
        const isLow = (p.stock || 0) <= (p.lowStock ?? 5)
        const chp = Object.entries(p.channelPrices || {}).map(([k, v]) => `${k}: ${money(v)}`).join(' · ')
        return `<tr>
          <td class="mono small">${esc(p.sku)}</td>
          <td><b>${esc(p.name)}</b></td>
          <td class="small muted">${esc(p.category)}</td>
          <td class="n">${money(p.costPrice)}</td>
          <td class="n"><b>${money(p.sellPrice)}</b></td>
          <td class="n"><span class="biz-pill ${margin >= 25 ? 'ok' : margin > 0 ? 'warn' : 'bad'}">${margin}%</span></td>
          <td style="text-align:center;white-space:nowrap">
            <button class="btn sm icon" data-act="bizStock" data-id="${p.id}" data-d="-1" title="-1">-</button>
            <span class="biz-pill ${isLow ? 'bad' : 'ok'}" style="margin:0 4px">${p.stock} ${esc(p.unit)}</span>
            <button class="btn sm icon" data-act="bizStock" data-id="${p.id}" data-d="1" title="+1">+</button>
          </td>
          <td class="small muted">${esc(chp || 'Default')}</td>
          <td class="n" style="white-space:nowrap">
            <button class="btn sm icon" data-act="bizProdEdit" data-id="${p.id}">${icon('pencil')}</button>
            <button class="btn sm icon danger" data-act="bizProdDel" data-id="${p.id}">${icon('trash')}</button>
          </td>
        </tr>`
      }).join('')}</tbody>
    </table>` : empty('box', 'No products match. Add catalog items or import a CSV.')}
  </div>`

  el.innerHTML = `
    <div class="biz-kpis cols-3">
      <div class="biz-kpi"><div class="k">${icon('box')}Products</div><div class="v">${B.data.products.length}</div><div class="s">${cats.length} categories</div></div>
      <div class="biz-kpi"><div class="k">${icon('coins')}Cost Value</div><div class="v">${money(totalVal)}</div><div class="s">In stock</div></div>
      <div class="biz-kpi ${low ? 'bad' : 'good'}"><div class="k">${icon('alert')}Low Stock</div><div class="v">${low}</div><div class="s">At or below alert</div></div>
    </div>
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'catalog' ? 'on' : ''}" data-act="bizProdView" data-v="catalog">Catalog (${B.data.products.length})</button>
        <button class="tab ${view === 'low' ? 'on' : ''}" data-act="bizProdView" data-v="low">Low Stock (${low})</button>
        <button class="tab ${view === 'pricing' ? 'on' : ''}" data-act="bizProdView" data-v="pricing">Pricing</button>
      </div>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizImportCsv" data-kind="products">${icon('upload')}Import</button>
      <button class="btn sm" data-act="bizCsv" data-kind="products">${icon('download')}CSV</button>
    </div>
    ${cats.length > 1 ? `<div class="biz-bar">
      <select class="input" id="bizProdCat" style="width:auto"><option value="all">All categories</option>${cats.map(c => `<option value="${esc(c)}" ${cat === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <span class="small muted">${list.length} shown</span>
    </div>` : ''}
    ${view === 'pricing' ? pricingView : (B.panelFull ? prodTable : prodCards)}`
  const catSel = $('#bizProdCat', el)
  if (catSel) catSel.onchange = e => { B.sub.prodCat = e.target.value; renderProducts(el) }
}

export function renderCustomers(el) {
  const view = B.sub.custView || 'all'
  const q = B.q
  const sales = B.data.sales.filter(s => s.status !== 'cancelled' && s.status !== 'returned')
  const statsOf = c => {
    const mine = sales.filter(s => s.customerId === c.id || (c.phone && s.customerPhone === c.phone))
    const spent = mine.reduce((a, s) => a + (s.total || 0), 0)
    const due = mine.reduce((a, s) => a + Math.max(0, (s.total || 0) - (s.paidAmount || 0)), 0)
    return { orders: mine.length, spent, due }
  }
  const enriched = B.data.customers.map(c => ({ c, st: statsOf(c) }))
  const repeatCount = enriched.filter(x => x.st.orders > 1).length
  const dueList = enriched.filter(x => x.st.due > 0)
  const totalDue = enriched.reduce((a, x) => a + x.st.due, 0)
  const base = view === 'dues' ? dueList : view === 'repeat' ? enriched.filter(x => x.st.orders > 1 || (x.c.tags || []).some(t => /vip|b2b/i.test(t))) : enriched
  const list = base.filter(({ c }) => match(q, c.name, c.phone, c.email, c.channel, (c.tags || []).join(' '), c.address))

  const custCards = list.length ? `<div class="biz-cards">${list.map(({ c, st }) => {
    const initials = (c.name || '?').split(/\s+/).slice(0, 2).map(w => w[0]?.toUpperCase() || '').join('')
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <span class="biz-avatar">${esc(initials)}</span>
        <div class="col" style="flex:1;min-width:0">
          <a href="#" data-act="bizCustView" data-id="${c.id}" class="ellipsis" style="color:var(--text);font-weight:600;text-decoration:none">${esc(c.name)}</a>
          <span class="small muted ellipsis">${esc(c.phone || 'No phone')}${c.email ? ` · ${esc(c.email)}` : ''}</span>
          ${c.address ? `<span class="small muted ellipsis">${esc(c.address)}</span>` : ''}
        </div>
        <div class="col" style="align-items:flex-end;flex:none">
          <b>${money(st.spent)}</b>
          <span class="small muted">${st.orders} ord${st.due > 0 ? ` · <span style="color:var(--warn)">Due ${money(st.due)}</span>` : ''}</span>
        </div>
      </div>
      <div class="biz-rcard-foot">
        ${chBadge(c.channel)}
        ${(c.tags || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')}
        <div class="sp"></div>
        <button class="btn sm" data-act="bizCustView" data-id="${c.id}">Profile</button>
        <button class="btn sm icon" data-act="bizCustEdit" data-id="${c.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizCustDel" data-id="${c.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('users', 'No customers match.')}</div>`

  const custTable = `<div class="card biz-table-wrap">
    ${list.length ? `<table class="biz-table">
      <thead><tr><th>Customer</th><th>Phone / Email</th><th>Channel</th><th>Tags</th><th class="n">Orders</th><th class="n">Total Spent</th><th class="n">Due</th><th></th></tr></thead>
      <tbody>${list.map(({ c, st }) => `<tr>
        <td><a href="#" data-act="bizCustView" data-id="${c.id}" style="color:var(--text);font-weight:600">${esc(c.name)}</a>${c.address ? `<div class="small muted ellipsis" style="max-width:220px">${esc(c.address)}</div>` : ''}</td>
        <td class="small">${esc(c.phone || '–')}${c.email ? `<div class="muted">${esc(c.email)}</div>` : ''}</td>
        <td>${chBadge(c.channel)}</td>
        <td><div class="chips">${(c.tags || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div></td>
        <td class="n">${st.orders}</td>
        <td class="n"><b>${money(st.spent)}</b></td>
        <td class="n">${st.due > 0 ? `<span class="biz-pill warn">${money(st.due)}</span>` : '–'}</td>
        <td class="n" style="white-space:nowrap">
          <button class="btn sm icon" data-act="bizCustEdit" data-id="${c.id}">${icon('pencil')}</button>
          <button class="btn sm icon danger" data-act="bizCustDel" data-id="${c.id}">${icon('trash')}</button>
        </td>
      </tr>`).join('')}</tbody>
    </table>` : empty('users', 'No customers saved yet.')}
  </div>`

  el.innerHTML = `
    <div class="biz-kpis cols-3">
      <div class="biz-kpi"><div class="k">${icon('users')}Customers</div><div class="v">${B.data.customers.length}</div></div>
      <div class="biz-kpi good"><div class="k">${icon('check')}Repeat Buyers</div><div class="v">${repeatCount}</div><div class="s">2+ orders</div></div>
      <div class="biz-kpi ${totalDue > 0 ? 'warn' : ''}"><div class="k">${icon('receipt')}Customer Dues</div><div class="v">${money(totalDue)}</div><div class="s">${dueList.length} accounts</div></div>
    </div>
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'all' ? 'on' : ''}" data-act="bizCustTab" data-v="all">All (${enriched.length})</button>
        <button class="tab ${view === 'dues' ? 'on' : ''}" data-act="bizCustTab" data-v="dues">Dues (${dueList.length})</button>
        <button class="tab ${view === 'repeat' ? 'on' : ''}" data-act="bizCustTab" data-v="repeat">VIP & Repeat</button>
      </div>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizCsv" data-kind="customers">${icon('download')}CSV</button>
    </div>
    ${B.panelFull ? custTable : custCards}`
}

export function renderPurchases(el) {
  const view = B.sub.pur || 'purchases'
  const q = B.q
  const list = B.data.purchases.filter(p => match(q, p.supplierName, p.category, p.type, p.status, p.notes))
  const suppliers = B.data.suppliers.filter(s => match(q, s.name, s.phone, s.category, s.address))
  const sum = B.data.summary

  const purCards = list.length ? `<div class="biz-cards">${list.map(p => {
    const due = Math.max(0, (p.amount || 0) - (p.paidAmount || 0))
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <div class="row" style="gap:6px;flex-wrap:wrap">
            ${statusPill(p.type)}
            <span class="small muted mono">${esc(p.date)}</span>
            <span class="biz-pill">${esc(p.category)}</span>
          </div>
          <b class="ellipsis" style="margin-top:2px">${esc(p.supplierName)}</b>
          ${p.notes ? `<span class="small muted ellipsis">${esc(p.notes)}</span>` : ''}
        </div>
        <div class="col" style="align-items:flex-end;flex:none">
          <b style="font-size:15px">${money(p.amount)}</b>
          ${due > 0 ? `<span class="small" style="color:var(--warn)">Due ${money(due)}</span>` : `<span class="small" style="color:var(--good)">Paid</span>`}
        </div>
      </div>
      <div class="biz-rcard-foot">
        ${statusPill(p.status)}
        ${p.restocked ? '<span class="biz-pill ok">Stocked</span>' : ''}
        <div class="sp"></div>
        <button class="btn sm icon" data-act="bizPurEdit" data-id="${p.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizPurDel" data-id="${p.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('truck', 'No purchases or expenses logged yet.')}</div>`

  const supCards = suppliers.length ? `<div class="biz-cards">${suppliers.map(s => {
    const due = B.data.purchases.filter(p => p.supplierId === s.id || p.supplierName === s.name).reduce((a, p) => a + Math.max(0, (p.amount || 0) - (p.paidAmount || 0)), 0)
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <b class="ellipsis">${esc(s.name)}</b>
          <span class="small muted ellipsis">${esc(s.phone || 'No phone')}${s.email ? ` · ${esc(s.email)}` : ''}</span>
          ${s.address ? `<span class="small muted ellipsis">${esc(s.address)}</span>` : ''}
        </div>
        ${due > 0 ? `<span class="biz-pill warn">Due ${money(due)}</span>` : `<span class="biz-pill ok">Settled</span>`}
      </div>
      <div class="biz-rcard-foot">
        ${s.category ? `<span class="biz-pill">${esc(s.category)}</span>` : ''}
        <div class="sp"></div>
        <button class="btn sm icon" data-act="bizSupEdit" data-id="${s.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizSupDel" data-id="${s.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('users', 'No suppliers added yet.')}</div>`

  const purTable = `<div class="card biz-table-wrap">
    ${list.length ? `<table class="biz-table">
      <thead><tr><th>Date</th><th>Type</th><th>Supplier / Vendor</th><th>Category</th><th class="n">Amount</th><th class="n">Paid</th><th>Status</th><th></th></tr></thead>
      <tbody>${list.map(p => `<tr>
        <td class="mono small">${esc(p.date)}</td>
        <td>${statusPill(p.type)}</td>
        <td><b>${esc(p.supplierName)}</b>${p.notes ? `<div class="small muted ellipsis" style="max-width:260px">${esc(p.notes)}</div>` : ''}</td>
        <td class="small muted">${esc(p.category)}</td>
        <td class="n"><b>${money(p.amount)}</b></td>
        <td class="n">${money(p.paidAmount)}</td>
        <td>${statusPill(p.status)}${p.restocked ? ' <span class="biz-pill ok">Stocked</span>' : ''}</td>
        <td class="n" style="white-space:nowrap">
          <button class="btn sm icon" data-act="bizPurEdit" data-id="${p.id}">${icon('pencil')}</button>
          <button class="btn sm icon danger" data-act="bizPurDel" data-id="${p.id}">${icon('trash')}</button>
        </td>
      </tr>`).join('')}</tbody>
    </table>` : empty('truck', 'No purchases or expenses logged yet.')}
  </div>`

  const supTable = `<div class="card biz-table-wrap">
    ${suppliers.length ? `<table class="biz-table">
      <thead><tr><th>Supplier</th><th>Phone / Email</th><th>Category</th><th>Address</th><th class="n">Payable Due</th><th></th></tr></thead>
      <tbody>${suppliers.map(s => {
        const due = B.data.purchases.filter(p => p.supplierId === s.id || p.supplierName === s.name).reduce((a, p) => a + Math.max(0, (p.amount || 0) - (p.paidAmount || 0)), 0)
        return `<tr>
          <td><b>${esc(s.name)}</b></td>
          <td class="small">${esc(s.phone || '–')}${s.email ? `<div class="muted">${esc(s.email)}</div>` : ''}</td>
          <td class="small muted">${esc(s.category || '–')}</td>
          <td class="small muted">${esc(s.address || '–')}</td>
          <td class="n">${due > 0 ? `<span class="biz-pill warn">${money(due)}</span>` : '–'}</td>
          <td class="n" style="white-space:nowrap">
            <button class="btn sm icon" data-act="bizSupEdit" data-id="${s.id}">${icon('pencil')}</button>
            <button class="btn sm icon danger" data-act="bizSupDel" data-id="${s.id}">${icon('trash')}</button>
          </td>
        </tr>`
      }).join('')}</tbody>
    </table>` : empty('users', 'No suppliers added yet.')}
  </div>`

  el.innerHTML = `
    <div class="biz-kpis">
      <div class="biz-kpi"><div class="k">${icon('box')}Inventory Restock</div><div class="v">${money(sum.restockSpend)}</div><div class="s">Last ${B.days === 'all' ? 'all time' : `${B.days}d`}</div></div>
      <div class="biz-kpi"><div class="k">${icon('dollar')}Operating Expenses</div><div class="v">${money(sum.opExpenses)}</div><div class="s">Rent, shipping, tools</div></div>
      <div class="biz-kpi ${sum.supplierDue > 0 ? 'warn' : ''}"><div class="k">${icon('alert')}Supplier Payables</div><div class="v">${money(sum.supplierDue)}</div></div>
      <div class="biz-kpi"><div class="k">${icon('users')}Suppliers</div><div class="v">${B.data.suppliers.length}</div></div>
    </div>
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'purchases' ? 'on' : ''}" data-act="bizPurView" data-v="purchases">Expenses (${B.data.purchases.length})</button>
        <button class="tab ${view === 'suppliers' ? 'on' : ''}" data-act="bizPurView" data-v="suppliers">Suppliers (${B.data.suppliers.length})</button>
      </div>
      <div class="sp"></div>
      <button class="btn sm" data-act="bizCsv" data-kind="purchases">${icon('download')}CSV</button>
      ${view === 'suppliers' ? `<button class="btn sm primary" data-act="bizSupEdit">${icon('plus')}Supplier</button>` : ''}
    </div>
    ${view === 'purchases' ? (B.panelFull ? purTable : purCards) : (B.panelFull ? supTable : supCards)}`
}

on('bizSalesMode', el => { B.sub.sales = el.dataset.v; B.reload(true) })
on('bizInvView', el => { B.sub.inv = el.dataset.v; B.reload(true) })
on('bizProdView', el => { B.sub.prodView = el.dataset.v; B.sub.prodLow = el.dataset.v === 'low'; B.reload(true) })
on('bizCustTab', el => { B.sub.custView = el.dataset.v; B.reload(true) })
on('bizPurView', el => { B.sub.pur = el.dataset.v; B.reload(true) })
on('bizProdLow', () => { B.sub.prodLow = !B.sub.prodLow; B.sub.prodView = B.sub.prodLow ? 'low' : 'catalog'; B.reload(true) })
on('bizCsv', el => downloadCsv(el.dataset.kind))
on('bizImportCsv', el => {
  const kind = el.dataset.kind || 'sales'
  const hint = kind === 'products'
    ? 'Headers: Name, SKU, Category, Cost, Price, Stock'
    : 'Headers: Date, Customer, Phone, Item, Qty, Total, Channel, Status, Courier, Tracking'
  const m = modal(`Import ${kind === 'products' ? 'Products' : 'Sales / Orders'} CSV`, `
    <div class="biz-form">
      ${kind === 'sales' ? `<div class="biz-field full"><label>Default Channel (if CSV has no Channel column)</label><select id="bizimpch">${chOptions('daraz')}</select></div>` : ''}
      <div class="biz-field full"><label>Upload .csv file</label><input type="file" id="bizimpfile" accept=".csv,text/csv"></div>
      <div class="biz-field full"><label>Or paste CSV rows</label><textarea id="bizimptxt" placeholder="${esc(hint)}" style="min-height:110px"></textarea></div>
      <div class="small muted full">${esc(hint)}</div>
    </div>`, `<button class="btn primary" id="bizimpgo">${icon('upload')}Import</button>`)
  $('#bizimpfile', m).onchange = async e => {
    const f = e.target.files?.[0]
    if (f) $('#bizimptxt', m).value = await f.text()
  }
  $('#bizimpgo', m).onclick = async () => {
    const csv = $('#bizimptxt', m).value
    const channel = $('#bizimpch', m)?.value || 'daraz'
    const out = await run(api('/api/business/import-csv', { method: 'POST', body: { kind, csv, channel } }), 'CSV imported')
    if (out) toast(`Imported ${out.imported} ${kind}`)
    closeLayer()
    await B.reload()
  }
})

export function openSaleModal(saleId = '') {
  const s = saleId ? B.data.sales.find(x => x.id === saleId) : null
  const prods = B.data.products
  const custs = B.data.customers
  const items = s?.items?.length ? s.items.map(i => ({ ...i })) : [{ productId: '', name: '', qty: 1, price: 0, costPrice: 0 }]

  const m = modal(s ? `Edit ${s.orderNo}` : 'New Sale / Order', `
    <form class="biz-form" id="bizsalef">
      <div class="biz-field"><label>Channel</label><select name="channel">${chOptions(s?.channel || 'facebook')}</select></div>
      <div class="biz-field"><label>Date</label><input name="date" type="date" value="${esc(s?.date || todayStr())}"></div>
      <div class="biz-field"><label>Saved Customer</label><select name="customerId" id="bizsalecust"><option value="">— Manual / Walk-in —</option>${custs.map(c => `<option value="${c.id}" ${s?.customerId === c.id ? 'selected' : ''}>${esc(c.name)}${c.phone ? ` (${esc(c.phone)})` : ''}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Customer Name</label><input name="customerName" list="dl-sale-cust" value="${esc(s?.customerName || '')}" placeholder="Type or pick customer">${datalist('dl-sale-cust', suggestCustomers())}</div>
      <div class="biz-field"><label>Phone</label><input name="customerPhone" value="${esc(s?.customerPhone || '')}"></div>
      <div class="biz-field"><label>Order Status</label><select name="status">${SALE_STATUSES.map(x => `<option value="${x}" ${(s?.status || 'new') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="biz-field full">
        <label>Line Items <button type="button" class="btn sm" id="bizadditem" style="margin-left:8px">${icon('plus')}Add item</button></label>
        <div class="biz-items" id="bizitemlist"></div>
      </div>
      <div class="biz-field"><label>Discount</label><input name="discount" type="number" min="0" value="${s?.discount ?? 0}"></div>
      <div class="biz-field"><label>Shipping Fee</label><input name="shipping" type="number" min="0" value="${s?.shipping ?? 0}"></div>
      <div class="biz-field"><label>Tax</label><input name="tax" type="number" min="0" value="${s?.tax ?? 0}"></div>
      <div class="biz-field"><label>Channel Fee (blank = auto %)</label><input name="channelFee" type="number" min="0" value="${s ? s.channelFee : ''}" placeholder="Auto from channel %"></div>
      <div class="biz-field"><label>Payment Method</label><select name="paymentMethod">${Object.entries(PAY_LABELS).map(([k, v]) => `<option value="${k}" ${(s?.paymentMethod || 'cod') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Paid Amount (blank = auto)</label><input name="paidAmount" type="number" min="0" value="${s ? s.paidAmount : ''}" placeholder="Auto"></div>
      <div class="biz-field"><label>Courier</label><input name="courier" list="dl-sale-courier" value="${esc(s?.courier || '')}" placeholder="Steadfast / Pathao / RedX / Daraz">${datalist('dl-sale-courier', suggestCouriers())}</div>
      <div class="biz-field"><label>Tracking ID</label><input name="trackingId" value="${esc(s?.trackingId || '')}"></div>
      <div class="biz-field full"><label>Notes</label><textarea name="notes">${esc(s?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizsalesave">${icon('save')}Save Order</button>`)

  const listEl = $('#bizitemlist', m)
  const renderRows = () => {
    listEl.innerHTML = items.map((it, idx) => `<div class="biz-item-row" data-idx="${idx}">
      <select class="it-prod"><option value="">Custom item</option>${prods.map(p => `<option value="${p.id}" ${it.productId === p.id ? 'selected' : ''}>${esc(p.name)} (${p.stock})</option>`).join('')}</select>
      <input class="it-name" placeholder="Item name" value="${esc(it.name)}">
      <input class="it-qty" type="number" min="1" value="${it.qty}" title="Qty">
      <input class="it-price" type="number" min="0" value="${it.price}" title="Unit price">
      <button type="button" class="btn sm icon danger it-rm">${icon('x')}</button>
    </div>`).join('')
    $$('.biz-item-row', listEl).forEach(row => {
      const i = Number(row.dataset.idx)
      $('.it-prod', row).onchange = e => {
        const p = prods.find(x => x.id === e.target.value)
        items[i].productId = p?.id || ''
        if (p) {
          const ch = $('#bizsalef select[name="channel"]', m).value
          items[i].name = p.name
          items[i].price = p.channelPrices?.[ch] ?? p.sellPrice
          items[i].costPrice = p.costPrice
          renderRows()
        }
      }
      $('.it-name', row).oninput = e => { items[i].name = e.target.value }
      $('.it-qty', row).oninput = e => { items[i].qty = Number(e.target.value) || 1 }
      $('.it-price', row).oninput = e => { items[i].price = Number(e.target.value) || 0 }
      $('.it-rm', row).onclick = () => { if (items.length > 1) { items.splice(i, 1); renderRows() } }
    })
  }
  renderRows()
  $('#bizadditem', m).onclick = () => { items.push({ productId: '', name: '', qty: 1, price: 0, costPrice: 0 }); renderRows() }
  $('#bizsalecust', m).onchange = e => {
    const c = custs.find(x => x.id === e.target.value)
    if (!c) return
    $('#bizsalef input[name="customerName"]', m).value = c.name
    $('#bizsalef input[name="customerPhone"]', m).value = c.phone || ''
  }
  $('#bizsalef input[name="customerName"]', m).addEventListener('change', e => {
    const c = findCustomerByName(e.target.value)
    if (!c) return
    if (c.id) $('#bizsalecust', m).value = c.id
    $('#bizsalef input[name="customerPhone"]', m).value = c.phone || c.customerPhone || ''
  })
  $('#bizsalesave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizsalef', m)).entries())
    body.items = items
    if (s) body.id = s.id
    await run(api('/api/business/sales', { method: 'POST', body }), 'Order saved')
    closeLayer()
    await B.reload()
  }
}

on('bizSaleEdit', el => openSaleModal(el.dataset.id || ''))
on('bizSalePaid', async el => {
  const s = B.data.sales.find(x => x.id === el.dataset.id)
  if (!s) return
  await run(api('/api/business/sales', { method: 'POST', body: { id: s.id, paidAmount: s.total } }), 'Marked paid / settled')
  await B.reload()
})
on('bizSaleDel', async el => {
  if (!await confirmBox('Delete order?', 'This removes the order and restores product stock if active.')) return
  await run(api(`/api/business/sales/${el.dataset.id}`, { method: 'DELETE' }), 'Order deleted')
  await B.reload()
})

on('bizMakeInv', async el => {
  const inv = await run(api('/api/business/invoices/from-sale', { method: 'POST', body: { saleId: el.dataset.id } }), 'Invoice ready')
  await B.reload()
  if (inv) openInvoicePrint(inv)
})

function openInvoicePrint(inv) {
  const cfg = B.data.config
  const d = drawer(`Invoice ${inv.number}`, `
    <div class="biz-inv-sheet">
      <div class="inv-head">
        <div>
          <h2 style="margin:0;font-size:22px">${esc(cfg.name)}</h2>
          ${cfg.tagline ? `<div style="color:#555;font-size:12.5px">${esc(cfg.tagline)}</div>` : ''}
          <div style="margin-top:6px;font-size:12.5px;color:#444">
            ${[cfg.address, cfg.phone, cfg.email, cfg.website].filter(Boolean).map(esc).join(' · ')}
          </div>
        </div>
        <div style="text-align:right">
          <div style="font-size:20px;font-weight:700">${esc(inv.number)}</div>
          <div style="font-size:12.5px;color:#555">Date: ${esc(inv.date)}</div>
          <div style="font-size:12.5px;color:#555">Due: ${esc(inv.dueDate)}</div>
          <div style="margin-top:4px;font-weight:600;text-transform:uppercase;font-size:12px">Status: ${esc(inv.status)}</div>
        </div>
      </div>
      <div style="margin-bottom:14px;font-size:13px">
        <div style="color:#666;font-size:11.5px;text-transform:uppercase">Bill To</div>
        <b>${esc(inv.customerName)}</b>
        ${inv.customerPhone ? `<div>${esc(inv.customerPhone)}</div>` : ''}
        ${inv.customerAddress ? `<div>${esc(inv.customerAddress)}</div>` : ''}
      </div>
      <table>
        <thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Price</th><th class="n">Total</th></tr></thead>
        <tbody>${inv.items.map(i => `<tr><td>${esc(i.name)}</td><td class="n">${i.qty}</td><td class="n">${money(i.price)}</td><td class="n">${money(i.qty * i.price)}</td></tr>`).join('')}</tbody>
      </table>
      <div class="inv-tot">
        <div><span>Subtotal</span><span>${money(inv.subtotal)}</span></div>
        ${inv.discount ? `<div><span>Discount</span><span>-${money(inv.discount)}</span></div>` : ''}
        ${inv.tax ? `<div><span>Tax</span><span>${money(inv.tax)}</span></div>` : ''}
        ${inv.shipping ? `<div><span>Shipping</span><span>${money(inv.shipping)}</span></div>` : ''}
        <div class="grand"><span>Total</span><span>${money(inv.total)}</span></div>
        <div><span>Paid</span><span>${money(inv.paidAmount)}</span></div>
        <div><span>Balance Due</span><b>${money(Math.max(0, inv.total - inv.paidAmount))}</b></div>
      </div>
      ${inv.notes ? `<div style="margin-top:18px;font-size:12.5px;color:#555;border-top:1px solid #e5e5e5;padding-top:10px">${esc(inv.notes)}</div>` : ''}
    </div>`, {
    actions: `<button class="btn primary sm" id="bizdoprint">${icon('printer')}Print / Save PDF</button>`
  })
  $('#bizdoprint', d).onclick = () => {
    document.body.classList.add('biz-printing')
    window.print()
    setTimeout(() => document.body.classList.remove('biz-printing'), 300)
  }
}

on('bizInvPrint', el => {
  const inv = B.data.invoices.find(x => x.id === el.dataset.id)
  if (inv) openInvoicePrint(inv)
})

on('bizInvPaid', async el => {
  const inv = B.data.invoices.find(x => x.id === el.dataset.id)
  if (!inv) return
  await run(api('/api/business/invoices', { method: 'POST', body: { id: inv.id, status: 'paid', paidAmount: inv.total } }), 'Marked paid')
  await B.reload()
})

on('bizInvEdit', el => {
  const inv = el.dataset.id ? B.data.invoices.find(x => x.id === el.dataset.id) : null
  const items = inv?.items?.length ? inv.items.map(i => ({ ...i })) : [{ name: '', qty: 1, price: 0 }]
  const m = modal(inv ? `Edit ${inv.number}` : 'New Invoice', `
    <form class="biz-form" id="bizinvf">
      <div class="biz-field"><label>Customer Name</label><input name="customerName" list="dl-inv-cust" value="${esc(inv?.customerName || '')}" required placeholder="Type or pick customer">${datalist('dl-inv-cust', suggestCustomers())}</div>
      <div class="biz-field"><label>Phone</label><input name="customerPhone" value="${esc(inv?.customerPhone || '')}"></div>
      <div class="biz-field full"><label>Address</label><input name="customerAddress" value="${esc(inv?.customerAddress || '')}"></div>
      <div class="biz-field"><label>Date</label><input name="date" type="date" value="${esc(inv?.date || todayStr())}"></div>
      <div class="biz-field"><label>Due Date</label><input name="dueDate" type="date" value="${esc(inv?.dueDate || todayStr())}"></div>
      <div class="biz-field"><label>Channel</label><select name="channel">${chOptions(inv?.channel || 'shop')}</select></div>
      <div class="biz-field"><label>Status</label><select name="status">${INV_STATUSES.map(x => `<option value="${x}" ${(inv?.status || 'sent') === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div>
      <div class="biz-field full">
        <label>Line Items <button type="button" class="btn sm" id="bizinvadd" style="margin-left:8px">${icon('plus')}Add item</button></label>
        <div class="biz-items" id="bizinvitems"></div>
        ${datalist('dl-inv-prods', B.data.products.map(p => p.name))}
      </div>
      <div class="biz-field"><label>Discount</label><input name="discount" type="number" min="0" value="${inv?.discount ?? 0}"></div>
      <div class="biz-field"><label>Tax</label><input name="tax" type="number" min="0" value="${inv?.tax ?? 0}"></div>
      <div class="biz-field"><label>Shipping</label><input name="shipping" type="number" min="0" value="${inv?.shipping ?? 0}"></div>
      <div class="biz-field"><label>Paid Amount</label><input name="paidAmount" type="number" min="0" value="${inv?.paidAmount ?? 0}"></div>
      <div class="biz-field full"><label>Notes</label><textarea name="notes">${esc(inv?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizinvsave">${icon('save')}Save Invoice</button>`)

  const box = $('#bizinvitems', m)
  const paint = () => {
    box.innerHTML = items.map((it, idx) => `<div class="biz-item-row" style="grid-template-columns:2.5fr 70px 100px 32px" data-idx="${idx}">
      <input class="in-n" list="dl-inv-prods" placeholder="Description or pick product" value="${esc(it.name)}">
      <input class="in-q" type="number" min="1" value="${it.qty}">
      <input class="in-p" type="number" min="0" value="${it.price}">
      <button type="button" class="btn sm icon danger in-x">${icon('x')}</button>
    </div>`).join('')
    $$('.biz-item-row', box).forEach(r => {
      const i = Number(r.dataset.idx)
      $('.in-n', r).oninput = e => {
        items[i].name = e.target.value
        const matched = B.data.products.find(p => p.name.toLowerCase() === e.target.value.trim().toLowerCase())
        if (matched && !items[i].price) {
          items[i].price = matched.sellPrice
          $('.in-p', r).value = matched.sellPrice
        }
      }
      $('.in-q', r).oninput = e => { items[i].qty = Number(e.target.value) || 1 }
      $('.in-p', r).oninput = e => { items[i].price = Number(e.target.value) || 0 }
      $('.in-x', r).onclick = () => { if (items.length > 1) { items.splice(i, 1); paint() } }
    })
  }
  paint()
  $('#bizinvf input[name="customerName"]', m).addEventListener('change', e => {
    const c = findCustomerByName(e.target.value)
    if (!c) return
    $('#bizinvf input[name="customerPhone"]', m).value = c.phone || c.customerPhone || ''
    if (c.address) $('#bizinvf input[name="customerAddress"]', m).value = c.address
  })
  $('#bizinvadd', m).onclick = () => { items.push({ name: '', qty: 1, price: 0 }); paint() }
  $('#bizinvsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizinvf', m)).entries())
    body.items = items
    if (inv) body.id = inv.id
    await run(api('/api/business/invoices', { method: 'POST', body }), 'Invoice saved')
    closeLayer()
    await B.reload()
  }
})

on('bizInvDel', async el => {
  if (!await confirmBox('Delete invoice?', 'Remove this invoice?')) return
  await run(api(`/api/business/invoices/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizProdEdit', el => {
  const p = el.dataset.id ? B.data.products.find(x => x.id === el.dataset.id) : null
  const cp = p?.channelPrices || {}
  const m = modal(p ? 'Edit Product' : 'Add Product', `
    <form class="biz-form" id="bizprodf">
      <div class="biz-field full"><label>Product Name</label><input name="name" value="${esc(p?.name || '')}" required></div>
      <div class="biz-field"><label>SKU</label><input name="sku" value="${esc(p?.sku || '')}" placeholder="Auto if blank"></div>
      <div class="biz-field"><label>Category</label><input name="category" list="dl-prod-cat" value="${esc(p?.category || 'General')}">${datalist('dl-prod-cat', suggestProdCategories())}</div>
      <div class="biz-field"><label>Cost Price</label><input name="costPrice" type="number" min="0" value="${p?.costPrice ?? 0}"></div>
      <div class="biz-field"><label>Default Sell Price</label><input name="sellPrice" type="number" min="0" value="${p?.sellPrice ?? 0}"></div>
      <div class="biz-field"><label>Stock Qty</label><input name="stock" type="number" min="0" value="${p?.stock ?? 0}"></div>
      <div class="biz-field"><label>Low Stock Alert</label><input name="lowStock" type="number" min="0" value="${p?.lowStock ?? 5}"></div>
      <div class="biz-field"><label>Unit</label><input name="unit" list="dl-prod-unit" value="${esc(p?.unit || 'pcs')}">${datalist('dl-prod-unit', suggestUnits())}</div>
      <div class="biz-field"><label>Daraz Price (optional)</label><input name="cp_daraz" type="number" min="0" value="${cp.daraz ?? ''}"></div>
      <div class="biz-field"><label>Website Price (optional)</label><input name="cp_website" type="number" min="0" value="${cp.website ?? ''}"></div>
      <div class="biz-field"><label>Local Shop Price (optional)</label><input name="cp_shop" type="number" min="0" value="${cp.shop ?? ''}"></div>
      <div class="biz-field full"><div class="biz-mini" id="bizprodcalc" style="display:flex;gap:14px;flex-wrap:wrap;font-size:12.5px"></div></div>
      <div class="biz-field full"><label>Notes</label><textarea name="notes">${esc(p?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizprodsave">${icon('save')}Save Product</button>`)
  const darazFeePct = B.data.channels.find(c => c.id === 'daraz')?.commission ?? 12
  const paintCalc = () => {
    const f = $('#bizprodf', m)
    const cost = Number(f.costPrice.value) || 0
    const sell = Number(f.sellPrice.value) || 0
    const daraz = f.cp_daraz.value !== '' ? Number(f.cp_daraz.value) : sell
    const stdProfit = sell - cost
    const stdMargin = sell > 0 ? Math.round((stdProfit / sell) * 100) : 0
    const darazNet = daraz - (daraz * darazFeePct / 100) - cost
    const darazMargin = daraz > 0 ? Math.round((darazNet / daraz) * 100) : 0
    $('#bizprodcalc', m).innerHTML = `
      <span>Standard profit: <b style="color:${stdProfit >= 0 ? 'var(--good)' : 'var(--bad)'}">${money(stdProfit)} (${stdMargin}%)</b></span>
      <span>Daraz net (after ${darazFeePct}% fee): <b style="color:${darazNet >= 0 ? 'var(--good)' : 'var(--bad)'}">${money(darazNet)} (${darazMargin}%)</b></span>`
  }
  $('#bizprodf', m).addEventListener('input', paintCalc)
  paintCalc()
  $('#bizprodsave', m).onclick = async () => {
    const fd = Object.fromEntries(new FormData($('#bizprodf', m)).entries())
    const channelPrices = {}
    for (const k of ['daraz', 'website', 'shop']) {
      if (fd[`cp_${k}`] !== '') channelPrices[k] = Number(fd[`cp_${k}`])
      delete fd[`cp_${k}`]
    }
    fd.channelPrices = channelPrices
    if (p) fd.id = p.id
    await run(api('/api/business/products', { method: 'POST', body: fd }), 'Product saved')
    closeLayer()
    await B.reload()
  }
})

on('bizStock', async el => {
  await run(api(`/api/business/products/${el.dataset.id}/stock`, { method: 'POST', body: { delta: Number(el.dataset.d) } }))
  await B.reload()
})

on('bizProdDel', async el => {
  if (!await confirmBox('Delete product?', 'Remove this product from catalog?')) return
  await run(api(`/api/business/products/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizCustEdit', el => {
  const c = el.dataset.id ? B.data.customers.find(x => x.id === el.dataset.id) : null
  const m = modal(c ? 'Edit Customer' : 'Add Customer', `
    <form class="biz-form" id="bizcustf">
      <div class="biz-field"><label>Name</label><input name="name" value="${esc(c?.name || '')}" required></div>
      <div class="biz-field"><label>Phone</label><input name="phone" value="${esc(c?.phone || '')}"></div>
      <div class="biz-field"><label>Email</label><input name="email" value="${esc(c?.email || '')}"></div>
      <div class="biz-field"><label>Primary Channel</label><select name="channel">${chOptions(c?.channel || 'facebook')}</select></div>
      <div class="biz-field full"><label>Address</label><input name="address" value="${esc(c?.address || '')}"></div>
      <div class="biz-field full"><label>Tags (comma separated)</label><input name="tags" list="dl-cust-tags" value="${esc((c?.tags || []).join(', '))}" placeholder="VIP, Repeat, Wholesale">${datalist('dl-cust-tags', suggestTags())}</div>
      <div class="biz-field full"><label>Notes</label><textarea name="notes">${esc(c?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizcustsave">${icon('save')}Save</button>`)
  $('#bizcustsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizcustf', m)).entries())
    if (c) body.id = c.id
    await run(api('/api/business/customers', { method: 'POST', body }), 'Customer saved')
    closeLayer()
    await B.reload()
  }
})

on('bizCustView', el => {
  const c = B.data.customers.find(x => x.id === el.dataset.id)
  if (!c) return
  const orders = B.data.sales.filter(s => s.customerId === c.id || (c.phone && s.customerPhone === c.phone))
  const tickets = B.data.support.tickets.filter(t => t.customerId === c.id || (c.phone && t.customerPhone === c.phone))
  drawer(c.name, `
    <div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap">${chBadge(c.channel)}${(c.tags || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')}</div>
    <div class="small muted" style="margin-bottom:14px">${[c.phone, c.email, c.address].filter(Boolean).map(esc).join(' · ') || 'No contact info'}</div>
    ${c.notes ? `<div class="card" style="margin-bottom:12px"><div class="small">${esc(c.notes)}</div></div>` : ''}
    <div class="section-title">${icon('cart')}Orders (${orders.length})</div>
    <div class="card list" style="margin-bottom:14px">${orders.length ? orders.map(o => `<div class="item" style="cursor:default">
      <b class="mono small">${esc(o.orderNo)}</b><span class="small muted">${esc(o.date)}</span><div class="sp"></div><b>${money(o.total)}</b>${statusPill(o.status)}
    </div>`).join('') : '<div class="small muted" style="padding:8px">No orders yet.</div>'}</div>
    <div class="section-title">${icon('headphones')}Support Tickets (${tickets.length})</div>
    <div class="card list">${tickets.length ? tickets.map(t => `<div class="item" style="cursor:default">
      <b class="mono small">${esc(t.ticketNo)}</b><span>${esc(t.subject)}</span><div class="sp"></div>${statusPill(t.status)}
    </div>`).join('') : '<div class="small muted" style="padding:8px">No tickets.</div>'}</div>`)
})

on('bizCustDel', async el => {
  if (!await confirmBox('Delete customer?', 'Remove this customer record?')) return
  await run(api(`/api/business/customers/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizPurEdit', el => {
  const p = el.dataset.id ? B.data.purchases.find(x => x.id === el.dataset.id) : null
  const prods = B.data.products
  const sups = B.data.suppliers
  const m = modal(p ? 'Edit Purchase / Expense' : 'New Purchase / Expense', `
    <form class="biz-form" id="bizpurf">
      <div class="biz-field"><label>Type</label><select name="type" id="bizpurtype"><option value="expense" ${(p?.type || 'expense') === 'expense' ? 'selected' : ''}>Operating Expense</option><option value="restock" ${p?.type === 'restock' ? 'selected' : ''}>Inventory Restock</option></select></div>
      <div class="biz-field"><label>Date</label><input name="date" type="date" value="${esc(p?.date || todayStr())}"></div>
      <div class="biz-field"><label>Saved Supplier</label><select name="supplierId" id="bizpursup"><option value="">— Manual —</option>${sups.map(s => `<option value="${s.id}" ${p?.supplierId === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Supplier / Vendor Name</label><input name="supplierName" list="dl-pur-sup" value="${esc(p?.supplierName || '')}" placeholder="Vendor / Landlord / Courier">${datalist('dl-pur-sup', suggestSuppliers())}</div>
      <div class="biz-field"><label>Category</label><input name="category" list="dl-pur-cat" value="${esc(p?.category || 'Operations')}" placeholder="Inventory / Rent / Packaging / Ads / Utilities">${datalist('dl-pur-cat', suggestExpenseCategories())}</div>
      <div class="biz-field"><label>Status</label><select name="status">${['paid', 'received', 'ordered'].map(s => `<option value="${s}" ${(p?.status || 'paid') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Total Amount</label><input name="amount" type="number" min="0" value="${p?.amount ?? 0}"></div>
      <div class="biz-field"><label>Paid Amount</label><input name="paidAmount" type="number" min="0" value="${p?.paidAmount ?? 0}"></div>
      <div class="biz-field"><label>Payment Method</label><select name="paymentMethod">${Object.entries(PAY_LABELS).map(([k, v]) => `<option value="${k}" ${(p?.paymentMethod || 'cash') === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Restock Product (optional)</label><select name="restockProd"><option value="">— None —</option>${prods.map(x => `<option value="${x.id}" ${p?.items?.[0]?.productId === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Restock Qty</label><input name="restockQty" type="number" min="1" value="${p?.items?.[0]?.qty ?? 1}"></div>
      <div class="biz-field"><label>Unit Cost</label><input name="restockCost" type="number" min="0" value="${p?.items?.[0]?.unitCost ?? 0}"></div>
      <div class="biz-field full"><label>Notes</label><textarea name="notes">${esc(p?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizpursave">${icon('save')}Save</button>`)

  $('#bizpursup', m).onchange = e => {
    const s = sups.find(x => x.id === e.target.value)
    if (s) $('#bizpurf input[name="supplierName"]', m).value = s.name
  }
  $('#bizpursave', m).onclick = async () => {
    const fd = Object.fromEntries(new FormData($('#bizpurf', m)).entries())
    const items = []
    if (fd.type === 'restock' && fd.restockProd) {
      const pr = prods.find(x => x.id === fd.restockProd)
      const qty = Number(fd.restockQty) || 1
      const unitCost = Number(fd.restockCost) || (Number(fd.amount) / qty) || 0
      items.push({ productId: fd.restockProd, name: pr?.name || 'Item', qty, unitCost })
      if (!(Number(fd.amount) > 0)) fd.amount = qty * unitCost
    }
    delete fd.restockProd; delete fd.restockQty; delete fd.restockCost
    fd.items = items
    if (p) fd.id = p.id
    await run(api('/api/business/purchases', { method: 'POST', body: fd }), 'Saved')
    closeLayer()
    await B.reload()
  }
})

on('bizPurDel', async el => {
  if (!await confirmBox('Delete record?', 'Remove this purchase/expense?')) return
  await run(api(`/api/business/purchases/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizSupEdit', el => {
  const s = el.dataset.id ? B.data.suppliers.find(x => x.id === el.dataset.id) : null
  const m = modal(s ? 'Edit Supplier' : 'Add Supplier', `
    <form class="biz-form" id="bizsupf">
      <div class="biz-field"><label>Supplier Name</label><input name="name" value="${esc(s?.name || '')}" required></div>
      <div class="biz-field"><label>Phone</label><input name="phone" value="${esc(s?.phone || '')}"></div>
      <div class="biz-field"><label>Email</label><input name="email" value="${esc(s?.email || '')}"></div>
      <div class="biz-field"><label>Category</label><input name="category" list="dl-sup-cat" value="${esc(s?.category || '')}" placeholder="Electronics / Packaging / Wholesale">${datalist('dl-sup-cat', suggestProdCategories())}</div>
      <div class="biz-field full"><label>Address</label><input name="address" value="${esc(s?.address || '')}"></div>
      <div class="biz-field full"><label>Notes</label><textarea name="notes">${esc(s?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizsupsave">${icon('save')}Save</button>`)
  $('#bizsupsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizsupf', m)).entries())
    if (s) body.id = s.id
    await run(api('/api/business/suppliers', { method: 'POST', body }), 'Supplier saved')
    closeLayer()
    await B.reload()
  }
})

on('bizSupDel', async el => {
  if (!await confirmBox('Delete supplier?', 'Remove this supplier?')) return
  await run(api(`/api/business/suppliers/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})
