import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, ago, run, modal, closeLayer, confirmBox, toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { micButton, wasDictated } from '../../dictation/ui/index.js'
import { md } from '../../shell/ui/md.js'
import { B } from './biz-shared.js'

const MODES = [
  { id: 'auto', label: 'Auto', icon: 'sparkles', placeholder: 'Ask anything about your business, paste competitor URLs, or ask to set up products, KPIs, channels…' },
  { id: 'setup', label: 'Setup', icon: 'wrench', placeholder: 'Tell me about your business (what you sell, target customers, channels, goals) to set up AION…' },
  { id: 'keywords', label: 'Keywords', icon: 'search', placeholder: 'Enter a product, niche, or topic for live keyword research (e.g. "solar inverter bangladesh")…' },
  { id: 'competitors', label: 'Competitors', icon: 'target', placeholder: 'Paste competitor URL(s) or names to analyze pricing, positioning & gaps…' },
  { id: 'scope', label: 'Scope', icon: 'trend', placeholder: 'Ask for new revenue streams, bundles, untapped channels, B2B/wholesale, or 90-day roadmap…' },
  { id: 'brief', label: 'Health', icon: 'pulse', placeholder: 'Ask for a business health check, cashflow review, or today’s top priorities…' }
]

const STARTERS = [
  {
    mode: 'setup',
    icon: 'wrench',
    title: 'Interactive Business Setup',
    desc: 'Set up profile, channels, products, KPIs & ops tasks step by step.',
    prompt: 'Help me set up my business in AION interactively. Check what is missing and guide me step by step.'
  },
  {
    mode: 'keywords',
    icon: 'search',
    title: 'Keyword Research',
    desc: 'Live search suggestions, buyer intent & high-converting titles.',
    prompt: 'Run keyword research for my business and products, group by buyer intent, and suggest high-converting titles.'
  },
  {
    mode: 'competitors',
    icon: 'target',
    title: 'Competitor Analysis',
    desc: 'Compare rivals, spot pricing/offer gaps & plan counter-moves.',
    prompt: 'Help me analyze my competitors. Ask for their names or URLs if not in memory, and build a positioning & gap analysis.'
  },
  {
    mode: 'scope',
    icon: 'trend',
    title: 'Business Scope & Expansion',
    desc: 'New revenue streams, bundles, channels & 30/60/90-day roadmap.',
    prompt: 'Analyze my business and suggest high-impact new business scope, revenue streams, bundles, and a 30/60/90-day growth roadmap.'
  },
  {
    mode: 'brief',
    icon: 'pulse',
    title: 'Business Health Check',
    desc: 'Live P&L, cashflow, bottlenecks & top 3 actions for today.',
    prompt: 'Give me a live business health check based on my current numbers, bottlenecks, and top 3 priorities for today.'
  }
]

const ACTION_META = {
  config: ['Profile', 'store'],
  channel: ['Channel', 'globe'],
  product: ['Product', 'box'],
  kpi: ['KPI', 'target'],
  task: ['Task', 'checkbox'],
  post: ['Post', 'megaphone'],
  campaign: ['Campaign', 'trend'],
  template: ['Reply', 'headphones'],
  supplier: ['Supplier', 'truck'],
  memory: ['Memory', 'brain']
}

const chatState = () => {
  if (!B.chat) {
    B.chat = {
      loaded: false,
      loading: false,
      threads: [],
      activeId: '',
      memory: null,
      setup: null,
      mode: 'auto',
      busy: false,
      pendingText: '',
      draft: ''
    }
  }
  return B.chat
}

let activeContainer = null

export async function loadBizChat(force = false) {
  const st = chatState()
  if (st.loaded && !force) return st
  if (st.loading) return st
  st.loading = true
  try {
    const data = await api('/api/business/chat')
    st.threads = data.threads || []
    st.memory = data.memory || {}
    st.setup = data.setup || { items: [], done: 0, total: 6, pct: 0 }
    if (!st.activeId || !st.threads.some(t => t.id === st.activeId)) {
      st.activeId = st.threads[0]?.id || ''
    }
    st.loaded = true
  } catch (e) {
    toast(e.message || 'Could not load AION', 'bad')
  } finally {
    st.loading = false
  }
  return st
}

