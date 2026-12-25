import { icon } from '../../shell/ui/icons.js'
import { $, esc, safeHref, api, ago, run, modal, drawer, closeLayer, confirmBox, empty, toast } from '../../shell/ui/core.js'
import { on, match } from '../../shell/ui/shared.js'
import { B, CH_COLORS, chIcon, money, chBadge, chOptions, statusPill, todayStr, datalist, suggestCustomers, findCustomerByName } from './biz-shared.js'

export function renderMarketing(el) {
  const view = B.sub.mkt || 'posts'
  const { posts, campaigns } = B.data.marketing
  const q = B.q
  const ch = B.channelFilter

  const fPosts = posts.filter(p => (ch === 'all' || p.channel === ch) && match(q, p.title, p.channel, p.kind, p.status, p.caption))
  const fCamps = campaigns.filter(c => (ch === 'all' || c.channel === ch) && match(q, c.name, c.channel, c.status, c.notes))

  const totalSpent = campaigns.reduce((s, c) => s + (c.spent || 0), 0)
  const totalRev = campaigns.reduce((s, c) => s + (c.revenue || 0), 0)
  const totalLeads = campaigns.reduce((s, c) => s + (c.leads || 0), 0)
  const roas = totalSpent > 0 ? (totalRev / totalSpent).toFixed(2) : '0.00'

  const postsDocked = fPosts.length ? `<div class="biz-cards">${fPosts.map(p => `<div class="biz-rcard">
    <div class="biz-rcard-top">
      <div class="col" style="flex:1;min-width:0">
        <b class="ellipsis">${esc(p.title)}</b>
        <span class="small muted mono">${esc(p.scheduledDate)} · ${esc(p.kind)}</span>
      </div>
      ${statusPill(p.status)}
    </div>
    ${p.caption ? `<div class="small muted biz-clamp2">${esc(p.caption)}</div>` : ''}
    <div class="biz-rcard-foot">
      ${chBadge(p.channel)}
      <div class="sp"></div>
      ${p.status !== 'published' ? `<button class="btn sm" data-act="bizPostNext" data-id="${p.id}" title="Advance status">${icon('right')}${({ idea: 'Draft', draft: 'Schedule', scheduled: 'Publish' })[p.status]}</button>` : ''}
      ${safeHref(p.url) ? `<a class="btn sm icon" href="${esc(safeHref(p.url))}" target="_blank" rel="noopener" title="Open link">${icon('external')}</a>` : ''}
      <button class="btn sm icon" data-act="bizPostEdit" data-id="${p.id}" title="Edit">${icon('pencil')}</button>
      <button class="btn sm icon danger" data-act="bizPostDel" data-id="${p.id}" title="Delete">${icon('trash')}</button>
    </div>
  </div>`).join('')}</div>` : `<div class="card">${empty('megaphone', 'No content planned yet. Plan a post for Facebook, Instagram, LinkedIn, YouTube, or Website.')}</div>`

  const campsDocked = fCamps.length ? `<div class="biz-cards">${fCamps.map(c => {
    const r = c.spent > 0 ? `${(c.revenue / c.spent).toFixed(2)}x` : '–'
    const pct = c.budget > 0 ? Math.min(100, Math.round((c.spent / c.budget) * 100)) : 0
    return `<div class="biz-rcard">
      <div class="biz-rcard-top">
        <div class="col" style="flex:1;min-width:0">
          <b class="ellipsis">${esc(c.name)}</b>
          <span class="small muted mono">${esc(c.startDate)}${c.endDate ? ` → ${esc(c.endDate)}` : ''}</span>
        </div>
        ${statusPill(c.status)}
      </div>
      <div class="biz-rcard-stats">
        <div class="biz-mini"><div class="k">Spent / Budget</div><div class="v">${money(c.spent, true)} <span class="small muted">/ ${money(c.budget, true)}</span></div></div>
        <div class="biz-mini"><div class="k">Leads</div><div class="v">${c.leads || 0}</div></div>
        <div class="biz-mini"><div class="k">ROAS</div><div class="v" style="color:${c.spent > 0 && c.revenue / c.spent >= 2 ? 'var(--good)' : 'var(--text)'}">${r}</div></div>
      </div>
      ${c.budget > 0 ? `<div class="meter" style="height:5px"><div style="width:${pct}%;background:${pct > 95 ? 'var(--warn)' : 'var(--accent)'}"></div></div>` : ''}
      <div class="biz-rcard-foot">
        ${chBadge(c.channel)}
        <span class="small muted">Rev <b>${money(c.revenue, true)}</b></span>
        <div class="sp"></div>
        <button class="btn sm icon" data-act="bizCampEdit" data-id="${c.id}" title="Edit">${icon('pencil')}</button>
        <button class="btn sm icon danger" data-act="bizCampDel" data-id="${c.id}" title="Delete">${icon('trash')}</button>
      </div>
    </div>`
  }).join('')}</div>` : `<div class="card">${empty('trend', 'No ad campaigns yet.')}</div>`

  const postsTable = `<div class="card biz-table-wrap">
    ${fPosts.length ? `<table class="biz-table">
      <thead><tr><th>Date</th><th>Channel</th><th>Title</th><th>Type</th><th>Status</th><th></th></tr></thead>
      <tbody>${fPosts.map(p => `<tr>
        <td class="mono small">${esc(p.scheduledDate)}</td>
        <td>${chBadge(p.channel)}</td>
        <td><b>${esc(p.title)}</b>${p.caption ? `<div class="small muted ellipsis" style="max-width:360px">${esc(p.caption)}</div>` : ''}</td>
        <td class="small muted">${esc(p.kind)}</td>
        <td>${statusPill(p.status)}</td>
        <td class="n" style="white-space:nowrap">
          ${p.status !== 'published' ? `<button class="btn sm" data-act="bizPostNext" data-id="${p.id}" title="Advance status">${icon('right')}${({ idea: 'Draft', draft: 'Schedule', scheduled: 'Publish' })[p.status]}</button>` : ''}
          ${safeHref(p.url) ? `<a class="btn sm icon" href="${esc(safeHref(p.url))}" target="_blank" rel="noopener" title="Open link">${icon('external')}</a>` : ''}
          <button class="btn sm icon" data-act="bizPostEdit" data-id="${p.id}" title="Edit">${icon('pencil')}</button>
          <button class="btn sm icon danger" data-act="bizPostDel" data-id="${p.id}" title="Delete">${icon('trash')}</button>
        </td>
      </tr>`).join('')}</tbody>
    </table>` : empty('megaphone', 'No content planned yet. Add a post for Facebook, Instagram, LinkedIn, YouTube, or Website.')}
  </div>`

  const campsTable = `<div class="card biz-table-wrap">
    ${fCamps.length ? `<table class="biz-table">
      <thead><tr><th>Campaign</th><th>Channel</th><th>Dates</th><th>Status</th><th class="n">Budget</th><th class="n">Spent</th><th class="n">Leads</th><th class="n">Revenue</th><th class="n">ROAS</th><th></th></tr></thead>
      <tbody>${fCamps.map(c => {
        const r = c.spent > 0 ? `${(c.revenue / c.spent).toFixed(2)}x` : '–'
        return `<tr>
          <td><b>${esc(c.name)}</b></td>
          <td>${chBadge(c.channel)}</td>
          <td class="small muted mono">${esc(c.startDate)}${c.endDate ? ` → ${esc(c.endDate)}` : ''}</td>
          <td>${statusPill(c.status)}</td>
          <td class="n">${money(c.budget)}</td>
          <td class="n">${money(c.spent)}</td>
          <td class="n">${c.leads || 0}</td>
          <td class="n">${money(c.revenue)}</td>
          <td class="n"><b>${r}</b></td>
          <td class="n" style="white-space:nowrap">
            <button class="btn sm icon" data-act="bizCampEdit" data-id="${c.id}">${icon('pencil')}</button>
            <button class="btn sm icon danger" data-act="bizCampDel" data-id="${c.id}">${icon('trash')}</button>
          </td>
        </tr>`
      }).join('')}</tbody>
    </table>` : empty('trend', 'No ad campaigns yet.')}
  </div>`

  el.innerHTML = `
    <div class="biz-kpis">
      <div class="biz-kpi"><div class="k">${icon('megaphone')}Posts Planned</div><div class="v">${posts.filter(p => p.status !== 'published').length}</div><div class="s">${posts.filter(p => p.status === 'published').length} published</div></div>
      <div class="biz-kpi"><div class="k">${icon('flame')}Active Campaigns</div><div class="v">${campaigns.filter(c => c.status === 'active').length}</div><div class="s">${campaigns.length} total</div></div>
      <div class="biz-kpi"><div class="k">${icon('dollar')}Ad Spend</div><div class="v">${money(totalSpent)}</div><div class="s">${totalLeads} leads</div></div>
      <div class="biz-kpi ${Number(roas) >= 2 ? 'good' : ''}"><div class="k">${icon('trend')}ROAS</div><div class="v">${roas}x</div><div class="s">${money(totalRev)} attributed</div></div>
    </div>
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'posts' ? 'on' : ''}" data-act="bizMktView" data-v="posts">Calendar (${posts.length})</button>
        <button class="tab ${view === 'campaigns' ? 'on' : ''}" data-act="bizMktView" data-v="campaigns">Ads (${campaigns.length})</button>
        <button class="tab ${view === 'fb' ? 'on' : ''}" data-act="bizMktView" data-v="fb">${chIcon('facebook')}FB Live</button>
      </div>
      ${view !== 'fb' ? `<select class="input" id="bizMktCh" style="width:auto">${chOptions(ch, true)}</select>` : ''}
      <div class="sp"></div>
      <button class="btn sm" data-act="bizAiCopy">${icon('sparkles')}AI Copy</button>
      ${view === 'posts'
        ? `<button class="btn sm" data-act="bizPostEdit">${icon('plus')}Plan Post</button>`
        : view === 'campaigns'
          ? `<button class="btn sm" data-act="bizCampEdit">${icon('plus')}Campaign</button>`
          : `<button class="btn sm" data-act="bizFbRefresh">${icon('refresh')}Refresh</button>`}
    </div>
    ${view === 'fb'
      ? `<div id="bizfbfull" class="col" style="gap:12px"><div class="card"><div class="small muted">Loading Facebook posts, comments & messages…</div></div></div>`
      : view === 'posts'
        ? (B.panelFull ? postsTable : postsDocked)
        : (B.panelFull ? campsTable : campsDocked)}`

  const sel = $('#bizMktCh', el)
  if (sel) sel.onchange = e => { B.channelFilter = e.target.value; renderMarketing(el) }
  if (view === 'fb') loadFacebookLive($('#bizfbfull', el), 'all')
}

