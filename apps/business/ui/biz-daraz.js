import { icon } from '../../shell/ui/icons.js'
import { $, esc, safeHref, api, ago, run, modal, closeLayer, confirmBox, toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { B, money, statusPill } from './biz-shared.js'

const darazCache = { status: null, orders: null, products: null, finance: null }

export async function renderDarazConnectCard(container) {
  container.innerHTML = `<div class="small muted">Loading Daraz Open Platform status…</div>`
  let st = null
  try {
    st = await api('/api/business/daraz/status')
    darazCache.status = st
  } catch (e) {
    container.innerHTML = `<div class="small" style="color:var(--bad)">${esc(e.message)}</div>`
    return
  }

  const expiryText = st.tokenExpiresAt
    ? (st.tokenExpired ? 'Token expired' : `Expires ${new Date(st.tokenExpiresAt).toLocaleDateString()}`)
    : (st.hasToken ? 'Token saved' : 'Not authorized yet')

  container.innerHTML = `
    <div class="biz-wiz-head">
      <span class="biz-wiz-num" style="background:#f85606;color:#fff">${icon('daraz')}</span>
      <div class="col" style="flex:1;min-width:0">
        <b>Daraz Open Platform (OAuth 2.0 + REST)</b>
        <span class="small muted">${st.connected
          ? `Connected as <b>${esc(st.seller?.name || st.account || st.accountId || 'Daraz Seller')}</b> · ${esc(expiryText)}`
          : 'Create an app at open.daraz.com, enter App Key + Secret, then authorize your store.'}</span>
      </div>
      <a class="btn sm" href="https://open.daraz.com/app/index.htm" target="_blank" rel="noopener">${icon('external')}Open Console</a>
    </div>

    <form class="biz-form" id="drzcfgf" style="margin-top:10px">
      <div class="biz-field">
        <label>Marketplace Region</label>
        <select name="region">
          ${(st.regions || []).map(r => `<option value="${esc(r.id)}" ${r.id === st.region ? 'selected' : ''}>${esc(r.label)}</option>`).join('')}
        </select>
      </div>
      <div class="biz-field">
        <label>App Key (Client ID)</label>
        <input name="appKey" value="${esc(st.appKey)}" placeholder="e.g. 501234" autocomplete="off">
      </div>
      <div class="biz-field">
        <label>App Secret${st.hasSecret ? ' (saved)' : ''}</label>
        <input name="appSecret" type="password" placeholder="${st.hasSecret ? '•••••••• (leave blank to keep)' : 'Paste Daraz App Secret'}" autocomplete="off">
      </div>
      <div class="biz-field">
        <label>Direct Access Token (optional)</label>
        <input name="accessToken" type="password" placeholder="${st.hasToken ? '•••••••• (saved)' : 'Optional if using OAuth below'}" autocomplete="off">
      </div>
      <div class="biz-field full">
        <label>OAuth Callback URL (must be https:// · paste same URL in Daraz App Console)</label>
        <div class="row" style="gap:6px">
          <input name="redirectUri" id="drzcbinput" value="${esc(st.callbackUrl)}" placeholder="https://yourdomain.com/api/business/daraz/callback" class="mono" style="flex:1;font-size:12px">
          <button type="button" class="btn sm" id="drzcopycb">${icon('copy')}Copy</button>
        </div>
        <span class="small muted" style="margin-top:4px;display:block">Daraz requires <span class="mono">https://</span>. Use your HTTPS domain/tunnel, or any <span class="mono">https://</span> URL you own (e.g. your website) and paste the redirected URL with <span class="mono">?code=</span> below.</span>
      </div>
    </form>

    <div class="row" style="gap:8px;margin-top:10px;flex-wrap:wrap">
      <button type="button" class="btn sm primary" id="drzsave">${icon('save')}Save Credentials</button>
      ${st.oauthUrl ? `<a class="btn sm" id="drzauthbtn" href="${esc(st.oauthUrl)}" target="_blank" rel="noopener">${icon('plug')}Authorize on Daraz</a>` : ''}
      ${st.hasToken ? `<button type="button" class="btn sm" id="drzsyncbtn">${icon('refresh')}Sync Store</button>` : ''}
      ${st.hasToken ? `<button type="button" class="btn sm" id="drzrefbtn">${icon('zap')}Refresh Token</button>` : ''}
      ${st.hasToken ? `<button type="button" class="btn sm danger" id="drzdiscbtn">${icon('x')}Disconnect</button>` : ''}
    </div>

    ${st.configured ? `
      <div class="row" style="gap:6px;margin-top:10px;flex-wrap:wrap">
        <input id="drzcodein" class="input" style="flex:1;min-width:180px;height:30px;font-size:12px" placeholder="Paste full redirected URL (?code=...) or auth code…" autocomplete="off">
        <button type="button" class="btn sm" id="drzcodego">${icon('check')}Exchange Code</button>
      </div>` : ''}

    <div class="small muted" id="drzmsg" style="margin-top:8px">
      ${st.lastSyncAt ? `Last synced ${ago(st.lastSyncAt)}${st.lastSyncSummary ? ` · ${st.lastSyncSummary.productsTotal} products · ${st.lastSyncSummary.ordersTotal} orders` : ''}` : `Gateway: ${esc(st.apiBase)}`}
    </div>`

  const msgEl = $('#drzmsg', container)
  const setMsg = (txt, col = '') => { msgEl.textContent = txt; msgEl.style.color = col }

  $('#drzcopycb', container).onclick = async () => {
    try {
      await navigator.clipboard.writeText($('#drzcbinput', container).value.trim() || st.callbackUrl)
      toast('Callback URL copied')
    } catch {
      toast('Copy failed', 'bad')
    }
  }

  $('#drzsave', container).onclick = async () => {
    const fd = Object.fromEntries(new FormData($('#drzcfgf', container)).entries())
    setMsg('Saving Daraz credentials…')
    try {
      const out = await run(api('/api/business/daraz/config', { method: 'POST', body: fd }), 'Daraz credentials saved')
      if (out.verifyMsg) setMsg(out.verifyMsg, out.verified ? 'var(--good)' : 'var(--warn)')
      await B.reload()
      await renderDarazConnectCard(container)
    } catch (e) {
      setMsg(e.message, 'var(--bad)')
    }
  }

  $('#drzcodego', container)?.addEventListener('click', async () => {
    const code = $('#drzcodein', container).value.trim()
    if (!code) return setMsg('Paste the authorization code from Daraz redirect URL', 'var(--warn)')
    setMsg('Exchanging code for Daraz access token…')
    try {
      const out = await run(api('/api/business/daraz/exchange', { method: 'POST', body: { code } }), 'Daraz authorized')
      setMsg(out.verifyMsg || 'Daraz connected', out.verified ? 'var(--good)' : 'var(--warn)')
      await B.reload()
      await renderDarazConnectCard(container)
    } catch (e) {
      setMsg(e.message, 'var(--bad)')
    }
  })

  $('#drzauthbtn', container)?.addEventListener('click', () => run(api('/api/business/daraz/authorize', { method: 'POST' })).catch(() => {}))

  $('#drzsyncbtn', container)?.addEventListener('click', async () => {
    const btn = $('#drzsyncbtn', container)
    btn.disabled = true
    setMsg('Syncing Seller, Products, Orders & Payouts from Daraz…')
    try {
      const res = await run(api('/api/business/daraz/sync', { method: 'POST', body: { days: B.days === 'all' ? 90 : B.days } }), 'Daraz store synced')
      const s = res.summary || {}
      setMsg(`Synced · ${s.productsTotal || 0} products (${s.importedProducts || 0} new) · ${s.ordersTotal || 0} orders (${s.importedOrders || 0} new)`, 'var(--good)')
      await B.reload()
    } catch (e) {
      setMsg(e.message, 'var(--bad)')
    } finally {
      btn.disabled = false
    }
  })

  $('#drzrefbtn', container)?.addEventListener('click', async () => {
    setMsg('Refreshing Daraz token…')
    try {
      await run(api('/api/business/daraz/refresh', { method: 'POST', body: {} }), 'Daraz token refreshed')
      await renderDarazConnectCard(container)
    } catch (e) {
      setMsg(e.message, 'var(--bad)')
    }
  })

  $('#drzdiscbtn', container)?.addEventListener('click', async () => {
    await run(api('/api/business/daraz/disconnect', { method: 'POST', body: {} }), 'Daraz disconnected')
    await B.reload()
    await renderDarazConnectCard(container)
  })
}

export async function loadDarazLiveTab(el, tab) {
  el.innerHTML = `<div class="card"><div class="small muted">Loading live Daraz ${esc(tab)}…</div></div>`
  let st = null
  try {
    st = await api('/api/business/daraz/status')
    darazCache.status = st
  } catch (e) {
    el.innerHTML = `<div class="card"><div class="small" style="color:var(--bad)">${esc(e.message)}</div></div>`
    return
  }

  if (!st.connected) {
    el.innerHTML = `<div class="card">
      <h3>${icon('daraz')}Connect Daraz Open Platform</h3>
      <div class="small muted" style="margin-bottom:10px">Authorize your Daraz Seller account via OAuth to view live orders, products, and payout statements here.</div>
      <div class="row" style="gap:8px;flex-wrap:wrap">
        <button class="btn sm primary" data-act="bizChGuide" data-id="daraz">${icon('plug')}Setup Daraz API</button>
      </div>
    </div>`
    return
  }

  const days = B.days === 'all' ? 90 : B.days

  if (tab === 'orders') {
    const orderSt = B.sub.drzOrderSt || 'all'
    try {
      const data = await api(`/api/business/daraz/orders?days=${days}&status=${encodeURIComponent(orderSt === 'all' ? '' : orderSt)}&limit=50`)
      darazCache.orders = data
      const statuses = ['all', 'pending', 'packed', 'ready_to_ship', 'shipped', 'delivered', 'canceled']
      el.innerHTML = `
        <div class="biz-bar">
          <div class="chips">${statuses.map(s => `<button class="chip ${orderSt === s ? 'on' : ''}" data-act="bizDrzOrderSt" data-st="${s}">${s === 'all' ? 'All' : s.replace(/_/g, ' ')}</button>`).join('')}</div>
          <div class="sp"></div>
          <button class="btn sm primary" data-act="bizDrzSync">${icon('refresh')}Sync to Sales</button>
        </div>
        <div class="card">
          <h3>${icon('cart')}Live Daraz Orders (${data.orders.length}/${data.count})</h3>
          ${data.orders.length ? `<div class="list">${data.orders.map(o => {
            const stLow = String(o.status || '').toLowerCase()
            const itemIds = o.items.map(it => it.orderItemId).filter(Boolean).join(',')
            const pkgIds = [...new Set(o.items.map(it => it.packageId).filter(Boolean))].join(',')
            const canPack = stLow === 'pending' && itemIds
            const canRts = (stLow === 'packed' || stLow === 'repacked') && pkgIds
            const canAwb = Boolean(pkgIds)
            const canCancel = (stLow === 'pending' || stLow === 'packed') && itemIds
            return `<div class="item" style="cursor:default;flex-wrap:wrap;gap:6px">
              <div class="col" style="flex:1;min-width:180px">
                <b class="ellipsis">#${esc(o.orderNumber)} · ${esc(o.customerName)}</b>
                <span class="small muted ellipsis">${esc(String(o.createdAt).slice(0, 16))} · ${o.itemsCount} item${o.itemsCount === 1 ? '' : 's'}${o.city ? ` · ${esc(o.city)}` : ''} · ${esc(o.paymentMethod || 'Daraz')}</span>
              </div>
              <b class="mono">${money(o.price)}</b>
              ${statusPill(o.status)}
              <div class="row" style="gap:4px;flex:none">
                ${canPack ? `<button class="btn sm primary" data-act="bizDrzPack" data-oid="${esc(o.orderId)}" data-items="${esc(itemIds)}" title="Pack order on Daraz">${icon('box')}Pack</button>` : ''}
                ${canAwb ? `<button class="btn sm" data-act="bizDrzAwb" data-pkgs="${esc(pkgIds)}" title="Print Daraz AWB / Shipping Label">${icon('printer')}AWB</button>` : ''}
                ${canRts ? `<button class="btn sm primary" data-act="bizDrzRts" data-pkgs="${esc(pkgIds)}" title="Mark Ready to Ship on Daraz">${icon('truck')}RTS</button>` : ''}
                ${canCancel ? `<button class="btn sm icon danger" data-act="bizDrzCancel" data-oid="${esc(o.orderId)}" data-num="${esc(o.orderNumber)}" data-items="${esc(itemIds)}" title="Cancel order on Daraz">${icon('x')}</button>` : ''}
              </div>
            </div>`
          }).join('')}</div>` : `<div class="biz-empty-sm"><span>No Daraz orders found for this filter.</span></div>`}
        </div>`
    } catch (e) {
      el.innerHTML = `<div class="card"><div class="small" style="color:var(--bad)">${esc(e.message)}</div></div>`
    }
    return
  }

  if (tab === 'products') {
    const filter = B.sub.drzProdFilter || 'all'
    try {
      const data = await api(`/api/business/daraz/products?filter=${encodeURIComponent(filter)}&limit=50`)
      darazCache.products = data
      const filters = ['all', 'live', 'inactive', 'sold-out', 'pending', 'rejected']
      el.innerHTML = `
        <div class="biz-bar">
          <div class="chips">${filters.map(f => `<button class="chip ${filter === f ? 'on' : ''}" data-act="bizDrzProdFilter" data-f="${f}">${f}</button>`).join('')}</div>
          <div class="sp"></div>
          <button class="btn sm primary" data-act="bizDrzProdNew">${icon('plus')}Create</button>
          <button class="btn sm" data-act="bizDrzSync">${icon('refresh')}Sync</button>
        </div>
        <div class="card">
          <h3>${icon('box')}Live Daraz Products (${data.products.length}/${data.total})</h3>
          ${data.products.length ? `<div class="list">${data.products.map(p => `<div class="item" style="cursor:default;flex-wrap:wrap;gap:6px">
            <div class="col" style="flex:1;min-width:180px">
              <b class="ellipsis">${esc(p.name)}</b>
              <span class="small muted mono ellipsis">${esc(p.sku || p.itemId)} · ${p.skus.length} SKU${p.skus.length === 1 ? '' : 's'} · ${esc(p.status)}</span>
            </div>
            <span class="biz-pill ${p.stock <= 5 ? 'bad' : 'ok'}">${p.stock} stk</span>
            <b class="mono">${money(p.price)}</b>
            <div class="row" style="gap:4px;flex:none">
              <button class="btn sm" data-act="bizDrzPriceQty" data-id="${esc(p.itemId)}" title="Update price & stock on Daraz">${icon('coins')}Price/Qty</button>
              <button class="btn sm icon" data-act="bizDrzProdEdit" data-id="${esc(p.itemId)}" title="Edit product on Daraz">${icon('pencil')}</button>
              <button class="btn sm icon danger" data-act="bizDrzProdDeact" data-id="${esc(p.itemId)}" data-name="${esc(p.name)}" title="Deactivate on Daraz">${icon('power')}</button>
              ${safeHref(p.url) ? `<a class="btn sm icon" href="${esc(safeHref(p.url))}" target="_blank" rel="noopener" title="View on Daraz">${icon('external')}</a>` : ''}
            </div>
          </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No Daraz products found.</span></div>`}
        </div>`
    } catch (e) {
      el.innerHTML = `<div class="card"><div class="small" style="color:var(--bad)">${esc(e.message)}</div></div>`
    }
    return
  }

  if (tab === 'payouts') {
    try {
      const data = await api(`/api/business/daraz/finance?days=${days}`)
      darazCache.finance = data
      const pending = data.payouts.filter(p => !p.paid).reduce((a, p) => a + p.payout, 0)
      const paidTotal = data.payouts.filter(p => p.paid).reduce((a, p) => a + p.payout, 0)
      el.innerHTML = `
        <div class="biz-kpis cols-3">
          <div class="biz-kpi good"><div class="k">${icon('check')}Paid Out</div><div class="v">${money(paidTotal)}</div><div class="s">Last ${days}d</div></div>
          <div class="biz-kpi ${pending > 0 ? 'warn' : ''}"><div class="k">${icon('coins')}Pending Payout</div><div class="v">${money(pending)}</div><div class="s">Open statements</div></div>
          <div class="biz-kpi"><div class="k">${icon('receipt')}Transactions</div><div class="v">${data.transactions.length}</div><div class="s">Fee & order ledger</div></div>
        </div>
        <div class="card">
          <h3>${icon('dollar')}Payout Statements (${data.payouts.length})</h3>
          ${data.payouts.length ? `<div class="list">${data.payouts.map(p => `<div class="item" style="cursor:default">
            <div class="col" style="flex:1;min-width:0">
              <b class="ellipsis mono">${esc(p.statementNumber || 'Statement')}</b>
              <span class="small muted">${esc(String(p.createdAt).slice(0, 10))} · Rev ${money(p.itemRevenue)} · Fees ${money(p.feesTotal)}</span>
            </div>
            <b class="mono">${money(p.payout)}</b>
            <span class="biz-pill ${p.paid ? 'ok' : 'warn'}">${p.paid ? 'Paid' : 'Pending'}</span>
          </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No payout statements in the last ${days} days.</span></div>`}
        </div>
        ${data.transactions.length ? `<div class="card">
          <h3>${icon('list')}Recent Transactions (${data.transactions.length})</h3>
          <div class="list">${data.transactions.slice(0, 20).map(t => `<div class="item" style="cursor:default">
            <div class="col" style="flex:1;min-width:0">
              <b class="ellipsis">${esc(t.feeName || t.type || 'Transaction')}${t.orderNo ? ` · #${esc(t.orderNo)}` : ''}</b>
              <span class="small muted">${esc(String(t.date).slice(0, 10))} ${t.details ? `· ${esc(t.details)}` : ''}</span>
            </div>
            <b class="mono" style="color:${t.amount >= 0 ? 'var(--good)' : 'var(--bad)'}">${money(t.amount)}</b>
          </div>`).join('')}</div>
        </div>` : ''}`
    } catch (e) {
      el.innerHTML = `<div class="card"><div class="small" style="color:var(--bad)">${esc(e.message)}</div></div>`
    }
    return
  }

  if (tab === 'chat') {
    try {
      const data = await api(`/api/business/daraz/im/sessions?days=${days}&pageSize=20`)
      const sessions = data.sessions || []
      const activeSid = B.sub.drzImSid || sessions[0]?.sessionId || ''
      el.innerHTML = `
        <div class="card">
          <h3>${icon('headphones')}Buyer Chat Sessions (${sessions.length})</h3>
          ${sessions.length ? `<div class="list">${sessions.map(s => `<div class="item ${s.sessionId === activeSid ? 'on' : ''}" data-act="bizDrzImOpen" data-sid="${esc(s.sessionId)}" data-last="${esc(s.lastMessageId)}">
            <div class="col" style="flex:1;min-width:0">
              <b class="ellipsis">${esc(s.title)}</b>
              <span class="small muted ellipsis">${esc(s.summary || 'Tap to view messages')}</span>
            </div>
            ${s.unreadCount ? `<span class="biz-pill bad">${s.unreadCount}</span>` : ''}
            <span class="small muted">${s.lastMessageTime ? ago(s.lastMessageTime) : ''}</span>
          </div>`).join('')}</div>` : `<div class="biz-empty-sm"><span>No buyer chat sessions in the last ${days} days.</span></div>`}
        </div>
        ${activeSid ? `<div class="card" id="drzimthread"><div class="small muted">Loading messages…</div></div>` : ''}`

      if (activeSid) {
        const box = $('#drzimthread', el)
        const mRes = await api(`/api/business/daraz/im/messages?sessionId=${encodeURIComponent(activeSid)}&days=${days}&pageSize=20`).catch(e => ({ error: e.message }))
        if (mRes.error) {
          box.innerHTML = `<div class="small" style="color:var(--bad)">${esc(mRes.error)}</div>`
        } else {
          const msgs = mRes.messages || []
          const cur = sessions.find(s => s.sessionId === activeSid)
          box.innerHTML = `
            <h3>${icon('send')}Thread · ${esc(cur?.title || activeSid)}</h3>
            <div class="col" style="gap:6px;max-height:280px;overflow:auto;margin-bottom:10px">
              ${msgs.length ? msgs.map(m => `<div class="card" style="padding:8px 10px;border-left:3px solid ${m.fromAccountType === 2 ? 'var(--accent)' : 'var(--line)'}">
                <div class="row" style="gap:6px;margin-bottom:2px">
                  <b class="small">${m.fromAccountType === 2 ? 'You (Seller)' : 'Buyer'}</b>
                  <span class="small muted">${m.sendTime ? ago(m.sendTime) : ''}</span>
                </div>
                <div class="small" style="white-space:pre-wrap">${esc(m.text || (m.imgUrl ? '[Image]' : '[Attachment]'))}</div>
              </div>`).join('') : '<div class="small muted">No messages yet.</div>'}
            </div>
            <form class="row" id="drzimform" style="gap:6px">
              <input name="txt" class="input" style="flex:1" placeholder="Reply to buyer on Daraz…" required autocomplete="off">
              <button type="submit" class="btn sm primary">${icon('send')}Send</button>
            </form>`
          $('#drzimform', box).onsubmit = async ev => {
            ev.preventDefault()
            const txt = new FormData(ev.target).get('txt')?.toString().trim()
            if (!txt) return
            await run(api('/api/business/daraz/im/send', { method: 'POST', body: { sessionId: activeSid, txt } }), 'Reply sent on Daraz')
            loadDarazLiveTab(el, 'chat')
          }
        }
      }
    } catch (e) {
      el.innerHTML = `<div class="card"><div class="small" style="color:var(--bad)">${esc(e.message)}</div></div>`
    }
    return
  }

  if (tab === 'reviews') {
    const prods = darazCache.products?.products || B.data.products.filter(p => p.darazItemId).map(p => ({ itemId: p.darazItemId, name: p.name }))
    const activeItemId = B.sub.drzRevItem || prods[0]?.itemId || ''
    el.innerHTML = `
      <div class="card">
        <h3>${icon('sparkles')}Product Reviews</h3>
        <form class="row" id="drzrevf" style="gap:6px;flex-wrap:wrap;margin-bottom:10px">
          ${prods.length ? `<select id="drzrevsel" style="flex:1;min-width:160px">
            ${prods.map(p => `<option value="${esc(p.itemId)}" ${String(p.itemId) === String(activeItemId) ? 'selected' : ''}>${esc(p.name)} (#${esc(p.itemId)})</option>`).join('')}
          </select>` : ''}
          <input id="drzrevid" class="input mono" style="width:150px" value="${esc(activeItemId)}" placeholder="Daraz Item ID">
          <button type="submit" class="btn sm primary">${icon('search')}Load</button>
        </form>
        <div id="drzrevlist"><div class="small muted">${activeItemId ? 'Loading reviews…' : 'Enter a Daraz Item ID (or open Products tab first) to load reviews.'}</div></div>
      </div>`

    const loadRevList = async iid => {
      const box = $('#drzrevlist', el)
      if (!iid) return
      box.innerHTML = '<div class="small muted">Loading reviews…</div>'
      try {
        const r = await api(`/api/business/daraz/reviews?itemId=${encodeURIComponent(iid)}&days=${Math.max(days, 90)}`)
        const list = r.reviews || []
        box.innerHTML = list.length ? `<div class="list">${list.map(rv => `<div class="item" style="cursor:default;flex-direction:column;align-items:stretch;gap:6px">
          <div class="row" style="gap:6px">
            <span class="stars" title="${Number(rv.productRating) || 0}/5">${[1, 2, 3, 4, 5].map(n => icon('star', n <= rv.productRating ? 'on' : '')).join('')}</span>
            <span class="small muted">${rv.createTime ? ago(rv.createTime) : ''} ${rv.orderId ? `· Order #${esc(rv.orderId)}` : ''}</span>
            <span class="sp"></span>
            ${rv.canReply ? `<button class="btn sm" data-act="bizDrzRevReply" data-id="${esc(rv.id)}">${icon('send')}Reply</button>` : '<span class="biz-pill ok">Replied</span>'}
          </div>
          <div class="small">${esc(rv.reviewContent || '(No review text)')}</div>
          ${rv.sellerReply ? `<div class="small muted" style="border-left:2px solid var(--accent);padding-left:8px"><b>Your reply:</b> ${esc(rv.sellerReply)}</div>` : ''}
        </div>`).join('')}</div>` : '<div class="biz-empty-sm"><span>No reviews found for this item.</span></div>'
      } catch (e) {
        box.innerHTML = `<div class="small" style="color:var(--bad)">${esc(e.message)}</div>`
      }
    }

    $('#drzrevsel', el)?.addEventListener('change', e => {
      B.sub.drzRevItem = e.target.value
      $('#drzrevid', el).value = e.target.value
      loadRevList(e.target.value)
    })
    $('#drzrevf', el).onsubmit = ev => {
      ev.preventDefault()
      const iid = $('#drzrevid', el).value.trim()
      B.sub.drzRevItem = iid
      loadRevList(iid)
    }
    if (activeItemId) loadRevList(activeItemId)
    return
  }

  if (tab === 'promos') {
    try {
      const data = await api('/api/business/daraz/promotions')
      const vouchers = data.vouchers || []
      const freeShippings = data.freeShippings || []
      const flexiCombos = data.flexiCombos || []
      const isLive = st => ['ONGOING', 'NOT_START', 'ACTIVE'].includes(String(st || '').toUpperCase())
      el.innerHTML = `
        <div class="biz-bar">
          <span class="small muted">${vouchers.length} vouchers · ${freeShippings.length} free shipping · ${flexiCombos.length} flexi combos</span>
          <div class="sp"></div>
          <button class="btn sm primary" data-act="bizDrzVoucherNew">${icon('plus')}Create Voucher</button>
        </div>
        <div class="card">
          <h3>${icon('megaphone')}Seller Vouchers (${vouchers.length})</h3>
          ${vouchers.length ? `<div class="list">${vouchers.map(v => {
            const on = isLive(v.status)
            const off = v.discountType === 'PERCENTAGE_DISCOUNT_OFF' ? `${v.pctOff}% off` : `${money(v.moneyOff)} off`
            return `<div class="item" style="cursor:default;flex-wrap:wrap;gap:6px">
              <div class="col" style="flex:1;min-width:160px">
                <b class="ellipsis">${esc(v.name)}</b>
                <span class="small muted">${esc(off)} · Min ${money(v.minSpend)} · ${v.redeemed}/${v.issued} used</span>
              </div>
              <span class="biz-pill ${on ? 'ok' : ''}">${esc(v.status || '—')}</span>
              <button class="btn sm" data-act="bizDrzPromoToggle" data-kind="voucher" data-id="${esc(v.id)}" data-vtype="${esc(v.voucherType)}" data-on="${on ? '0' : '1'}">${on ? 'Pause' : 'Activate'}</button>
            </div>`
          }).join('')}</div>` : '<div class="biz-empty-sm"><span>No seller vouchers yet.</span></div>'}
        </div>
        <div class="card">
          <h3>${icon('truck')}Free Shipping (${freeShippings.length})</h3>
          ${freeShippings.length ? `<div class="list">${freeShippings.map(f => {
            const on = isLive(f.status)
            return `<div class="item" style="cursor:default">
              <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(f.name)}</b><span class="small muted">${esc(f.apply || '')}</span></div>
              <span class="biz-pill ${on ? 'ok' : ''}">${esc(f.status || '—')}</span>
              <button class="btn sm" data-act="bizDrzPromoToggle" data-kind="freeshipping" data-id="${esc(f.id)}" data-on="${on ? '0' : '1'}">${on ? 'Pause' : 'Activate'}</button>
            </div>`
          }).join('')}</div>` : '<div class="biz-empty-sm"><span>No free shipping promos found.</span></div>'}
        </div>
        <div class="card">
          <h3>${icon('layers')}Flexi Combos (${flexiCombos.length})</h3>
          ${flexiCombos.length ? `<div class="list">${flexiCombos.map(c => {
            const on = isLive(c.status)
            return `<div class="item" style="cursor:default">
              <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(c.name)}</b><span class="small muted">${esc(c.apply || '')}</span></div>
              <span class="biz-pill ${on ? 'ok' : ''}">${esc(c.status || '—')}</span>
              <button class="btn sm" data-act="bizDrzPromoToggle" data-kind="flexicombo" data-id="${esc(c.id)}" data-on="${on ? '0' : '1'}">${on ? 'Pause' : 'Activate'}</button>
            </div>`
          }).join('')}</div>` : '<div class="biz-empty-sm"><span>No flexi combo promos found.</span></div>'}
        </div>`
    } catch (e) {
      el.innerHTML = `<div class="card"><div class="small" style="color:var(--bad)">${esc(e.message)}</div></div>`
    }
  }
}

on('bizDrzOrderSt', el => { B.sub.drzOrderSt = el.dataset.st; B.reload(true) })
on('bizDrzProdFilter', el => { B.sub.drzProdFilter = el.dataset.f; B.reload(true) })
on('bizDrzSync', async el => {
  el.disabled = true
  try {
    const res = await run(api('/api/business/daraz/sync', { method: 'POST', body: { days: B.days === 'all' ? 90 : B.days } }), 'Daraz store synced')
    if (res) await B.reload()
  } finally {
    el.disabled = false
  }
})

function findCachedProd(itemId) {
  return (darazCache.products?.products || []).find(p => String(p.itemId) === String(itemId))
}

on('bizDrzPriceQty', el => {
  const p = findCachedProd(el.dataset.id)
  if (!p) return
  const skus = p.skus?.length ? p.skus : [{ skuId: '', sellerSku: p.sku, price: p.regularPrice || p.price, specialPrice: p.price, quantity: p.stock }]
  const m = modal(`Update Price & Stock · ${p.name.slice(0, 40)}`, `
    <div class="small muted" style="margin-bottom:10px">Pushes directly to Daraz (<span class="mono">/product/price_quantity/update</span>) and updates matching local catalog SKU.</div>
    <form class="col" id="drzpqf" style="gap:10px">
      ${skus.map((s, i) => `<div class="card" style="padding:10px">
        <div class="small mono" style="margin-bottom:6px"><b>${esc(s.sellerSku || s.skuId || `SKU ${i + 1}`)}</b></div>
        <div class="biz-form">
          <div class="biz-field"><label>Regular Price</label><input name="price_${i}" type="number" step="any" min="0" value="${s.price ?? ''}" required></div>
          <div class="biz-field"><label>Sale Price (optional)</label><input name="sale_${i}" type="number" step="any" min="0" value="${s.specialPrice && s.specialPrice !== s.price ? s.specialPrice : ''}"></div>
          <div class="biz-field"><label>Stock Qty</label><input name="qty_${i}" type="number" min="0" step="1" value="${s.quantity ?? 0}" required></div>
        </div>
      </div>`).join('')}
    </form>`, `<button class="btn primary" id="drzpqsave">${icon('save')}Push to Daraz</button>`)

  $('#drzpqsave', m).onclick = async () => {
    const fd = new FormData($('#drzpqf', m))
    const payloadSkus = skus.map((s, i) => ({
      itemId: p.itemId,
      skuId: s.skuId,
      sellerSku: s.sellerSku,
      price: fd.get(`price_${i}`),
      ...(fd.get(`sale_${i}`) ? { salePrice: fd.get(`sale_${i}`) } : {}),
      quantity: fd.get(`qty_${i}`)
    }))
    await run(api('/api/business/daraz/products/price-qty', { method: 'POST', body: { skus: payloadSkus } }), 'Daraz price & stock updated')
    closeLayer()
    await B.reload()
  }
})

on('bizDrzProdNew', () => {
  const m = modal('Create Product on Daraz', `
    <form class="biz-form" id="drznewf">
      <div class="biz-field full">
        <label>Search Daraz Category</label>
        <div class="row" style="gap:6px">
          <input id="drzcatq" placeholder="Type category keyword (e.g. Electronics, Charger, Shirt)…" style="flex:1">
          <button type="button" class="btn sm" id="drzcatgo">${icon('search')}Find</button>
        </div>
        <select name="primaryCategory" id="drzcatsel" style="margin-top:6px" required>
          <option value="">Search & select a Daraz leaf category…</option>
        </select>
      </div>
      <div class="biz-field full"><label>Product Title</label><input name="name" required placeholder="Clear, keyword-rich Daraz title"></div>
      <div class="biz-field"><label>Brand</label><input name="brand" value="No Brand" required placeholder="No Brand or registered brand"></div>
      <div class="biz-field"><label>Seller SKU</label><input name="sellerSku" placeholder="Auto-generated if blank"></div>
      <div class="biz-field"><label>Regular Price</label><input name="price" type="number" step="any" min="1" required></div>
      <div class="biz-field"><label>Special Price (optional)</label><input name="specialPrice" type="number" step="any" min="0"></div>
      <div class="biz-field"><label>Stock Quantity</label><input name="quantity" type="number" min="0" value="10" required></div>
      <div class="biz-field"><label>Package Weight (kg)</label><input name="packageWeight" type="number" step="0.01" min="0.01" value="0.5" required></div>
      <div class="biz-field"><label>Length / Width / Height (cm)</label><div class="row" style="gap:4px">
        <input name="packageLength" type="number" min="1" value="15" style="width:33%">
        <input name="packageWidth" type="number" min="1" value="10" style="width:33%">
        <input name="packageHeight" type="number" min="1" value="5" style="width:33%">
      </div></div>
      <div class="biz-field full">
        <label>Product Image URL (will auto-migrate to Daraz CDN if external)</label>
        <div class="row" style="gap:6px">
          <input name="image" id="drzimgin" placeholder="https://..." style="flex:1">
          <button type="button" class="btn sm" id="drzimgmig">${icon('upload')}Migrate</button>
        </div>
      </div>
      <div class="biz-field full"><label>Short Description</label><textarea name="shortDescription" rows="2" placeholder="Bullet highlights…"></textarea></div>
      <div class="biz-field full"><label>Full Description</label><textarea name="description" rows="3" placeholder="Detailed specs & warranty…"></textarea></div>
      <div class="biz-field full" id="drzreqattrs"></div>
    </form>`, `<button class="btn primary" id="drznewsave">${icon('plus')}Publish to Daraz</button>`)

  const loadCats = async () => {
    const q = $('#drzcatq', m).value.trim()
    const sel = $('#drzcatsel', m)
    sel.innerHTML = '<option value="">Loading categories…</option>'
    try {
      const r = await api(`/api/business/daraz/categories?q=${encodeURIComponent(q)}`)
      sel.innerHTML = r.categories.length
        ? r.categories.map(c => `<option value="${esc(c.id)}">${esc(c.path)} (#${esc(c.id)})</option>`).join('')
        : '<option value="">No matching categories found</option>'
      if (r.categories.length) loadReqAttrs(r.categories[0].id)
    } catch (e) {
      sel.innerHTML = `<option value="">${esc(e.message)}</option>`
    }
  }

  const loadReqAttrs = async cid => {
    const box = $('#drzreqattrs', m)
    if (!cid) { box.innerHTML = ''; return }
    box.innerHTML = '<span class="small muted">Loading required category attributes…</span>'
    try {
      const r = await api(`/api/business/daraz/category-attrs?id=${encodeURIComponent(cid)}`)
      const skip = new Set(['name', 'brand', 'short_description', 'description', 'SellerSku', 'price', 'special_price', 'quantity', 'package_weight', 'package_length', 'package_width', 'package_height'])
      const req = (r.attributes || []).filter(a => a.required && a.attributeType === 'normal' && !skip.has(a.name))
      box.innerHTML = req.length ? `<div class="small muted" style="margin-bottom:6px"><b>Required Category Attributes</b></div>
        <div class="biz-form">${req.map(a => `<div class="biz-field"><label>${esc(a.label)} *</label>${a.options?.length
          ? `<select data-drz-attr="${esc(a.name)}" required>${a.options.map(o => `<option value="${esc(o)}">${esc(o)}</option>`).join('')}</select>`
          : `<input data-drz-attr="${esc(a.name)}" required>`}</div>`).join('')}</div>` : ''
    } catch {
      box.innerHTML = ''
    }
  }

  $('#drzcatgo', m).onclick = loadCats
  $('#drzcatsel', m).onchange = e => loadReqAttrs(e.target.value)
  $('#drzimgmig', m).onclick = async () => {
    const inp = $('#drzimgin', m)
    const u = inp.value.trim()
    if (!u) return toast('Enter an image URL first', 'warn')
    const r = await run(api('/api/business/daraz/image/migrate', { method: 'POST', body: { url: u } }), 'Image migrated to Daraz CDN')
    if (r?.url) inp.value = r.url
  }

  $('#drznewsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#drznewf', m)).entries())
    const attributes = {}
    m.querySelectorAll('[data-drz-attr]').forEach(inp => {
      if (inp.value) attributes[inp.dataset.drzAttr] = inp.value
    })
    body.attributes = attributes
    await run(api('/api/business/daraz/products/create', { method: 'POST', body }), 'Product created on Daraz')
    closeLayer()
    await B.reload()
  }
})

on('bizDrzProdEdit', el => {
  const p = findCachedProd(el.dataset.id)
  if (!p) return
  const m = modal(`Edit Daraz Product`, `
    <form class="biz-form" id="drzedf">
      <div class="biz-field full"><label>Product Title</label><input name="name" value="${esc(p.name)}" required></div>
      <div class="biz-field full"><label>Brand</label><input name="brand" value="${esc(p.brand || '')}"></div>
      <div class="biz-field full"><label>Short Description (leave blank to keep)</label><textarea name="shortDescription" rows="2"></textarea></div>
      <div class="biz-field full"><label>Full Description (leave blank to keep)</label><textarea name="description" rows="3"></textarea></div>
    </form>`, `<button class="btn primary" id="drzedsave">${icon('save')}Update on Daraz</button>`)

  $('#drzedsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#drzedf', m)).entries())
    body.itemId = p.itemId
    body.skus = []
    await run(api('/api/business/daraz/products/update', { method: 'POST', body }), 'Product updated on Daraz')
    closeLayer()
    await B.reload()
  }
})

on('bizDrzProdDeact', async el => {
  if (!await confirmBox('Deactivate Daraz Product?', `Deactivate "${el.dataset.name}" on Daraz? You can re-activate it later in Seller Center.`)) return
  await run(api('/api/business/daraz/products/deactivate', { method: 'POST', body: { itemId: el.dataset.id } }), 'Product deactivated on Daraz')
  await B.reload()
})

on('bizDrzPack', async el => {
  const orderId = el.dataset.oid
  const orderItemIds = (el.dataset.items || '').split(',').filter(Boolean)
  el.disabled = true
  try {
    await run(api('/api/business/daraz/orders/pack', { method: 'POST', body: { orderId, orderItemIds } }), 'Order packed on Daraz')
    await B.reload()
  } finally {
    el.disabled = false
  }
})

on('bizDrzAwb', async el => {
  const packageIds = (el.dataset.pkgs || '').split(',').filter(Boolean)
  el.disabled = true
  try {
    const res = await run(api('/api/business/daraz/orders/document', { method: 'POST', body: { packageIds, docType: 'PDF' } }))
    if (res?.pdfUrl) {
      window.open(res.pdfUrl, '_blank', 'noopener')
      toast('Opened Daraz AWB label')
    } else {
      toast('Daraz returned no PDF URL for this package', 'warn')
    }
  } finally {
    el.disabled = false
  }
})

on('bizDrzRts', async el => {
  const packageIds = (el.dataset.pkgs || '').split(',').filter(Boolean)
  if (!await confirmBox('Mark Ready to Ship?', 'Mark this Daraz package as Ready to Ship (RTS) for courier handover?')) return
  el.disabled = true
  try {
    await run(api('/api/business/daraz/orders/rts', { method: 'POST', body: { packageIds } }), 'Marked Ready to Ship')
    await B.reload()
  } finally {
    el.disabled = false
  }
})

on('bizDrzCancel', async el => {
  const orderId = el.dataset.oid
  const orderNum = el.dataset.num || orderId
  const orderItemIds = (el.dataset.items || '').split(',').filter(Boolean)
  const val = await run(api('/api/business/daraz/orders/cancel/validate', { method: 'POST', body: { orderId, orderItemIds } })).catch(() => null)
  if (!val) return
  if (!val.reasons?.length) return toast('This Daraz order cannot be canceled via API', 'warn')
  const m = modal(`Cancel Daraz Order #${orderNum}`, `
    ${val.tipContent ? `<div class="small muted" style="margin-bottom:10px">${esc(val.tipContent)}</div>` : ''}
    <form class="biz-form" id="drzcalf">
      <div class="biz-field full">
        <label>Cancellation Reason</label>
        <select name="reasonId" required>
          ${val.reasons.map(r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}
        </select>
      </div>
    </form>`, `<button class="btn danger" id="drzcalgo">${icon('x')}Confirm Cancel</button>`)

  $('#drzcalgo', m).onclick = async () => {
    const reasonId = new FormData($('#drzcalf', m)).get('reasonId')
    await run(api('/api/business/daraz/orders/cancel', { method: 'POST', body: { orderId, orderItemIds, reasonId } }), 'Daraz order canceled')
    closeLayer()
    await B.reload()
  }
})

on('bizDrzImOpen', async el => {
  B.sub.drzImSid = el.dataset.sid
  if (el.dataset.last) {
    api('/api/business/daraz/im/read', { method: 'POST', body: { sessionId: el.dataset.sid, lastReadMessageId: el.dataset.last } }).catch(() => {})
  }
  B.reload(true)
})

on('bizDrzRevReply', el => {
  const rid = el.dataset.id
  const m = modal('Reply to Daraz Review', `
    <form class="biz-form" id="drzrepf">
      <div class="biz-field full">
        <label>Public Seller Reply</label>
        <textarea name="content" rows="3" required placeholder="Thank you for your feedback! …"></textarea>
      </div>
    </form>`, `<button class="btn primary" id="drzrepgo">${icon('send')}Post Reply</button>`)
  $('#drzrepgo', m).onclick = async () => {
    const content = new FormData($('#drzrepf', m)).get('content')?.toString().trim()
    if (!content) return
    await run(api('/api/business/daraz/reviews/reply', { method: 'POST', body: { id: rid, content } }), 'Reply posted on Daraz')
    closeLayer()
    B.reload(true)
  }
})

on('bizDrzPromoToggle', async el => {
  el.disabled = true
  try {
    await run(api('/api/business/daraz/promotions/toggle', {
      method: 'POST',
      body: { kind: el.dataset.kind, id: el.dataset.id, active: el.dataset.on === '1', voucherType: el.dataset.vtype || 'COLLECTIBLE_VOUCHER' }
    }), el.dataset.on === '1' ? 'Promotion activated' : 'Promotion paused')
    B.reload(true)
  } finally {
    el.disabled = false
  }
})

on('bizDrzVoucherNew', () => {
  const startDef = new Date(Date.now() + 3600000).toISOString().slice(0, 16)
  const endDef = new Date(Date.now() + 8 * 86400000).toISOString().slice(0, 16)
  const m = modal('Create Daraz Seller Voucher', `
    <form class="biz-form" id="drzvcf">
      <div class="biz-field full"><label>Voucher Name</label><input name="voucherName" required placeholder="e.g. Weekend ৳100 Off"></div>
      <div class="biz-field"><label>Voucher Type</label><select name="voucherType">
        <option value="COLLECTIBLE_VOUCHER">Collectible Voucher</option>
        <option value="CODE_VOUCHER">Code Voucher</option>
      </select></div>
      <div class="biz-field"><label>Discount Type</label><select name="discountType">
        <option value="MONEY_VALUE_OFF">Fixed Amount Off</option>
        <option value="PERCENTAGE_DISCOUNT_OFF">Percentage Off (%)</option>
      </select></div>
      <div class="biz-field"><label>Amount Off (Fixed)</label><input name="moneyOff" type="number" min="1" value="50"></div>
      <div class="biz-field"><label>% Off (if Percentage)</label><input name="pctOff" type="number" min="1" max="99" value="10"></div>
      <div class="biz-field"><label>Min Spend</label><input name="minSpend" type="number" min="0" value="500" required></div>
      <div class="biz-field"><label>Total Vouchers Issued</label><input name="issued" type="number" min="1" value="100" required></div>
      <div class="biz-field"><label>Limit per Customer</label><input name="limit" type="number" min="1" value="1" required></div>
      <div class="biz-field"><label>Apply To</label><select name="apply">
        <option value="ENTIRE_SHOP">Entire Shop</option>
        <option value="SPECIFIC_PRODUCTS">Specific Products</option>
      </select></div>
      <div class="biz-field"><label>Start Time</label><input name="startTime" type="datetime-local" value="${startDef}" required></div>
      <div class="biz-field"><label>End Time</label><input name="endTime" type="datetime-local" value="${endDef}" required></div>
    </form>`, `<button class="btn primary" id="drzvcgo">${icon('plus')}Create Voucher</button>`)
  $('#drzvcgo', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#drzvcf', m)).entries())
    await run(api('/api/business/daraz/promotions/voucher', { method: 'POST', body }), 'Daraz voucher created')
    closeLayer()
    B.reload(true)
  }
})