function activeThread() {
  const st = chatState()
  return st.threads.find(t => t.id === st.activeId) || null
}

function memoryCount(mem) {
  if (!mem) return 0
  let n = 0
  for (const k of ['industry', 'businessModel', 'targetAudience', 'usp', 'brandTone', 'location', 'stage']) {
    if (mem[k]) n++
  }
  n += (mem.competitors?.length || 0) + (mem.keywords?.length || 0) + (mem.scopeIdeas?.length || 0) + (mem.notes?.length || 0)
  return n
}

function actionPreview(act) {
  const d = act.data || {}
  if (act.type === 'config') return [d.name, d.tagline, d.currency].filter(Boolean).join(' · ')
  if (act.type === 'product') return [d.name, d.price != null ? `Price ${d.price}` : '', d.stock != null ? `Stock ${d.stock}` : ''].filter(Boolean).join(' · ')
  if (act.type === 'kpi') return [d.name, d.target != null ? `Target ${d.target}${d.unit ? ` ${d.unit}` : ''}` : '', d.period].filter(Boolean).join(' · ')
  if (act.type === 'task') return d.text || ''
  if (act.type === 'channel') return [d.name || d.id, d.handle || d.url].filter(Boolean).join(' · ')
  if (act.type === 'post') return [d.channel, d.title || d.caption?.slice(0, 70)].filter(Boolean).join(' · ')
  if (act.type === 'campaign') return [d.channel, d.name, d.budget ? `Budget ${d.budget}` : ''].filter(Boolean).join(' · ')
  if (act.type === 'template') return d.title || ''
  if (act.type === 'supplier') return [d.name, d.phone].filter(Boolean).join(' · ')
  return ''
}

function renderActionsHtml(threadId, msg) {
  const list = msg.actions || []
  if (!list.length) return ''
  const unapplied = list.filter(a => !a.applied)
  return `<div class="biz-chat-actions">
    <div class="biz-chat-actions-head">
      <span class="small"><b>Suggested AION Actions</b> (${list.length})</span>
      ${unapplied.length > 1 ? `<button class="btn sm primary" data-act="bizChatApply" data-tid="${esc(threadId)}" data-mid="${esc(msg.id)}" data-aid="all">${icon('check')}Apply All (${unapplied.length})</button>` : ''}
    </div>
    <div class="biz-chat-actions-list">${list.map(a => {
      const [badge, ic] = ACTION_META[a.type] || ['Action', 'sparkles']
      const preview = actionPreview(a)
      return `<div class="biz-chat-act ${a.applied ? 'done' : ''}">
        <span class="biz-pill">${icon(ic)}${esc(badge)}</span>
        <div class="col" style="flex:1;min-width:0">
          <b class="small ellipsis">${esc(a.label)}</b>
          ${preview ? `<span class="small muted ellipsis">${esc(preview)}</span>` : ''}
        </div>
        ${a.applied
          ? `<span class="biz-pill ok">${icon('check')}Applied</span>`
          : `<button class="btn sm" data-act="bizChatApply" data-tid="${esc(threadId)}" data-mid="${esc(msg.id)}" data-aid="${esc(a.id)}">${icon('plus')}Apply</button>`}
      </div>`
    }).join('')}</div>
  </div>`
}

function renderResearchBadges(msg) {
  const rs = msg.researchSummary
  const chips = []
  if (rs?.keywordsCount > 0) {
    chips.push(`<span class="chip">${icon('search')}Live keywords: ${rs.keywordsCount} (${esc(rs.keywordSeed)})</span>`)
  }
  if (rs?.sites?.length) {
    const okSites = rs.sites.filter(s => s.ok).length
    chips.push(`<span class="chip">${icon('globe')}Analyzed ${okSites}/${rs.sites.length} site${rs.sites.length > 1 ? 's' : ''}</span>`)
  }
  if (msg.memoryUpdated) {
    chips.push(`<span class="chip ok">${icon('brain')}Memory updated</span>`)
  }
  return chips.length ? `<div class="biz-chat-badges">${chips.join('')}</div>` : ''
}