export async function loadFacebookLive(box, mode = 'all') {
  if (!box?.isConnected) return
  box.innerHTML = `<div class="card"><div class="small muted">Loading live Facebook data…</div></div>`
  let data
  try {
    data = await api('/api/business/social/facebook')
  } catch (e) {
    box.innerHTML = `<div class="card col" style="gap:10px">
      ${empty('facebook', e.message)}
      <div class="row" style="justify-content:center"><a class="btn sm primary" href="#/business/settings">${icon('plug')}Connect Facebook in Settings</a></div>
    </div>`
    return
  }
  if (!box.isConnected) return

  const postsCard = `<div class="card col" style="gap:12px">
    <h3>${chIcon('facebook')}Posts & Comments · ${esc(data.pageName)}<span class="chip">${data.posts.length}</span></h3>
    ${data.postsError ? `<div class="biz-empty-sm"><span>Meta API: ${esc(data.postsError)}</span></div>` : ''}
    ${data.posts.length ? data.posts.map(p => `<div class="biz-mini col" style="gap:8px;padding:12px">
      <div class="row" style="gap:8px;align-items:flex-start">
        <div class="col" style="flex:1;min-width:0">
          <div style="white-space:pre-wrap;font-size:13.5px">${esc(p.message)}</div>
          <span class="small muted">${p.createdAt ? ago(new Date(p.createdAt).getTime()) : ''} · ${p.likes} likes · ${p.comments.length} comments</span>
        </div>
        ${safeHref(p.url) ? `<a class="btn sm icon" href="${esc(safeHref(p.url))}" target="_blank" rel="noopener" title="Open on Facebook">${icon('external')}</a>` : ''}
      </div>
      ${p.comments.length ? `<div class="col" style="gap:6px;padding-left:12px;border-left:2px solid var(--line)">
        ${p.comments.map(c => `<div class="small"><b>${esc(c.from)}</b> <span class="muted">${c.createdAt ? ago(new Date(c.createdAt).getTime()) : ''}</span><div>${esc(c.message)}</div></div>`).join('')}
      </div>` : ''}
      <form class="row fb-cmt-form" data-obj="${esc(p.id)}" style="gap:6px">
        <input class="input" name="msg" placeholder="Write a comment or reply…" style="flex:1;min-width:0">
        <button class="btn sm primary">${icon('send')}Reply</button>
      </form>
    </div>`).join('') : (!data.postsError ? empty('msg', 'No Facebook posts found yet.') : '')}
  </div>`

  const msgsCard = `<div class="card col" style="gap:12px">
    <h3>${icon('msg')}Page Inbox Messages · ${esc(data.pageName)}<span class="chip">${data.conversations.length}</span></h3>
    ${data.messagesError ? `<div class="biz-empty-sm"><span>Meta API: ${esc(data.messagesError)}</span></div>` : ''}
    ${data.conversations.length ? data.conversations.map(cv => `<div class="biz-mini col" style="gap:8px;padding:12px">
      <div class="row" style="gap:8px">
        <b>${esc(cv.participantName)}</b>
        <span class="small muted">${cv.updatedAt ? ago(new Date(cv.updatedAt).getTime()) : ''}</span>
        <div class="sp"></div>
        <button class="btn sm" data-fb-toticket="${esc(cv.id)}" data-name="${esc(cv.participantName)}" data-txt="${esc(cv.messages.at(-1)?.message || '')}">${icon('headphones')}To Ticket</button>
      </div>
      <div class="biz-thread" style="max-height:180px;margin:0">
        ${cv.messages.map(m => `<div class="biz-msg ${m.isPage ? 'me' : ''}">
          <div class="small muted" style="margin-bottom:2px">${esc(m.from)} · ${m.createdAt ? ago(new Date(m.createdAt).getTime()) : ''}</div>
          ${esc(m.message || '(attachment)')}
        </div>`).join('')}
      </div>
      ${cv.participantId ? `<form class="row fb-msg-form" data-to="${esc(cv.participantId)}" style="gap:6px">
        <input class="input" name="msg" placeholder="Reply to ${esc(cv.participantName)}…" style="flex:1;min-width:0">
        <button class="btn sm primary">${icon('send')}Send</button>
      </form>` : ''}
    </div>`).join('') : (!data.messagesError ? empty('headphones', 'No Page inbox messages found.') : '')}
  </div>`

  box.innerHTML = mode === 'messages' ? msgsCard : mode === 'posts' ? postsCard : `<div class="grid g2">${postsCard}${msgsCard}</div>`

  box.querySelectorAll('.fb-cmt-form').forEach(f => {
    f.onsubmit = async e => {
      e.preventDefault()
      const msg = f.msg.value.trim()
      if (!msg) return
      await run(api('/api/business/social/facebook/comment', { method: 'POST', body: { objectId: f.dataset.obj, message: msg } }), 'Comment posted')
      loadFacebookLive(box, mode)
    }
  })
  box.querySelectorAll('.fb-msg-form').forEach(f => {
    f.onsubmit = async e => {
      e.preventDefault()
      const msg = f.msg.value.trim()
      if (!msg) return
      await run(api('/api/business/social/facebook/message', { method: 'POST', body: { recipientId: f.dataset.to, message: msg } }), 'Message sent')
      loadFacebookLive(box, mode)
    }
  })
  box.querySelectorAll('[data-fb-toticket]').forEach(btn => {
    btn.onclick = async () => {
      await run(api('/api/business/support/tickets', {
        method: 'POST',
        body: { channel: 'facebook', customerName: btn.dataset.name, subject: `FB Message from ${btn.dataset.name}`, note: btn.dataset.txt, by: 'customer' }
      }), 'Added to Support Tickets')
      await B.reload()
    }
  })
}