function renderMessagesHtml(thread, st) {
  const msgs = thread?.messages || []
  if (!msgs.length && !st.busy) {
    const setup = st.setup || { items: [], done: 0, total: 6, pct: 0 }
    return `<div class="biz-chat-welcome">
      <div class="biz-chat-hero">
        <div class="tbadge" style="--c:#a855f7">${icon('sparkles')}</div>
        <div class="col" style="flex:1;min-width:0">
          <b>AION</b>
          <span class="small muted">Always synced with your live AION data & Business Memory. Set up your workspace, research keywords, analyze competitors, and grow your scope.</span>
        </div>
      </div>
      <div class="card biz-chat-setup-card">
        <div class="row" style="gap:8px;margin-bottom:8px">
          <b class="small">${icon('wrench')} Workspace Setup</b>
          <span class="biz-pill ${setup.pct === 100 ? 'ok' : 'info'}">${setup.done}/${setup.total} (${setup.pct}%)</span>
          <span class="sp"></span>
          <button class="btn sm primary" data-act="bizChatStarter" data-mode="setup" data-idx="0">${icon('sparkles')}Guide Me</button>
        </div>
        <div class="biz-chat-setup-items">${setup.items.map(it => `
          <span class="biz-pill ${it.done ? 'ok' : ''}">${icon(it.done ? 'check' : 'square')}${esc(it.label)}</span>`).join('')}
        </div>
      </div>
      <div class="biz-chat-starters">${STARTERS.map((s, idx) => `
        <button type="button" class="biz-chat-starter" data-act="bizChatStarter" data-mode="${s.mode}" data-idx="${idx}">
          <div class="row" style="gap:7px">
            ${icon(s.icon)}
            <b>${esc(s.title)}</b>
          </div>
          <span class="small muted">${esc(s.desc)}</span>
        </button>`).join('')}
      </div>
    </div>`
  }

  let html = msgs.map(m => {
    const copyBtn = `<button type="button" class="msg-act biz-chat-copy" data-act="bizChatCopy" data-mid="${esc(m.id)}" title="Copy message" aria-label="Copy message">${icon('copy')}</button>`
    if (m.role === 'user') {
      return `<div class="biz-chat-msg user">
        <div class="biz-chat-bubble user">${copyBtn}${esc(m.text)}</div>
      </div>`
    }
    return `<div class="biz-chat-msg ai">
      <div class="biz-chat-bubble ai">
        ${copyBtn}
        ${renderResearchBadges(m)}
        <div class="md">${md(m.text)}</div>
        ${renderActionsHtml(thread.id, m)}
      </div>
    </div>`
  }).join('')

  if (st.busy) {
    if (st.pendingText) {
      html += `<div class="biz-chat-msg user"><div class="biz-chat-bubble user">${esc(st.pendingText)}</div></div>`
    }
    html += `<div class="biz-chat-msg ai">
      <div class="biz-chat-bubble ai biz-chat-thinking">
        <div class="row" style="gap:6px;margin-bottom:8px">${icon('sparkles')}<span class="small muted">Analyzing live business data${st.mode === 'keywords' ? ' & fetching live keywords' : st.mode === 'competitors' ? ' & inspecting competitors' : ''}…</span></div>
        <div class="biz-shimmer" style="width:92%"></div>
        <div class="biz-shimmer" style="width:76%"></div>
        <div class="biz-shimmer" style="width:58%"></div>
      </div>
    </div>`
  }

  return html
}