export function renderSupport(el) {
  const view = B.sub.sup || 'tickets'
  const { tickets, templates } = B.data.support
  const q = B.q
  const ch = B.channelFilter

  const fTickets = tickets.filter(t => (ch === 'all' || t.channel === ch) && match(q, t.ticketNo, t.subject, t.customerName, t.customerPhone, t.channel, t.status))

  const ticketsDocked = fTickets.length ? `<div class="biz-cards">${fTickets.map(t => `<div class="biz-rcard">
    <div class="biz-rcard-top">
      <div class="col" style="flex:1;min-width:0">
        <a href="#" data-act="bizTicketOpen" data-id="${t.id}" class="ellipsis" style="color:var(--text);font-weight:600;text-decoration:none">${esc(t.subject)}</a>
        <span class="small muted"><span class="mono">${esc(t.ticketNo)}</span> · ${esc(t.customerName)}${t.customerPhone ? ` · ${esc(t.customerPhone)}` : ''}</span>
      </div>
      <div class="row" style="gap:4px;flex:none">${statusPill(t.priority)}${statusPill(t.status)}</div>
    </div>
    <div class="biz-rcard-foot">
      ${chBadge(t.channel)}
      <span class="small muted">${ago(t.updatedAt)}</span>
      <div class="sp"></div>
      ${t.status !== 'resolved' ? `<button class="btn sm" data-act="bizTicketResolve" data-id="${t.id}">${icon('check')}Resolve</button>` : ''}
      <button class="btn sm" data-act="bizTicketOpen" data-id="${t.id}">Open</button>
      <button class="btn sm icon danger" data-act="bizTicketDel" data-id="${t.id}" title="Delete">${icon('trash')}</button>
    </div>
  </div>`).join('')}</div>` : `<div class="card">${empty('headphones', 'No support tickets. Inbox zero!')}</div>`

  const ticketsTable = `<div class="card biz-table-wrap">
    ${fTickets.length ? `<table class="biz-table">
      <thead><tr><th>#</th><th>Channel</th><th>Customer</th><th>Subject</th><th>Priority</th><th>Status</th><th>Updated</th><th></th></tr></thead>
      <tbody>${fTickets.map(t => `<tr>
        <td class="mono small">${esc(t.ticketNo)}</td>
        <td>${chBadge(t.channel)}</td>
        <td><b>${esc(t.customerName)}</b>${t.customerPhone ? `<div class="small muted">${esc(t.customerPhone)}</div>` : ''}</td>
        <td><a href="#" data-act="bizTicketOpen" data-id="${t.id}" style="color:var(--text);font-weight:500">${esc(t.subject)}</a></td>
        <td>${statusPill(t.priority)}</td>
        <td>${statusPill(t.status)}</td>
        <td class="small muted">${ago(t.updatedAt)}</td>
        <td class="n" style="white-space:nowrap">
          ${t.status !== 'resolved' ? `<button class="btn sm" data-act="bizTicketResolve" data-id="${t.id}">${icon('check')}Resolve</button>` : ''}
          <button class="btn sm" data-act="bizTicketOpen" data-id="${t.id}">Open</button>
          <button class="btn sm icon danger" data-act="bizTicketDel" data-id="${t.id}">${icon('trash')}</button>
        </td>
      </tr>`).join('')}</tbody>
    </table>` : empty('headphones', 'No support tickets. Inbox zero!')}
  </div>`

  el.innerHTML = `
    <div class="biz-kpis">
      <div class="biz-kpi ${tickets.some(t => t.status === 'open') ? 'bad' : 'good'}"><div class="k">${icon('headphones')}Open Tickets</div><div class="v">${tickets.filter(t => t.status === 'open').length}</div></div>
      <div class="biz-kpi"><div class="k">${icon('clock')}Waiting</div><div class="v">${tickets.filter(t => t.status === 'waiting').length}</div></div>
      <div class="biz-kpi good"><div class="k">${icon('check')}Resolved</div><div class="v">${tickets.filter(t => t.status === 'resolved').length}</div></div>
      <div class="biz-kpi"><div class="k">${icon('msg')}Quick Replies</div><div class="v">${templates.length}</div></div>
    </div>
    <div class="biz-bar">
      <div class="tabs">
        <button class="tab ${view === 'tickets' ? 'on' : ''}" data-act="bizSupView" data-v="tickets">Tickets (${tickets.length})</button>
        <button class="tab ${view === 'templates' ? 'on' : ''}" data-act="bizSupView" data-v="templates">Replies (${templates.length})</button>
        <button class="tab ${view === 'fbmsg' ? 'on' : ''}" data-act="bizSupView" data-v="fbmsg">${chIcon('facebook')}FB Inbox</button>
      </div>
      ${view === 'tickets' ? `<select class="input" id="bizSupCh" style="width:auto">${chOptions(ch, true)}</select>` : ''}
      <div class="sp"></div>
      ${view === 'tickets'
        ? `<button class="btn sm primary" data-act="bizTicketNew">${icon('plus')}New Ticket</button>`
        : view === 'templates'
          ? `<button class="btn sm primary" data-act="bizTplEdit">${icon('plus')}New Template</button>`
          : `<button class="btn sm" data-act="bizFbMsgRefresh">${icon('refresh')}Refresh</button>`}
    </div>
    ${view === 'fbmsg' ? `<div id="bizfbmsgs"></div>` : view === 'tickets' ? (B.panelFull ? ticketsTable : ticketsDocked) : `
      <div class="grid g2">
        ${templates.map(t => `<div class="card col" style="gap:8px">
          <div class="row" style="gap:6px"><b class="ellipsis" style="flex:1;min-width:0">${esc(t.title)}</b>
            <button class="btn sm" data-act="bizTplCopy" data-id="${t.id}">${icon('copy')}Copy</button>
            <button class="btn sm icon" data-act="bizTplEdit" data-id="${t.id}">${icon('pencil')}</button>
            <button class="btn sm icon danger" data-act="bizTplDel" data-id="${t.id}">${icon('trash')}</button>
          </div>
          <div class="small muted" style="white-space:pre-wrap">${esc(t.body)}</div>
        </div>`).join('') || empty('msg', 'No quick-reply templates yet.')}
      </div>`}`

  const sel = $('#bizSupCh', el)
  if (sel) sel.onchange = e => { B.channelFilter = e.target.value; renderSupport(el) }
  if (view === 'fbmsg') loadFacebookLive($('#bizfbmsgs', el), 'messages')
}

on('bizMktView', el => { B.sub.mkt = el.dataset.v; B.reload(true) })
on('bizSupView', el => { B.sub.sup = el.dataset.v; B.reload(true) })
on('bizFbRefresh', () => loadFacebookLive($('#bizfbfull'), 'all'))
on('bizFbMsgRefresh', () => loadFacebookLive($('#bizfbmsgs'), 'messages'))

on('bizMultiPost', () => {
  const configured = B.data.channels.filter(c => c.id !== 'shop' && (c.integration?.status === 'connected' || c.integration?.status === 'configured'))
  const socialList = configured.length ? configured : B.data.channels.filter(c => ['facebook', 'instagram', 'linkedin', 'youtube', 'website'].includes(c.id))
  const selected = new Set(socialList.map(c => c.id))

  const m = modal('Publish to All Social Media', `
    <form class="biz-form" id="bizmultipostf">
      <div class="biz-field full">
        <label>Target Channels (all toggled ON by default — click to toggle)</label>
        <div class="chips" id="bizmpchs" style="gap:6px;flex-wrap:wrap">
          ${socialList.map(c => {
            const col = CH_COLORS[c.id] || '#6b7280'
            const isConn = c.integration?.status === 'connected'
            return `<button type="button" class="chip on" data-mpch="${esc(c.id)}" style="height:30px;padding:0 11px;cursor:pointer">
              <i style="width:8px;height:8px;border-radius:50%;background:${col};display:inline-block"></i>
              ${esc(c.name)}${isConn ? ' · Live' : ''}
            </button>`
          }).join('')}
        </div>
      </div>
      <div class="biz-field full"><label>Title (optional)</label><input name="title" placeholder="e.g. New Product Launch / Weekend Sale"></div>
      <div class="biz-field full">
        <label>Post Caption / Message <button type="button" class="btn sm" id="bizmpai" style="margin-left:8px">${icon('sparkles')}AI Write</button></label>
        <textarea name="caption" required style="min-height:110px" placeholder="Write your post once and publish across all toggled social channels…"></textarea>
      </div>
      <div class="biz-field"><label>Link URL (optional)</label><input name="url" placeholder="https://..."></div>
      <div class="biz-field"><label>Date</label><input name="scheduledDate" type="date" value="${todayStr()}"></div>
    </form>
    <div id="bizmpout" style="margin-top:10px"></div>`,
  `<button class="btn primary" id="bizmpgo">${icon('send')}Publish Now</button>`)

  m.querySelectorAll('[data-mpch]').forEach(btn => {
    btn.onclick = () => {
      const id = btn.dataset.mpch
      if (selected.has(id)) selected.delete(id)
      else selected.add(id)
      btn.classList.toggle('on', selected.has(id))
    }
  })

  $('#bizmpai', m).onclick = async () => {
    const f = $('#bizmultipostf', m)
    const topic = f.title.value.trim() || f.caption.value.trim()
    if (!topic) return toast('Enter a title or short idea first', 'bad')
    const btn = $('#bizmpai', m)
    btn.disabled = true
    try {
      const { text } = await run(api('/api/business/ai', { method: 'POST', body: { kind: 'copy', payload: { channel: 'social media', kind: 'post', topic } } }))
      f.caption.value = text
    } finally {
      btn.disabled = false
    }
  }

  $('#bizmpgo', m).onclick = async () => {
    const f = $('#bizmultipostf', m)
    const body = Object.fromEntries(new FormData(f).entries())
    body.channels = [...selected]
    const btn = $('#bizmpgo', m)
    btn.disabled = true
    try {
      const res = await run(api('/api/business/social/publish', { method: 'POST', body }))
      $('#bizmpout', m).innerHTML = `<div class="col" style="gap:6px">${res.results.map(r => `
        <div class="biz-empty-sm"><span><b>${esc(r.name)}</b> · ${esc(r.note)}</span>${statusPill(r.status)}</div>`).join('')}</div>`
      await B.reload()
    } finally {
      btn.disabled = false
    }
  }
})