export function renderAiChatPanel(el) {
  activeContainer = el
  const st = chatState()
  if (!st.loaded) {
    el.innerHTML = `<div class="biz-chat-shell">
      <div class="card" style="padding:16px">
        <div class="biz-shimmer" style="width:60%;margin-bottom:10px"></div>
        <div class="biz-shimmer" style="width:90%;margin-bottom:8px"></div>
        <div class="biz-shimmer" style="width:75%"></div>
      </div>
    </div>`
    loadBizChat().then(() => {
      if (activeContainer?.isConnected) paintAiChat(activeContainer)
    })
    return
  }
  paintAiChat(el)
}

function paintAiChat(el) {
  const st = chatState()
  const thread = activeThread()
  const modeObj = MODES.find(m => m.id === st.mode) || MODES[0]
  const memCount = memoryCount(st.memory)
  const setup = st.setup || { done: 0, total: 6, pct: 0 }

  el.innerHTML = `<div class="biz-chat-shell">
    <div class="biz-chat-bar">
      <select id="bizchat-thread" class="biz-chat-select" aria-label="Chat thread">
        ${st.threads.length
          ? st.threads.map(t => `<option value="${esc(t.id)}" ${t.id === st.activeId ? 'selected' : ''}>${esc(t.title || 'Business Chat')}${t.messages?.length ? ` (${t.messages.length})` : ''}</option>`).join('')
          : '<option value="">New Business Chat</option>'}
      </select>
      <button class="btn sm" data-act="bizChatNew" title="Start new chat">${icon('plus')}<span>New</span></button>
      ${thread ? `<button class="btn sm icon danger" data-act="bizChatDel" data-id="${esc(thread.id)}" title="Delete chat">${icon('trash')}</button>` : ''}
      <span class="sp"></span>
      <button class="btn sm" data-act="bizChatMemory" title="View & edit Business Memory">${icon('brain')}<span>Memory${memCount ? ` (${memCount})` : ''}</span></button>
      <button class="btn sm" data-act="bizChatMode" data-mode="setup" title="Setup progress">${icon('wrench')}<span>${setup.done}/${setup.total}</span></button>
    </div>

    <div class="biz-chat-feed" id="bizchat-feed">
      ${renderMessagesHtml(thread, st)}
    </div>

    <div class="biz-chat-compose">
      <div class="biz-chat-modes">
        ${MODES.map(m => `<button type="button" class="chip ${st.mode === m.id ? 'on' : ''}" data-act="bizChatMode" data-mode="${m.id}">${icon(m.icon)}<span>${esc(m.label)}</span></button>`).join('')}
      </div>
      <form id="bizchat-form" class="biz-chat-input-row">
        <textarea id="bizchat-input" class="input biz-chat-ta" rows="2" placeholder="${esc(modeObj.placeholder)}" ${st.busy ? 'disabled' : ''}>${esc(st.draft || '')}</textarea>
        ${st.busy ? '' : micButton()}
        <button type="submit" class="btn primary biz-chat-send" ${st.busy ? 'disabled' : ''} title="Send message">${icon('send')}</button>
      </form>
    </div>
  </div>`

  const feed = $('#bizchat-feed', el)
  if (feed) feed.scrollTop = feed.scrollHeight

  const sel = $('#bizchat-thread', el)
  if (sel) {
    sel.onchange = () => {
      st.activeId = sel.value
      paintAiChat(el)
    }
  }

  const input = $('#bizchat-input', el)
  if (input) {
    input.oninput = () => { st.draft = input.value }
    input.onkeydown = e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        sendCurrentMessage()
      }
    }
  }

  const form = $('#bizchat-form', el)
  if (form) {
    form.onsubmit = e => {
      e.preventDefault()
      sendCurrentMessage()
    }
  }
}

async function sendCurrentMessage(overrideText = '', overrideMode = '') {
  const st = chatState()
  if (st.busy) return
  const text = (overrideText || st.draft || '').trim()
  if (!text) return
  const mode = overrideMode || st.mode || 'auto'

  st.busy = true
  st.pendingText = text
  st.draft = ''
  if (activeContainer?.isConnected) paintAiChat(activeContainer)

  try {
    const res = await api('/api/business/chat/send', {
      method: 'POST',
      body: {
        threadId: st.activeId || undefined,
        message: text,
        spoken: wasDictated(text),
        mode
      }
    })
    st.activeId = res.thread.id
    st.threads = [res.thread, ...st.threads.filter(t => t.id !== res.thread.id)]
    if (res.memory) st.memory = res.memory
    if (res.setup) st.setup = res.setup
  } catch (e) {
    st.draft = text
    toast(e.message || 'AION failed', 'bad')
  } finally {
    st.busy = false
    st.pendingText = ''
    if (activeContainer?.isConnected) paintAiChat(activeContainer)
  }
}

export function primeBizAiChat({ mode = '', prompt = '', autoSend = false } = {}) {
  const st = chatState()
  if (mode) st.mode = mode
  if (prompt && !autoSend) st.draft = prompt
  if (autoSend && prompt) {
    loadBizChat().then(() => sendCurrentMessage(prompt, mode || st.mode))
  }
}

function openMemoryModal() {
  const st = chatState()
  const mem = st.memory || {}
  const compLines = (mem.competitors || []).map(c => [c.name, c.url, c.notes].filter(Boolean).join(' | ')).join('\n')
  const kwLines = (mem.keywords || []).map(k => [k.term, k.intent, k.priority].filter(Boolean).join(' | ')).join('\n')
  const scopeLines = (mem.scopeIdeas || []).join('\n')
  const noteLines = (mem.notes || []).join('\n')

  const m = modal('AION Memory', `
    <div class="small muted" style="margin-bottom:10px">Everything here is shared with AION on every turn and automatically grows as you chat.</div>
    <form class="biz-form" id="bizmemf">
      <div class="biz-field"><label>Industry / Niche</label><input name="industry" value="${esc(mem.industry || '')}" placeholder="e.g. Electronics, Fashion, SaaS"></div>
      <div class="biz-field"><label>Business Model</label><input name="businessModel" value="${esc(mem.businessModel || '')}" placeholder="e.g. D2C e-commerce, B2B wholesale"></div>
      <div class="biz-field"><label>Market / Location</label><input name="location" value="${esc(mem.location || '')}" placeholder="e.g. Bangladesh / Dhaka / Global"></div>
      <div class="biz-field"><label>Stage</label><input name="stage" value="${esc(mem.stage || '')}" placeholder="e.g. Starting out, Growing, Scaling"></div>
      <div class="biz-field full"><label>Target Audience</label><input name="targetAudience" value="${esc(mem.targetAudience || '')}" placeholder="Who are your ideal customers?"></div>
      <div class="biz-field full"><label>Unique Selling Proposition (USP)</label><input name="usp" value="${esc(mem.usp || '')}" placeholder="Why should customers buy from you?"></div>
      <div class="biz-field full"><label>Brand Tone</label><input name="brandTone" value="${esc(mem.brandTone || '')}" placeholder="e.g. Friendly, expert, trustworthy"></div>
      <div class="biz-field full"><label>Tracked Competitors (one per line: Name | URL | Notes)</label><textarea name="competitors" rows="3" placeholder="Competitor A | https://example.com | Strong on Facebook ads">${esc(compLines)}</textarea></div>
      <div class="biz-field full"><label>Tracked Keywords (one per line: Keyword | Intent | Priority)</label><textarea name="keywords" rows="3" placeholder="buy smart watch dhaka | Transactional | High">${esc(kwLines)}</textarea></div>
      <div class="biz-field full"><label>Business Scope & Expansion Ideas (one per line)</label><textarea name="scopeIdeas" rows="2">${esc(scopeLines)}</textarea></div>
      <div class="biz-field full"><label>Strategic Notes (one per line)</label><textarea name="notes" rows="2">${esc(noteLines)}</textarea></div>
    </form>`, `<button class="btn primary" id="bizmemsave">${icon('save')}Save Memory</button>`)

  $('#bizmemsave', m).onclick = async () => {
    const fd = Object.fromEntries(new FormData($('#bizmemf', m)).entries())
    const parseLines = s => String(s || '').split('\n').map(x => x.trim()).filter(Boolean)
    const body = {
      industry: fd.industry,
      businessModel: fd.businessModel,
      location: fd.location,
      stage: fd.stage,
      targetAudience: fd.targetAudience,
      usp: fd.usp,
      brandTone: fd.brandTone,
      competitors: parseLines(fd.competitors).map(line => {
        const [name, url = '', notes = ''] = line.split('|').map(x => x.trim())
        return { name, url, notes }
      }),
      keywords: parseLines(fd.keywords).map(line => {
        const [term, intent = '', priority = ''] = line.split('|').map(x => x.trim())
        return { term, intent, priority }
      }),
      scopeIdeas: parseLines(fd.scopeIdeas),
      notes: parseLines(fd.notes)
    }
    const saved = await run(api('/api/business/chat/memory', { method: 'PUT', body }), 'Business memory saved')
    st.memory = saved
    closeLayer()
    await loadBizChat(true)
    if (activeContainer?.isConnected) paintAiChat(activeContainer)
  }
}