on('bizPostEdit', el => {
  const p = el.dataset.id ? B.data.marketing.posts.find(x => x.id === el.dataset.id) : null
  const m = modal(p ? 'Edit Post / Video' : 'New Post / Video', `
    <form class="biz-form" id="bizpostf">
      <div class="biz-field full"><label>Title</label><input name="title" value="${esc(p?.title || '')}" required placeholder="e.g. Eid offer reel / YouTube unboxing"></div>
      <div class="biz-field"><label>Channel</label><select name="channel">${chOptions(p?.channel || 'facebook')}</select></div>
      <div class="biz-field"><label>Format</label><select name="kind">${['post', 'reel', 'video', 'story', 'article', 'listing'].map(k => `<option value="${k}" ${(p?.kind || 'post') === k ? 'selected' : ''}>${k}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Status</label><select name="status">${['idea', 'draft', 'scheduled', 'published'].map(s => `<option value="${s}" ${(p?.status || 'idea') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Date</label><input name="scheduledDate" type="date" value="${esc(p?.scheduledDate || todayStr())}"></div>
      <div class="biz-field full"><label>Published / Draft URL (optional)</label><input name="url" value="${esc(p?.url || '')}" placeholder="https://..."></div>
      <div class="biz-field full"><label>Caption / Script</label><textarea name="caption">${esc(p?.caption || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizpostsave">${icon('save')}Save</button>`)
  $('#bizpostsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizpostf', m)).entries())
    if (p) body.id = p.id
    await run(api('/api/business/marketing/posts', { method: 'POST', body }), 'Post saved')
    closeLayer()
    await B.reload()
  }
})

on('bizPostNext', async el => {
  const p = B.data.marketing.posts.find(x => x.id === el.dataset.id)
  if (!p) return
  const next = { idea: 'draft', draft: 'scheduled', scheduled: 'published' }[p.status]
  if (!next) return
  await run(api('/api/business/marketing/posts', { method: 'POST', body: { id: p.id, title: p.title, status: next } }), `Moved to ${next}`)
  await B.reload()
})

on('bizTicketResolve', async el => {
  await run(api('/api/business/support/tickets', { method: 'POST', body: { id: el.dataset.id, status: 'resolved' } }), 'Ticket resolved')
  await B.reload()
})

on('bizPostDel', async el => {
  if (!await confirmBox('Delete post?', 'Remove this content item?')) return
  await run(api(`/api/business/marketing/posts/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizCampEdit', el => {
  const c = el.dataset.id ? B.data.marketing.campaigns.find(x => x.id === el.dataset.id) : null
  const m = modal(c ? 'Edit Campaign' : 'New Ad Campaign', `
    <form class="biz-form" id="bizcampf">
      <div class="biz-field full"><label>Campaign Name</label><input name="name" value="${esc(c?.name || '')}" required></div>
      <div class="biz-field"><label>Channel</label><select name="channel">${chOptions(c?.channel || 'facebook')}</select></div>
      <div class="biz-field"><label>Status</label><select name="status">${['planned', 'active', 'paused', 'ended'].map(s => `<option value="${s}" ${(c?.status || 'active') === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="biz-field"><label>Start Date</label><input name="startDate" type="date" value="${esc(c?.startDate || todayStr())}"></div>
      <div class="biz-field"><label>End Date</label><input name="endDate" type="date" value="${esc(c?.endDate || '')}"></div>
      <div class="biz-field"><label>Budget</label><input name="budget" type="number" min="0" value="${c?.budget ?? 0}"></div>
      <div class="biz-field"><label>Spent</label><input name="spent" type="number" min="0" value="${c?.spent ?? 0}"></div>
      <div class="biz-field"><label>Leads / Clicks</label><input name="leads" type="number" min="0" value="${c?.leads ?? 0}"></div>
      <div class="biz-field"><label>Attributed Revenue</label><input name="revenue" type="number" min="0" value="${c?.revenue ?? 0}"></div>
      <div class="biz-field full"><label>Notes</label><textarea name="notes">${esc(c?.notes || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="bizcampsave">${icon('save')}Save</button>`)
  $('#bizcampsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#bizcampf', m)).entries())
    if (c) body.id = c.id
    await run(api('/api/business/marketing/campaigns', { method: 'POST', body }), 'Campaign saved')
    closeLayer()
    await B.reload()
  }
})