on('bizChatNew', async () => {
  const st = chatState()
  const thread = await run(api('/api/business/chat/threads', { method: 'POST', body: { mode: st.mode } }))
  st.threads.unshift(thread)
  st.activeId = thread.id
  if (activeContainer?.isConnected) paintAiChat(activeContainer)
})

on('bizChatDel', async el => {
  const id = el.dataset.id
  if (!id) return
  if (!await confirmBox('Delete chat?', 'Remove this AION conversation?')) return
  await run(api(`/api/business/chat/threads/${encodeURIComponent(id)}`, { method: 'DELETE' }), 'Chat deleted')
  const st = chatState()
  st.threads = st.threads.filter(t => t.id !== id)
  st.activeId = st.threads[0]?.id || ''
  if (activeContainer?.isConnected) paintAiChat(activeContainer)
})

on('bizChatMode', el => {
  const st = chatState()
  st.mode = el.dataset.mode || 'auto'
  if (activeContainer?.isConnected) {
    paintAiChat(activeContainer)
    $('#bizchat-input', activeContainer)?.focus()
  }
})

on('bizChatStarter', el => {
  const idx = Number(el.dataset.idx)
  const item = STARTERS[idx]
  if (!item) return
  const st = chatState()
  st.mode = item.mode
  sendCurrentMessage(item.prompt, item.mode)
})

on('bizChatMemory', () => openMemoryModal())

on('bizChatCopy', async el => {
  const th = activeThread()
  const msg = th?.messages?.find(m => m.id === el.dataset.mid)
  if (!msg) return
  try {
    await navigator.clipboard.writeText(msg.text || '')
  } catch {
    const ta = document.createElement('textarea')
    ta.value = msg.text || ''
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
    document.body.append(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
  el.classList.add('done')
  el.innerHTML = icon('check')
  clearTimeout(el._cpTimer)
  el._cpTimer = setTimeout(() => {
    if (!el.isConnected) return
    el.classList.remove('done')
    el.innerHTML = icon('copy')
  }, 1200)
  toast('Copied')
})

on('bizChatApply', async el => {
  const { tid, mid, aid } = el.dataset
  if (!tid || !mid || !aid) return
  el.disabled = true
  try {
    const res = await run(api('/api/business/chat/apply', {
      method: 'POST',
      body: { threadId: tid, messageId: mid, actionId: aid }
    }), aid === 'all' ? 'All actions applied' : 'Applied to Business Hub')
    const st = chatState()
    st.threads = st.threads.map(t => (t.id === res.thread.id ? res.thread : t))
    if (res.memory) st.memory = res.memory
    if (res.setup) st.setup = res.setup
    await B.reload()
    if (activeContainer?.isConnected) paintAiChat(activeContainer)
  } finally {
    el.disabled = false
  }
})