on('bizCampDel', async el => {
  if (!await confirmBox('Delete campaign?', 'Remove this campaign?')) return
  await run(api(`/api/business/marketing/campaigns/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizAiCopy', () => {
  const m = modal('AI Marketing Copywriter', `
    <form class="biz-form" id="bizaicopyf">
      <div class="biz-field"><label>Channel</label><select name="channel">${chOptions('facebook')}</select></div>
      <div class="biz-field"><label>Format</label><select name="kind"><option value="post">Social Post</option><option value="ad copy">Ad Copy</option><option value="YouTube title and description">YouTube Video</option><option value="product description">Product Listing</option></select></div>
      <div class="biz-field full"><label>Product / Offer / Topic</label><input name="topic" list="dl-mkt-topics" required placeholder="e.g. Wireless earbuds 20% off weekend sale">${datalist('dl-mkt-topics', B.data.products.map(p => p.name))}</div>
      <div class="biz-field full"><label>Tone</label><input name="tone" list="dl-mkt-tones" value="friendly, clear, conversion-focused">${datalist('dl-mkt-tones', ['friendly, clear, conversion-focused', 'professional & B2B', 'urgent flash-sale', 'educational & storytelling', 'casual & fun'])}</div>
    </form>
    <div id="bizaicopyout" style="margin-top:12px"></div>`,
  `<button class="btn primary" id="bizaicopygo">${icon('sparkles')}Generate</button>`)

  $('#bizaicopygo', m).onclick = async () => {
    const payload = Object.fromEntries(new FormData($('#bizaicopyf', m)).entries())
    const btn = $('#bizaicopygo', m)
    btn.disabled = true
    $('#bizaicopyout', m).innerHTML = '<div class="small muted">Generating copy…</div>'
    try {
      const { text } = await api('/api/business/ai', { method: 'POST', body: { kind: 'copy', payload } })
      $('#bizaicopyout', m).innerHTML = `<div class="biz-ai-box">${esc(text)}</div>
        <div class="row" style="margin-top:8px;gap:6px">
          <button type="button" class="btn sm" id="bizaicopyclip">${icon('copy')}Copy</button>
          <button type="button" class="btn sm primary" id="bizaicopysave">${icon('plus')}Save as Draft Post</button>
        </div>`
      $('#bizaicopyclip', m).onclick = () => { navigator.clipboard?.writeText(text); toast('Copied') }
      $('#bizaicopysave', m).onclick = async () => {
        await run(api('/api/business/marketing/posts', { method: 'POST', body: { title: payload.topic, channel: payload.channel, kind: payload.kind, status: 'draft', caption: text } }), 'Saved to Content Calendar')
        closeLayer()
        await B.reload()
      }
    } catch (e) {
      $('#bizaicopyout', m).innerHTML = `<div class="small" style="color:var(--bad)">${esc(e.message)}</div>`
    } finally {
      btn.disabled = false
    }
  }
})

on('bizTicketNew', () => {
  const m = modal('New Support Ticket', `
    <form class="biz-form" id="biztkf">
      <div class="biz-field"><label>Channel</label><select name="channel">${chOptions('facebook')}</select></div>
      <div class="biz-field"><label>Priority</label><select name="priority"><option value="medium">medium</option><option value="high">high</option><option value="low">low</option></select></div>
      <div class="biz-field"><label>Customer Name</label><input name="customerName" list="dl-tk-cust" required placeholder="Type or pick customer">${datalist('dl-tk-cust', suggestCustomers())}</div>
      <div class="biz-field"><label>Phone</label><input name="customerPhone"></div>
      <div class="biz-field full"><label>Subject</label><input name="subject" required placeholder="e.g. Delivery delay / Wrong item / Price inquiry"></div>
      <div class="biz-field full"><label>Customer Message</label><textarea name="note" placeholder="What did the customer say?"></textarea></div>
    </form>`, `<button class="btn primary" id="biztksave">${icon('save')}Create Ticket</button>`)
  $('#biztkf input[name="customerName"]', m).addEventListener('change', e => {
    const c = findCustomerByName(e.target.value)
    if (!c) return
    $('#biztkf input[name="customerPhone"]', m).value = c.phone || c.customerPhone || ''
    if (c.channel) $('#biztkf select[name="channel"]', m).value = c.channel
  })
  $('#biztksave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#biztkf', m)).entries())
    body.by = 'customer'
    await run(api('/api/business/support/tickets', { method: 'POST', body }), 'Ticket created')
    closeLayer()
    await B.reload()
  }
})

on('bizTicketOpen', el => {
  const t = B.data.support.tickets.find(x => x.id === el.dataset.id)
  if (!t) return
  const tpls = B.data.support.templates || []
  const d = drawer(`${t.ticketNo} · ${t.subject}`, `
    <div class="row" style="gap:8px;margin-bottom:12px;flex-wrap:wrap">
      ${chBadge(t.channel)}
      <select class="input" id="biztkst" style="width:auto">${['open', 'waiting', 'resolved'].map(s => `<option value="${s}" ${t.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
      <select class="input" id="biztkpr" style="width:auto">${['low', 'medium', 'high'].map(p => `<option value="${p}" ${t.priority === p ? 'selected' : ''}>${p}</option>`).join('')}</select>
      <div class="sp"></div>
      <button class="btn sm" id="biztkai">${icon('sparkles')}AI Draft Reply</button>
    </div>
    <div class="biz-thread">${(t.messages || []).map(msg => `
      <div class="biz-msg ${msg.by === 'me' ? 'me' : ''}">
        <div class="small muted" style="margin-bottom:3px">${esc(msg.by === 'me' ? 'You' : t.customerName)} · ${ago(msg.at)}</div>
        ${esc(msg.text)}
      </div>`).join('') || '<div class="small muted">No messages yet.</div>'}</div>
    ${tpls.length ? `<div class="chips" style="margin-bottom:8px">${tpls.map(x => `<button type="button" class="chip" data-tpl="${esc(x.id)}">${esc(x.title)}</button>`).join('')}</div>` : ''}
    <div class="biz-field"><label>Add Reply / Note</label><textarea id="biztkreply" placeholder="Write a reply or internal note…"></textarea></div>
    <div class="row" style="margin-top:10px;gap:8px">
      <button class="btn sm" id="biztkcopy">${icon('copy')}Copy Reply</button>
      <div class="sp"></div>
      <button class="btn primary" id="biztksend">${icon('send')}Save Note & Status</button>
    </div>`, { sub: `${esc(t.customerName)}${t.customerPhone ? ` · ${esc(t.customerPhone)}` : ''}` })

  d.querySelectorAll('[data-tpl]').forEach(btn => {
    btn.onclick = () => {
      const found = tpls.find(x => x.id === btn.dataset.tpl)
      if (found) $('#biztkreply', d).value = found.body
    }
  })
  $('#biztkcopy', d).onclick = () => {
    const val = $('#biztkreply', d).value.trim()
    if (!val) return toast('Nothing to copy', 'bad')
    navigator.clipboard?.writeText(val)
    toast('Copied reply')
  }
  $('#biztkai', d).onclick = async () => {
    const btn = $('#biztkai', d)
    btn.disabled = true
    try {
      const ctx = (t.messages || []).map(x => `${x.by}: ${x.text}`).join('\n') || t.subject
      const { text } = await run(api('/api/business/ai', { method: 'POST', body: { kind: 'reply', payload: { subject: t.subject, channel: t.channel, context: ctx } } }))
      $('#biztkreply', d).value = text
    } finally {
      btn.disabled = false
    }
  }
  $('#biztksend', d).onclick = async () => {
    await run(api('/api/business/support/tickets', {
      method: 'POST',
      body: { id: t.id, status: $('#biztkst', d).value, priority: $('#biztkpr', d).value, note: $('#biztkreply', d).value, by: 'me' }
    }), 'Ticket updated')
    closeLayer()
    await B.reload()
  }
})

on('bizTicketDel', async el => {
  if (!await confirmBox('Delete ticket?', 'Remove this support ticket?')) return
  await run(api(`/api/business/support/tickets/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})

on('bizTplCopy', el => {
  const t = B.data.support.templates.find(x => x.id === el.dataset.id)
  if (!t) return
  navigator.clipboard?.writeText(t.body)
  toast('Template copied')
})

on('bizTplEdit', el => {
  const t = el.dataset.id ? B.data.support.templates.find(x => x.id === el.dataset.id) : null
  const m = modal(t ? 'Edit Quick Reply' : 'New Quick Reply', `
    <form class="biz-form" id="biztplf">
      <div class="biz-field full"><label>Title</label><input name="title" value="${esc(t?.title || '')}" required></div>
      <div class="biz-field full"><label>Reply Text</label><textarea name="body" required>${esc(t?.body || '')}</textarea></div>
    </form>`, `<button class="btn primary" id="biztplsave">${icon('save')}Save</button>`)
  $('#biztplsave', m).onclick = async () => {
    const body = Object.fromEntries(new FormData($('#biztplf', m)).entries())
    if (t) body.id = t.id
    await run(api('/api/business/support/templates', { method: 'POST', body }), 'Template saved')
    closeLayer()
    await B.reload()
  }
})

on('bizTplDel', async el => {
  if (!await confirmBox('Delete template?', 'Remove this quick reply?')) return
  await run(api(`/api/business/support/templates/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  await B.reload()
})
