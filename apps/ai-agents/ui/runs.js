import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, fmt, usd, ago, shortPath, toast, run, modal, drawer, closeLayer, confirmBox, loading } from '../../shell/ui/core.js'
import { on, state, agentName, dot } from '../../shell/ui/shared.js'
import { subscribe, getRunMeta, ACTIVE, markRead } from '../../shell/ui/live.js'
import { linkPaths, md } from '../../shell/ui/md.js'
import { promptBox, sendButton } from '../../shell/ui/promptbox.js'
import { askPrompt } from '../../shell/ui/editor.js'
import { micButton, wasDictated } from '../../dictation/ui/index.js'
import { attachButton, attachList, bindAttach, filesHtml } from './attach.js'
import { limitBuckets } from '../shared/limits.js'
import { agentPrefs, projectPrefs, saveAiPrefs } from './aiprefs.js'
import { pickProject } from './route.js'
import { bindSlashCommands } from './slash.js'
import { dockWinBtns, syncPopupBtns, focusWindowByKey, renderTaskbar, updateWindowMeta } from '../../shell/ui/dockwin.js'

export const PERM_LABELS = {
  claude: { auto: 'Auto', acceptEdits: 'Edits', plan: 'Plan only', bypassPermissions: 'Full access' },
  codex: { auto: 'Auto review', 'read-only': 'Read only', 'workspace-write': 'Workspace', full: 'Full access' }, antigravity: { auto: 'Auto', 'accept-edits': 'Edits', plan: 'Plan only', full: 'Full access' }
}
export const effortSelect = (o, agent, value = '', name = 'data-f="effort"') => `<select ${name} title="Think level" style="width:auto"><option value="">Think</option>${(o?.efforts?.[agent] || []).map(x => `<option value="${x}" ${x === value ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`
const AGY_EFFORT_RX = /-(low|medium|high|xhigh|max)$/i
export function modelSelect(models, value = '', placeholder = 'Default model', attrs = 'data-f="model"', agent = '') {
  const list = models || []
  let cur = String(value || '').trim()
  if (agent === 'antigravity' && cur && !list.includes(cur)) {
    const base = cur.replace(AGY_EFFORT_RX, '')
    if (list.includes(base)) cur = base
  }
  if (!list.length) return `<input class="input mono" ${attrs} value="${esc(cur)}" placeholder="${esc(placeholder)}">`
  const opts = cur && !list.includes(cur) ? [cur, ...list] : list
  return `<select class="mono" ${attrs} title="Model"><option value="">${esc(placeholder)}</option>${opts.map(m => `<option value="${esc(m)}" ${m === cur ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select>`
}
const STATUS = { queued: ['on', 'clock'], running: ['on', 'refresh'], done: ['ok', 'check'], failed: ['bad', 'alert'], attention: ['warn', 'eye', 'needs attention'], stopped: ['', 'stop'], interrupted: ['bad', 'alert'] }
const events = new Map()
const drafts = new Map()
const eventFrom = new Map()
const expanded = new Set()
const olderReq = new Set()
const msgStore = new Map()
let msgSeq = 0
let options = null

function trackMsg(text, t = 0) {
  const key = `m${++msgSeq}`
  msgStore.set(key, { text: String(text ?? ''), t: Number(t) || 0 })
  if (msgStore.size > 2000) {
    const first = msgStore.keys().next().value
    if (first) msgStore.delete(first)
  }
  return key
}

async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none'
    document.body.append(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
  if (btn) {
    btn.classList.add('done')
    btn.innerHTML = icon('check')
    clearTimeout(btn._cpTimer)
    btn._cpTimer = setTimeout(() => {
      if (!btn.isConnected) return
      btn.classList.remove('done')
      btn.innerHTML = icon('copy')
    }, 1200)
  }
  toast('Copied')
}
const quotaCache = new Map()
const quotaReq = new Map()

const loadOptions = async (force = false) => (options = !options || force ? await api('/api/runs/options') : options)
const tokensOf = r => r.tokens.input + r.tokens.output + r.tokens.cacheRead + r.tokens.cacheWrite

function resetIn(ts) {
  if (!ts) return ''
  const mins = Math.round((ts - Date.now()) / 60000)
  if (mins <= 0) return 'resets soon'
  if (mins < 60) return `resets in ${mins}m`
  const h = Math.floor(mins / 60)
  if (h < 24) return `resets in ${h}h ${mins % 60}m`
  return `resets in ${Math.floor(h / 24)}d ${h % 24}h`
}

function usageStripInner(agent, model) {
  const has = quotaCache.has(agent)
  const { buckets, group } = limitBuckets(agent, model, quotaCache.get(agent))
  const refreshBtn = `<button type="button" class="ru-ref" data-act="quotaRefresh" data-agent="${esc(agent)}" title="Refresh ${esc(agentName(agent))} limits">${icon('refresh')}</button>`
  if (!has) return `<span class="ru-empty">Limits…</span>${refreshBtn}`
  if (!buckets.length) {
    const hint = agent === 'claude' ? 'Sign in to Claude Code to see limits' : 'Usage limit unavailable'
    return `<span class="ru-empty" title="${esc(hint)}">5h – · Wk –</span>${refreshBtn}`
  }
  const items = buckets.map(b => {
    const reset = resetIn(b.resetAt)
    if (b.remaining == null) {
      const tip = `${b.name || b.label}: under warning level${reset ? ` · ${reset}` : ''}`
      return `<span class="ru-item" title="${esc(tip)}"><span class="ru-lbl">${esc(b.label)}</span><span class="ru-bar"><i style="width:100%"></i></span><span class="ru-val">OK</span></span>`
    }
    const rem = Math.max(0, Math.min(100, Math.round(b.remaining)))
    const cls = rem <= 10 ? 'bad' : rem <= 25 ? 'warn' : ''
    const tip = `${group ? `${group} · ` : ''}${b.name || b.label}: ${rem}% left${reset ? ` · ${reset}` : ''}`
    return `<span class="ru-item" title="${esc(tip)}"><span class="ru-lbl">${esc(b.label)}</span><span class="ru-bar ${cls}"><i style="width:${rem}%"></i></span><span class="ru-val">${rem}%</span></span>`
  }).join('')
  return `${items}${refreshBtn}`
}

function paintQuotaStrip(agent) {
  $$(`[data-run-usage="${agent}"]`).forEach(el => {
    const r = getRunMeta(el.closest('[data-run]')?.dataset.run)
    el.innerHTML = usageStripInner(agent, r?.liveModel || r?.model || '')
  })
}

async function refreshQuota(agent, force = false) {
  if (!agent) return
  if (!force && quotaCache.has(agent)) return paintQuotaStrip(agent)
  if (!quotaReq.has(agent)) {
    const q = `/api/quotas?agent=${encodeURIComponent(agent)}${force ? '&force=1' : ''}`
    quotaReq.set(agent, api(q).then(data => {
      quotaCache.set(agent, data?.[agent] || null)
      paintQuotaStrip(agent)
    }).catch(() => {
      if (!quotaCache.has(agent)) quotaCache.set(agent, null)
      paintQuotaStrip(agent)
    }).finally(() => quotaReq.delete(agent)))
  }
  return quotaReq.get(agent)
}

const usageStripHtml = r => `<div class="run-usage" data-run-usage="${esc(r.agent)}">${usageStripInner(r.agent, r.liveModel || r.model || '')}</div>`
const statusChip = r => `<span class="chip ${STATUS[r.status]?.[0] || ''}">${icon(STATUS[r.status]?.[1] || 'clock')}${esc(STATUS[r.status]?.[2] || r.status)}</span>`
const elapsed = r => {
  const end = ACTIVE.has(r.status) ? Date.now() : r.endedAt || Date.now()
  const s = Math.max(0, Math.round((end - (r.startedAt || r.createdAt)) / 1000))
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
}

const CHECKED = { passed: ['check', 'Checks passed'], failed: ['alert', 'Checks failed'], 'not proven': ['clock', 'Not proven'] }
const CHECK_ICONS = { passed: 'check', failed: 'alert' }

function checkHtml({ state, why, checks }) {
  const [glyph, label] = CHECKED[state] || CHECKED['not proven']
  const rows = checks.map(({ name, state: is, detail }) => `<div class="msg tool">${icon(CHECK_ICONS[is] || 'clock')} <b>${esc(name)}</b> ${esc(is)}</div>${detail ? `<div class="msg result ${is === 'failed' ? 'err' : ''}">${esc(detail)}</div>` : ''}`).join('')
  return `<details class="run-check"${state === 'failed' ? ' open' : ''}><summary class="run-meta ${state === 'failed' ? 'bad' : ''}" title="${esc(why)}">${icon(glyph)}${label}<span class="chip">${checks.length}</span></summary>${rows}</details>`
}

function eventHtml(e, agent) {
  if (e.kind === 'user') {
    const mid = trackMsg(e.text, e.t)
    return `<div class="msg user" data-mid="${mid}" data-t="${e.t || ''}"><div class="who">${icon('msg')}You${e.queued ? `<span class="chip" title="Sent when this turn ends">${icon('clock')}Next turn</span>` : ''}<span class="msg-acts"><button type="button" class="msg-act" data-act="msgEdit" data-mid="${mid}" title="Edit &amp; resend" aria-label="Edit and resend">${icon('pencil')}</button><button type="button" class="msg-act" data-act="msgCopy" data-mid="${mid}" title="Copy message" aria-label="Copy message">${icon('copy')}</button></span></div><div class="msg-body">${linkPaths(e.text)}</div>${filesHtml(e.files)}</div>`
  }
  if (e.kind === 'ask') return `<div class="msg tool">${icon('bell')} <b>${esc(e.ask.kind === 'question' ? 'Question' : e.ask.name)}</b> ${esc(e.ask.kind === 'question' ? e.ask.questions.map(q => q.question).join(' · ') : e.ask.text.slice(0, 300))}</div>`
  if (e.kind === 'answer') return `<div class="msg tool">${icon(e.allow ? 'check' : 'x')} <b>${e.allow ? (e.name ? 'Allowed' : 'Answered') : (e.name ? 'Denied' : 'Skipped')}</b> ${esc(e.text || e.name || '')}</div>`
  if (e.kind === 'text') {
    const mid = trackMsg(e.text, e.t)
    return `<div class="msg assistant md" data-mid="${mid}"><div class="who">${icon('aion')}AION<span class="who-engine">${esc(agentName(e.agent || agent))}</span><span class="msg-acts"><button type="button" class="msg-act" data-act="msgCopy" data-mid="${mid}" title="Copy message" aria-label="Copy message">${icon('copy')}</button></span></div>${md(e.text)}</div>`
  }
  if (e.kind === 'tool') return `<div class="msg tool">${e.sub ? '↳ ' : ''}<b>${esc(e.name)}</b> ${linkPaths(e.text)}</div>`
  if (e.kind === 'result') return `<div class="msg result ${e.error ? 'err' : ''}">${linkPaths(e.text)}</div>`
  if (e.kind === 'error') return `<div class="msg result err">${icon('alert')} ${esc(e.text)}</div>`
  if (e.kind === 'plan') return `<div class="msg meta">${e.items.map(i => `${icon(i.done ? 'checkbox' : 'square')} ${esc(i.text)}`).join('<br>')}</div>`
  if (e.kind === 'init') return `<div class="run-meta">${icon('zap')}${esc(e.model || 'default model')}${e.cwd ? ` · ${esc(e.cwd)}` : ''}</div>`
  if (e.kind === 'done') return `<div class="run-meta">${icon('check')}Turn done${e.cost ? ` · ${usd(e.cost)}` : ''}${e.ms ? ` · ${(e.ms / 1000).toFixed(1)}s` : ''}</div>`
  if (e.kind === 'compact') return `<div class="run-meta">${icon('layers')}Compacted ${fmt(e.before)} → ${fmt(e.after)}</div>`
  if (e.kind === 'point') return `<div class="run-meta">${icon('history')}Point saved<button type="button" class="btn sm icon undo-btn" data-act="runUndo" data-point="${esc(e.point)}" data-project="${esc(e.project)}" title="Undo: bring the files back to before this message" aria-label="Undo">${icon('undo')}</button></div>`
  if (e.kind === 'check') return checkHtml(e)
  if (e.kind === 'attention') return `<div class="run-meta warn">${icon('eye')}${esc(e.text)}</div>`
  if (e.kind === 'status') return `<div class="run-meta">${icon('stop')}${esc(e.text)}</div>`
  if (e.kind === 'log') return `<div class="msg meta">${esc(e.text)}</div>`
  return ''
}

const ACTIVITY_KINDS = new Set(['tool', 'result', 'plan', 'log', 'init', 'compact', 'ask', 'answer'])
const isActivity = e => ACTIVITY_KINDS.has(e.kind)
const oneLine = (s, max = 140) => {
  const flat = String(s || '').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}

function activityLabel(e) {
  if (e.kind === 'tool') return oneLine(`${e.name}${e.text ? `: ${e.text}` : ''}`)
  if (e.kind === 'result') return e.error ? oneLine(`Error: ${e.text}`) : ''
  if (e.kind === 'plan') {
    const done = e.items.filter(i => i.done).length
    const cur = e.items.find(i => !i.done)?.text
    return oneLine(cur ? `Plan (${done}/${e.items.length}): ${cur}` : `Plan (${done}/${e.items.length} done)`)
  }
  if (e.kind === 'init') return oneLine(`Started ${e.model || 'agent'}`)
  if (e.kind === 'compact') return `Compacted ${fmt(e.before)} → ${fmt(e.after)}`
  if (e.kind === 'ask') return oneLine(`Asked: ${e.ask.kind === 'question' ? e.ask.questions.map(q => q.question).join(' · ') : e.ask.name}`)
  if (e.kind === 'answer') return oneLine(`${e.allow ? (e.name ? 'Allowed' : 'Answered') : (e.name ? 'Denied' : 'Skipped')}${e.text ? `: ${e.text}` : ''}`)
  if (e.kind === 'log') return oneLine(e.text)
  return ''
}

function activityMeta(group) {
  let steps = 0
  let label = ''
  let hasErr = false
  for (const e of group) {
    if (e.kind !== 'result' && e.kind !== 'answer') steps++
    if (e.kind === 'result' && e.error) hasErr = true
    const next = activityLabel(e)
    if (next) label = next
  }
  if (!steps) steps = group.length
  if (!label) label = oneLine(group[group.length - 1]?.text || 'Working…')
  return { steps, label, hasErr }
}

function activityHtml(group, agent) {
  const { steps, label, hasErr } = activityMeta(group)
  const countText = `${steps} step${steps === 1 ? '' : 's'}`
  return `<details class="run-activity${hasErr ? ' has-err' : ''}" data-steps="${steps}">
    <summary class="run-activity-sum">
      <span class="ra-chev">${icon('right')}</span>
      <span class="ra-count">${countText}</span>
      <span class="ra-last ellipsis" title="${esc(label)}">${esc(label)}</span>
      <span class="ra-toggle">Details</span>
    </summary>
    <div class="run-activity-body">${group.map(e => eventHtml(e, agent)).join('')}</div>
  </details>`
}

function appendStreamEvent(stream, e, agent) {
  if (!isActivity(e)) {
    stream.insertAdjacentHTML('beforeend', eventHtml(e, agent))
    return
  }
  const last = stream.lastElementChild
  if (last?.classList.contains('run-activity')) {
    $('.run-activity-body', last).insertAdjacentHTML('beforeend', eventHtml(e, agent))
    if (e.kind !== 'result' && e.kind !== 'answer') {
      const steps = Number(last.dataset.steps || 0) + 1
      last.dataset.steps = String(steps)
      $('.ra-count', last).textContent = `${steps} step${steps === 1 ? '' : 's'}`
    }
    if (e.kind === 'result' && e.error) last.classList.add('has-err')
    const label = activityLabel(e)
    if (label) {
      const el = $('.ra-last', last)
      el.textContent = label
      el.title = label
    }
  } else {
    stream.insertAdjacentHTML('beforeend', activityHtml([e], agent))
  }
}

const draftHtml = id => drafts.get(id) ? `<div class="msg assistant draft">${esc(drafts.get(id))}<span class="caret"></span></div>` : ''

function eventsHtml(list, agent) {
  const out = []
  let group = []
  const flush = () => {
    if (!group.length) return
    out.push(activityHtml(group, agent))
    group = []
  }
  for (const e of list) {
    if (isActivity(e)) group.push(e)
    else {
      flush()
      out.push(eventHtml(e, agent))
    }
  }
  flush()
  return out.join('')
}

const moreHtml = id => eventFrom.get(id) > 0 ? `<div class="run-more" data-more="${id}"><span class="spin sm"></span></div>` : ''
const streamHtml = (id, agent) => moreHtml(id) + eventsHtml(events.get(id) || [], agent) + draftHtml(id)

async function loadEvents(id) {
  if (events.has(id) && !expanded.has(id)) return
  const data = await api(`/api/runs/${id}`)
  events.set(id, data.events)
  eventFrom.set(id, data.from)
  expanded.delete(id)
}

async function loadOlder(stream) {
  const id = stream.dataset.stream
  const from = eventFrom.get(id)
  if (!from || olderReq.has(id)) return
  olderReq.add(id)
  const data = await api(`/api/runs/${id}?before=${from}`).catch(() => null)
  olderReq.delete(id)
  const more = $('.run-more', stream)
  if (!data || !more || eventFrom.get(id) !== from) return
  events.get(id)?.unshift(...data.events)
  eventFrom.set(id, data.from)
  expanded.add(id)
  const height = stream.scrollHeight
  more.insertAdjacentHTML('afterend', eventsHtml(data.events, getRunMeta(id)?.agent))
  if (!data.from) more.remove()
  stream.scrollTop += stream.scrollHeight - height
  if (data.from > 0 && stream.scrollTop < 300) loadOlder(stream)
}

function bindOlder(root) {
  $$('.run-stream', root).forEach(stream => {
    stream.addEventListener('scroll', () => {
      if (stream.scrollTop < 300) loadOlder(stream)
    }, { passive: true })
    if (stream.scrollTop < 300) loadOlder(stream)
  })
}

function headHtml(r, { compact = false, inDrawer = false } = {}) {
  const active = ACTIVE.has(r.status)
  const meta = `${shortPath(r.project)} · ${r.providerName}${r.model ? ` · ${r.model}` : ''}`
  return `<div class="run-head">
    <div class="rh-top">
      ${dot(r.agent)}
      <b class="ellipsis" title="${esc(r.title)}">${esc(r.title)}</b>
      ${active ? '' : `<button class="btn sm icon" data-act="runDelete" data-id="${r.id}" title="Delete">${icon('trash')}</button>`}
      ${inDrawer ? dockWinBtns({ sm: true }) : ''}
    </div>
    <div class="rh-sub">
      <span class="rh-path ellipsis" title="${esc(meta)}">${esc(meta)}</span>
      <div class="rh-chips">
        ${compact ? '' : `<span class="chip hide-sm">${icon('settings')}${esc(PERM_LABELS[r.agent]?.[r.permission] || r.permission)}</span>${r.effort ? `<span class="chip hide-sm" title="Think level">${icon('sparkles')}${esc(r.effort)}</span>` : ''}${r.worktree ? `<span class="chip hide-sm" title="Isolated worktree">${icon('branch')}</span>` : ''}`}
        <span class="chip" data-elapsed="${r.id}">${icon('clock')}${elapsed(r)}</span>
        ${cacheChip(r)}
        ${r.cost ? `<span class="chip" title="${fmt(tokensOf(r))} tokens">${usd(r.cost)}</span>` : tokensOf(r) ? `<span class="chip" title="In ${fmt(r.tokens.input)} · Out ${fmt(r.tokens.output)} · Cache ${fmt(r.tokens.cacheRead)}">${fmt(tokensOf(r))}</span>` : ''}
        ${r.asks?.length ? `<span class="chip warn">${icon('bell')}Needs you</span>` : statusChip(r)}
      </div>
    </div>
  </div>`
}

const clock = ms => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
const cacheLeft = c => c?.at ? c.at + (c.ttl || 5) * 60000 - Date.now() : -1
const keptTill = c => c.until > Date.now() ? new Date(c.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''
const cacheOf = r => !ACTIVE.has(r.status) && r.sessionId && r.cache?.tokens ? r.cache : null
const burnText = c => `${fmt(c.tokens)} tokens${c.cold != null ? ` ≈ ${usd(c.cold)}` : ''}`

function cacheChip(r) {
  const c = cacheOf(r)
  if (!c) return ''
  const left = cacheLeft(c)
  const kept = left > 0 && keptTill(c)
  if (kept) return `<span class="chip on" data-cache="${r.id}" title="Local cache engine keeps it warm till ${kept}${c.warm != null ? ` · reply ${usd(c.warm)}` : ''}">${icon('zap')}${kept}</span>`
  if (left > 0) return `<span class="chip ${left < 60000 ? 'warn' : 'on'}" data-cache="${r.id}" title="Prompt cache warm, replies are cheap${c.warm != null ? ` (${usd(c.warm)})` : ''}">${icon('flame')}${clock(left)}</span>`
  return `<span class="chip warn" data-cache="${r.id}" title="Cache expired. Next reply re-reads ${burnText(c)}">${icon('alert')}${fmt(c.tokens)}${c.cold != null ? ` · ${usd(c.cold)}` : ''}</span>`
}

const BIG_CHAT = 200000
const COLD_CHAT = 50000
const compactBtn = (c, id) => id && c.tokens >= BIG_CHAT ? `<button type="button" class="btn sm" data-act="runCompact" data-id="${id}" title="Summarize the chat so each reply re-reads less">${icon('layers')}Compact</button>` : ''

const freshBtn = (c, id) => id && (c.tokens >= BIG_CHAT || (cacheLeft(c) <= 0 && c.tokens >= COLD_CHAT)) ? `<button type="button" class="btn sm" data-act="runFresh" data-id="${id}" title="New session with a short summary, costs nothing">${icon('leaf')}Fresh start</button>` : ''
const sizeBtns = (c, id) => `${freshBtn(c, id)}${compactBtn(c, id)}`

export function cacheWarn(c, id) {
  if (!c) return ''
  const left = cacheLeft(c)
  const big = c.tokens >= BIG_CHAT
  if (left > 60000 || (left > 0 && keptTill(c))) return big ? `${icon('layers')}<span>Big chat · <b>${fmt(c.tokens)}</b> re-read each reply</span>${sizeBtns(c, id)}` : ''
  if (left > 0) return `${icon('timer')}<span>Cache expires in <b>${clock(left)}</b>, reply now to keep it warm</span>${sizeBtns(c, id)}`
  return `${icon('alert')}<span>Cache expired · next reply burns <b>${burnText(c)}</b>${c.warm != null ? ` <span class="muted">(warm ${usd(c.warm)})</span>` : ''}</span>${sizeBtns(c, id)}`
}

const cacheWarnHtml = r => `<div class="cache-warn" data-cachewarn="${r.id}">${cacheWarn(cacheOf(r), r.id)}</div>`

const canReply = r => ACTIVE.has(r.status) || Boolean(r.sessionId) || Boolean(r.cleared)
const replyHint = r => ACTIVE.has(r.status) ? (r.status === 'running' ? 'Working · send to steer or /command' : 'Queued · sends with the turn') : (r.sessionId || r.cleared) ? 'Reply or type / for commands' : 'No session to continue'

function questionHtml(a) {
  return `<form class="ask-card" data-ask="${esc(a.id)}">
    <div class="ask-head">${icon('bell')}<b>Question</b></div>
    ${a.questions.map((q, i) => `<div class="ask-q" data-q="${i}" ${q.multiSelect ? 'data-multi' : ''}>
      <div>${q.header ? `<span class="chip">${esc(q.header)}</span> ` : ''}${esc(q.question)}</div>
      <div class="chips">${q.options.map(o => `<button type="button" class="chip" data-opt="${esc(o.label)}" title="${esc(o.description)}">${esc(o.label)}</button>`).join('')}</div>
      <input class="input" data-other type="${q.secret ? 'password' : 'text'}" autocomplete="off" placeholder="${q.options.length ? 'Other' : 'Answer'}">
    </div>`).join('')}
    <div class="row ask-actions"><button type="button" class="btn sm" data-ans="skip">${icon('x')}Skip</button><button class="btn sm primary">${icon('send')}Answer</button></div>
  </form>`
}

const toolAskHtml = a => `<div class="ask-card" data-ask="${esc(a.id)}">
  <div class="ask-head">${icon('settings')}<b>${esc(a.name === 'ExitPlanMode' ? 'Plan ready' : a.name)}</b></div>
  ${a.name === 'ExitPlanMode' ? `<div class="md ask-plan">${md(a.text)}</div>` : `<div class="mono small ask-text">${esc(a.text)}</div>`}
  <div class="row ask-actions"><button type="button" class="btn sm" data-ans="deny">${icon('x')}Deny</button><button type="button" class="btn sm primary" data-ans="allow">${icon('check')}${a.name === 'ExitPlanMode' ? 'Approve' : 'Allow'}</button></div>
</div>`

const asksKey = r => (r.asks || []).map(a => a.id).join(',')
const asksHtml = r => (r.asks || []).map(a => a.kind === 'question' ? questionHtml(a) : toolAskHtml(a)).join('')
const asksBox = r => `<div class="run-asks" data-key="${esc(asksKey(r))}">${asksHtml(r)}</div>`

function sendAnswer(id, card, body) {
  $$('button', card).forEach(b => (b.disabled = true))
  run(api(`/api/runs/${id}/answer`, { method: 'POST', body: { askId: card.dataset.ask, ...body } })).catch(() => $$('button', card).forEach(b => (b.disabled = false)))
}

function bindAsks(root) {
  if (root.dataset.asksBound) return
  root.dataset.asksBound = '1'
  root.addEventListener('click', e => {
    const opt = e.target.closest('[data-opt]')
    if (opt) {
      const q = opt.closest('.ask-q')
      if (!q.hasAttribute('data-multi')) $$('[data-opt]', q).forEach(b => b !== opt && b.classList.remove('on'))
      return opt.classList.toggle('on')
    }
    const btn = e.target.closest('[data-ans]')
    if (!btn) return
    const card = btn.closest('.ask-card')
    sendAnswer(card.closest('[data-run]').dataset.run, card, { allow: btn.dataset.ans === 'allow' })
  })
  root.addEventListener('submit', e => {
    const card = e.target.closest('.ask-card')
    if (!card) return
    e.preventDefault()
    const answers = $$('.ask-q', card).map(q => [...$$('[data-opt].on', q).map(b => b.dataset.opt), $('[data-other]', q).value.trim()].filter(Boolean))
    if (answers.every(a => !a.length)) return toast('Pick an answer', 'bad')
    sendAnswer(card.closest('[data-run]').dataset.run, card, { answers })
  })
}

function replyHtml(r, opts) {
  const active = ACTIVE.has(r.status)
  const open = active || r.sessionId || r.cleared
  return `<form class="run-reply" data-id="${r.id}">
    ${cacheWarnHtml(r)}
    ${promptBox({
      above: attachList(),
      field: `<textarea rows="2" placeholder="${replyHint(r)}" ${open ? '' : 'disabled'}></textarea>`,
      tools: attachButton(),
      options: opts?.compact ? '' : cfgHtml(r),
      actions: `<button type="button" class="btn danger sm icon stop-btn" data-act="runStop" data-id="${r.id}" title="Stop" aria-label="Stop"${active ? '' : ' hidden'}>${icon('stop')}</button>${sendButton({ attrs: canReply(r) ? '' : 'disabled' })}`
    })}
  </form>`
}

const cfgKey = r => [r.agent, r.providerId, r.model, r.effort, ACTIVE.has(r.status)].join('|')

function cfgHtml(r) {
  if (!options) return ''
  const busy = ACTIVE.has(r.status)
  const models = options.providers.find(p => p.id === r.providerId)?.models || []
  const def = options.defaults?.[r.agent]
  return `<div class="run-cfg" data-key="${esc(cfgKey(r))}">
    <select data-cfg="agent" title="${busy ? 'Wait for the turn to end' : 'Switch agent'}" ${busy ? 'disabled' : ''}>${Object.keys(options.permissions).map(a => `<option value="${a}" ${a === r.agent ? 'selected' : ''}>${esc(agentName(a))}</option>`).join('')}</select>
    ${modelSelect(models, r.model || '', def ? `Default (${def})` : 'Default model', 'data-cfg="model"', r.agent)}
    <label class="run-think" title="Think level">${icon('sparkles')}${effortSelect(options, r.agent, r.effort || '', 'data-cfg="effort"')}</label>
  </div>`
}

function panelHtml(r, opts) {
  return `<div class="run-panel${ACTIVE.has(r.status) ? ' is-running' : ''}" data-run="${r.id}">${headHtml(r, opts)}<div class="run-bar">${usageStripHtml(r)}</div><div class="run-stream" data-stream="${r.id}">${streamHtml(r.id, r.agent)}</div>${asksBox(r)}${replyHtml(r, opts)}</div>`
}

const scrollDown = el => {
  if (el) el.scrollTop = el.scrollHeight
}

function bindReply(root) {
  $$('.run-reply', root).forEach(form => {
    const ta = $('textarea', form)
    const files = bindAttach({ button: $('.attach-btn', form), list: $('.attach-list', form), field: ta })
    bindSlashCommands(ta, {
      getAgent: () => getRunMeta(form.dataset.id)?.agent || 'claude',
      getProject: () => getRunMeta(form.dataset.id)?.project || '',
      placement: 'above',
      allowHub: true,
      onSubmit: () => form.requestSubmit()
    })
    ta.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        form.requestSubmit()
      }
    })
    form.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || !e.target.matches('input[data-cfg]')) return
      e.preventDefault()
      e.target.blur()
    })
    form.addEventListener('submit', async e => {
      e.preventDefault()
      const text = ta.value.trim()
      const btn = $('.prompt-send', form)
      if ((!text && !files.count()) || btn.disabled) return
      if (files.busy()) return toast('Still uploading', 'bad')
      btn.disabled = true
      const out = await run(api(`/api/runs/${form.dataset.id}/reply`, { method: 'POST', body: { text, spoken: wasDictated(text), attachments: files.paths() } })).catch(() => null)
      if (!out) return (btn.disabled = !canReply(getRunMeta(form.dataset.id) || {}))
      files.clear()
      ta.value = ''
    })
  })
}

function refreshPanel(id) {
  const r = getRunMeta(id)
  $$(`.run-panel[data-run="${id}"]`).forEach(panel => {
    if (!r) return panel.remove()
    panel.classList.toggle('is-running', ACTIVE.has(r.status))
    const compact = panel.closest('.run-grid') != null
    const inDrawer = panel.closest('.run-drawer') != null
    const head = $('.run-head', panel)
    head.outerHTML = headHtml(r, { compact, inDrawer })
    const form = $('.run-reply', panel)
    const ta = $('textarea', form)
    ta.placeholder = replyHint(r)
    ta.disabled = !(ACTIVE.has(r.status) || r.sessionId || r.cleared)
    $('.cache-warn', form).innerHTML = cacheWarn(cacheOf(r), id)
    const stopBtn = $('.stop-btn', form)
    if (stopBtn) stopBtn.hidden = !ACTIVE.has(r.status)
    $('.prompt-send', form).disabled = !canReply(r)
    const asks = $('.run-asks', panel)
    if (asks.dataset.key !== asksKey(r)) asks.outerHTML = asksBox(r)
    const cfg = $('.run-cfg', panel)
    if (cfg && cfg.dataset.key !== cfgKey(r)) cfg.outerHTML = cfgHtml(r)
    const usage = $('.run-usage', panel)
    if (usage.dataset.runUsage !== r.agent) {
      usage.outerHTML = usageStripHtml(r)
      refreshQuota(r.agent)
    }
    if (inDrawer) {
      const dr = panel.closest('.run-drawer')
      const sub = $('.drawer-head .small', dr)
      if (sub) sub.textContent = agentName(r.agent)
      syncPopupBtns(dr)
      updateWindowMeta(dr)
    }
  })
}

async function changeConfig(el) {
  const id = el.closest('[data-run]')?.dataset.run
  const r = getRunMeta(id)
  if (!r) return
  const f = el.dataset.cfg
  let body = { [f]: el.value }
  if (f === 'agent') {
    const prefs = agentPrefs(r.project, el.value)
    body = { agent: el.value, providerId: prefs.providerId || '', model: prefs.model || '', effort: prefs.effort || '', permission: prefs.permission || 'auto' }
  }
  el.disabled = true
  const out = await run(api(`/api/runs/${id}/config`, { method: 'POST', body })).catch(() => null)
  el.disabled = false
  if (!out) el.value = r[f] || ''
}

document.addEventListener('change', e => {
  const el = e.target.closest?.('.run-cfg [data-cfg]')
  if (el) changeConfig(el)
})

export const CHAT_OPENED = 'aion:chat'

export async function openRunDrawer(id, { forceDock = false } = {}) {
  dispatchEvent(new Event(CHAT_OPENED))
  if (focusWindowByKey(`run:${id}`)) return
  const r = getRunMeta(id)
  if (!r) return toast('Run not found', 'bad')
  const d = drawer(r.title, loading(), { sub: esc(agentName(r.agent)), docked: true, cls: 'run-drawer', forceDock })
  d.dataset.run = id
  renderTaskbar()
  await Promise.all([loadEvents(id).catch(() => {}), loadOptions().catch(() => null)])
  const body = $('.drawer-body', d)
  if (!body || !d.isConnected || getRunMeta(id) == null) return
  body.innerHTML = panelHtml(getRunMeta(id), { inDrawer: true })
  syncPopupBtns(d)
  updateWindowMeta(d)
  refreshQuota(getRunMeta(id).agent)
  if (!ACTIVE.has(getRunMeta(id).status)) markRead(id)
  $$('.run-stream', body).forEach(scrollDown)
  bindOlder(body)
  bindReply(body)
  bindAsks(body)
}

const queued = new Map()
let frame = 0

function paintStreams() {
  frame = 0
  for (const [id, fresh] of queued) {
    const meta = getRunMeta(id)
    const draft = drafts.get(id)
    $$(`[data-stream="${id}"]`).forEach(stream => {
      const stick = stream.scrollTop + stream.clientHeight >= stream.scrollHeight - 40
      let box = $('.draft', stream)
      if (fresh.length) {
        box?.remove()
        box = null
        for (const e of fresh) appendStreamEvent(stream, e, meta?.agent)
      }
      if (draft && box) box.firstChild.nodeValue = draft
      else if (draft) stream.insertAdjacentHTML('beforeend', draftHtml(id))
      else box?.remove()
      if (stick) scrollDown(stream)
    })
  }
  queued.clear()
}

subscribe('run.event', ({ id, event }) => {
  const list = events.get(id)
  if (!queued.has(id)) queued.set(id, [])
  if (event.kind === 'delta') drafts.set(id, (drafts.get(id) || '') + event.text)
  else {
    if (event.kind === 'text' || event.kind === 'done' || event.kind === 'error' || event.kind === 'attention') drafts.delete(id)
    if (list) {
      list.push(event)
      queued.get(id).push(event)
    }
  }
  frame ||= requestAnimationFrame(paintStreams)
})

subscribe('run.reset', ({ id, events: nextEvents }) => {
  events.set(id, nextEvents || [])
  eventFrom.set(id, 0)
  drafts.delete(id)
  const meta = getRunMeta(id)
  $$(`[data-stream="${id}"]`).forEach(stream => {
    stream.innerHTML = streamHtml(id, meta?.agent)
    scrollDown(stream)
  })
})

subscribe('run.update', ({ run: r }) => {
  if (!$(`[data-run="${r.id}"]`)) return
  refreshPanel(r.id)
  if (!ACTIVE.has(r.status)) {
    if (!document.hidden) markRead(r.id)
    refreshQuota(r.agent, true)
  } else paintQuotaStrip(r.agent)
})

subscribe('changed', msg => {
  if (msg.topic === 'quotas' && msg.agent && $$(`[data-run-usage="${msg.agent}"]`).length) refreshQuota(msg.agent, true)
})

on('quotaRefresh', el => refreshQuota(el.dataset.agent, true))

subscribe('run.delete', ({ id }) => {
  events.delete(id)
  eventFrom.delete(id)
  expanded.delete(id)
  if ($(`.run-drawer [data-run="${id}"]`)) closeLayer()
})

setInterval(() => {
  if (document.hidden) return
  $$('[data-elapsed]').forEach(el => {
    const r = getRunMeta(el.dataset.elapsed)
    if (r && ACTIVE.has(r.status)) el.innerHTML = `${icon('clock')}${elapsed(r)}`
  })
  $$('[data-cache]').forEach(el => {
    const r = getRunMeta(el.dataset.cache)
    const html = r ? cacheChip(r) : ''
    if (html !== el.outerHTML) el.outerHTML = html
  })
  $$('[data-cachewarn]').forEach(el => {
    const r = getRunMeta(el.dataset.cachewarn)
    const html = r ? cacheWarn(cacheOf(r), r.id) : ''
    if (html !== el.innerHTML) el.innerHTML = html
  })
}, 1000)

on('runOpen', el => openRunDrawer(el.dataset.id))
on('msgCopy', el => {
  const entry = msgStore.get(el.dataset.mid)
  if (!entry) return
  copyText(entry.text, el)
})
on('msgEdit', el => {
  const msg = el.closest('.msg.user')
  const panel = el.closest('[data-run]')
  const id = panel?.dataset.run
  const r = getRunMeta(id)
  if (!msg || !id || !r) return
  if (ACTIVE.has(r.status)) return toast('Stop the run before editing a message', 'bad')
  if ($('.msg-edit-box', msg)) return
  const entry = msgStore.get(el.dataset.mid) || { text: $('.msg-body', msg)?.textContent || '', t: Number(msg.dataset.t) || 0 }
  const bodyEl = $('.msg-body', msg)
  if (bodyEl) bodyEl.hidden = true
  const box = document.createElement('form')
  box.className = 'msg-edit-box'
  box.innerHTML = promptBox({
    field: '<textarea class="msg-edit-ta" rows="3"></textarea>',
    tools: micButton(),
    actions: `<button type="button" class="btn sm" data-edit-cancel>Cancel</button>${sendButton({ label: 'Resend', title: 'Resend (⌘ Enter)', attrs: 'type="submit"' })}`
  })
  const ta = $('textarea', box)
  ta.value = entry.text
  const closeEdit = () => {
    box.remove()
    if (bodyEl) bodyEl.hidden = false
  }
  $('[data-edit-cancel]', box).addEventListener('click', closeEdit)
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault()
      closeEdit()
    } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault()
      box.requestSubmit()
    }
  })
  box.addEventListener('submit', async e => {
    e.preventDefault()
    const nextText = ta.value.trim()
    if (!nextText) return toast('Write a message', 'bad')
    const btn = $('button[type="submit"]', box)
    btn.disabled = true
    const out = await run(api(`/api/runs/${id}/edit`, { method: 'POST', body: { t: entry.t, text: nextText, spoken: wasDictated(nextText) } })).catch(() => null)
    if (!out) {
      btn.disabled = false
      return
    }
    box.remove()
  })
  msg.append(box)
  ta.focus()
  ta.setSelectionRange(ta.value.length, ta.value.length)
})
on('runCompact', el => run(api(`/api/runs/${el.dataset.id}/reply`, { method: 'POST', body: { text: '/compact' } }), 'Compacting'))
on('runFresh', el => run(api(`/api/runs/${el.dataset.id}/reply`, { method: 'POST', body: { text: '/fresh' } }), 'Fresh start ready'))
on('runUndo', el => run(api('/api/tools/safety.undo', { method: 'POST', body: { input: { project: el.dataset.project, point: el.dataset.point }, by: 'you' } })))
on('runStop', el => run(api(`/api/runs/${el.dataset.id}/stop`, { method: 'POST' }), 'Stopping'))
on('runDelete', async el => {
  if (!await confirmBox('Delete run', 'Delete this run and its log? The agent session stays in History.')) return
  await run(api(`/api/runs/${el.dataset.id}`, { method: 'DELETE' }), 'Deleted')
  closeLayer()
})

function agentRow(o, row = {}) {
  const agent = row.agent || 'claude'
  const providers = o.providers.filter(p => p.agent === agent)
  const provider = providers.find(p => p.id === row.providerId) || providers[0]
  const def = o.defaults[agent]
  const models = provider?.models || []
  const model = row.model ?? ''
  return `<div class="agent-row" data-row>
    <select data-f="agent">${['claude', 'codex', 'antigravity'].map(a => `<option value="${a}" ${a === agent ? 'selected' : ''}>${esc(agentName(a))}</option>`).join('')}</select>
    <select data-f="providerId">${providers.map(p => `<option value="${p.id}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    ${modelSelect(models, model, def ? `Default (${def})` : 'Default model', 'data-f="model"', agent)}
    <select data-f="permission">${o.permissions[agent].map(p => `<option value="${p}" ${p === (row.permission || 'auto') ? 'selected' : ''}>${esc(PERM_LABELS[agent][p])}</option>`).join('')}</select>
    ${effortSelect(o, agent, row.effort)}
    <button type="button" class="btn sm icon" data-rm title="Remove">${icon('x')}</button>
  </div>`
}

const rowValue = row => Object.fromEntries($$('[data-f]', row).map(f => [f.dataset.f, f.value.trim()]))

export async function openNewRun(prefill = {}) {
  const [o, projects, sessions] = await Promise.all([loadOptions(true), api('/api/projects/known'), api('/api/sessions')])
  const startProject = prefill.project || ''
  const savedRow = (project, agent) => agent ? agentPrefs(project, agent) : projectPrefs(project)
  const rows = (prefill.agents || [{ agent: prefill.agent }]).map(r => ({ ...savedRow(startProject, r.agent), ...Object.fromEntries(Object.entries(r).filter(([, v]) => v)) }))
  const hasWrap = Boolean(prefill.preset || prefill.postset)
  const wrapHint = hasWrap
    ? `<div class="row small muted" style="gap:8px;margin-top:4px"><label class="row" style="gap:6px;cursor:pointer"><input type="checkbox" id="rwrap" checked>Auto-add preset &amp; postset instructions on Start</label><button type="button" class="btn sm" id="rwrapview" style="padding:2px 8px">Preview</button></div><div id="rwrapprev" class="small mono muted" style="display:none;margin-top:6px;padding:8px;border:1px solid var(--line);border-radius:6px;max-height:140px;overflow:auto;white-space:pre-wrap">${prefill.preset ? `<b>[Preset]</b>\n${esc(prefill.preset)}` : ''}${prefill.preset && prefill.postset ? '\n\n' : ''}${prefill.postset ? `<b>[Postset]</b>\n${esc(prefill.postset)}` : ''}</div>`
    : ''
  const m = modal('New run', `
    <div class="field"><label>${icon('folder')} Project</label><input class="input mono" id="rproject" list="rprojects" value="${esc(startProject)}" placeholder="Auto pick"><datalist id="rprojects">${projects.filter(p => p.exists !== false).map(p => `<option value="${esc(p.path)}">${esc(p.name)}</option>`).join('')}</datalist><div class="chips" id="rpick" role="group" aria-label="Which project?" hidden></div></div>
    <div class="field"><label for="rprompt">${icon('msg')} Prompt</label>${promptBox({
      above: attachList(),
      field: `<textarea id="rprompt" rows="5" placeholder="${esc(prefill.placeholder || 'What should the agent do?')}">${esc(prefill.prompt || '')}</textarea>`,
      tools: attachButton(),
      isRoomy: true
    })}${wrapHint}</div>
    <div class="field"><label>${icon('bot')} Agents</label><div id="rrows">${rows.map(r => agentRow(o, r)).join('')}</div>
      <button type="button" class="btn sm" id="radd" style="width:fit-content;margin-top:6px">${icon('plus')}Add agent</button></div>
    <div class="row" style="gap:16px;flex-wrap:wrap">
      <label class="row small" style="gap:8px"><button type="button" class="switch" id="rworktree"></button>${icon('branch')}Isolated worktree</label>
      <label class="row small" style="gap:8px;flex:1;min-width:220px" id="rresumewrap">${icon('history')}<select id="rresume" style="height:32px"></select></label>
    </div>
    <div class="cache-warn" id="rcache"></div>`, `<label class="small muted row" style="gap:6px;order:-1;margin-right:auto" title="Runs at once">${icon('zap')}<select id="rparallel" style="width:64px;height:34px">${[1, 2, 3, 4, 5, 6, 8].map(n => `<option ${n === o.maxParallel ? 'selected' : ''}>${n}</option>`).join('')}</select></label><button type="button" class="btn" data-act="providers">${icon('globe')}<span class="hide-sm">Providers</span></button><button class="btn primary" id="ok">${icon('play')}Start</button>`)
  $('#rparallel', m).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { maxParallel: Number(e.target.value) } }), `Up to ${e.target.value} at once`))
  m.classList.add('wide')
  const rowsEl = $('#rrows', m)
  const wt = $('#rworktree', m)
  const sync = () => {
    const all = $$('[data-row]', m)
    if (all.length > 1 && !wt.dataset.touched) wt.classList.add('on')
    all.forEach(r => {
      $('[data-rm]', r).style.visibility = all.length > 1 ? 'visible' : 'hidden'
    })
    const single = all.length === 1
    $('#rresumewrap', m).style.display = single ? '' : 'none'
    if (!single) return
    const agent = rowValue(all[0]).agent
    const project = $('#rproject', m).value.trim()
    const list = sessions.filter(s => s.agent === agent && project && shortPath(s.project) === shortPath(project.replace(/\/$/, ''))).slice(0, 15)
    const current = $('#rresume', m).value || prefill.resume || ''
    const sid = s => s.agent === 'claude' ? (s.file || '').split('/').pop().replace(/\.jsonl$/, '') : s.session
    $('#rresume', m).innerHTML = `<option value="">New session</option>${list.map(s => `<option value="${esc(sid(s))}" ${sid(s) === current ? 'selected' : ''}>↻ ${esc((s.title || s.firstPrompt || 'Session').slice(0, 60))} · ${ago(s.end)}</option>`).join('')}${current && !list.some(s => sid(s) === current) ? `<option value="${esc(current)}" selected>↻ ${esc(current.slice(0, 12))}…</option>` : ''}`
  }
  const resumeInfo = async () => {
    const box = $('#rcache', m)
    const sid = $('#rresume', m).value
    const all = $$('[data-row]', m)
    box.innerHTML = ''
    if (!sid || all.length !== 1) return
    const c = await api(`/api/sessions/${rowValue(all[0]).agent}/context?id=${encodeURIComponent(sid)}`).catch(() => null)
    if ($('#rresume', m).value === sid && c) box.innerHTML = cacheWarn(c)
  }
  $('#rresume', m).addEventListener('change', resumeInfo)
  rowsEl.addEventListener('change', e => {
    const row = e.target.closest('[data-row]')
    if (e.target.dataset.f === 'agent' || e.target.dataset.f === 'providerId') {
      const v = rowValue(row)
      row.outerHTML = agentRow(o, e.target.dataset.f === 'agent' ? savedRow($('#rproject', m).value, v.agent) : { ...v, model: '' })
    }
    sync()
  })
  rowsEl.addEventListener('click', e => {
    if (!e.target.closest('[data-rm]')) return
    e.target.closest('[data-row]').remove()
    sync()
  })
  $('#radd', m).onclick = () => {
    const last = $$('[data-row]', m).pop()
    const opts = ['claude', 'codex', 'antigravity']; const agent = opts[(opts.indexOf(last && rowValue(last).agent) + 1) % opts.length]
    rowsEl.insertAdjacentHTML('beforeend', agentRow(o, { agent }))
    sync()
  }
  wt.onclick = () => {
    wt.dataset.touched = '1'
    wt.classList.toggle('on')
  }
  if (prefill.worktree) wt.classList.add('on')
  $('#rproject', m).addEventListener('change', () => {
    const all = $$('[data-row]', m)
    if (all.length === 1) all[0].outerHTML = agentRow(o, savedRow($('#rproject', m).value))
    sync()
    resumeInfo()
  })
  sync()
  resumeInfo()
  bindSlashCommands($('#rprompt', m), {
    getAgent: () => rowValue($$('[data-row]', m)[0] || m).agent || 'claude',
    getProject: () => $('#rproject', m).value.trim(),
    placement: 'below',
    allowHub: false
  })
  if (hasWrap) {
    $('#rwrapview', m).onclick = () => {
      const box = $('#rwrapprev', m)
      box.style.display = box.style.display === 'none' ? '' : 'none'
    }
  }
  $('#rprompt', m).focus()
  const files = bindAttach({ button: $('.attach-btn', m), list: $('.attach-list', m), field: $('#rprompt', m), items: prefill.files || [] })
  const askProject = candidates => {
    const box = $('#rpick', m)
    box.innerHTML = candidates.map(place => `<button type="button" class="chip ch-pick" data-place="${esc(place)}">${icon('folder')}${esc(place.split('/').pop())}</button>`).join('')
    box.hidden = !candidates.length
    toast('Pick a project', 'bad')
  }
  const findProject = async prompt => {
    const typed = $('#rproject', m).value.trim()
    if (typed || !prompt.trim()) return typed
    const { project, candidates = [] } = await pickProject(prompt, projects.filter(({ exists }) => exists !== false))
    if (!project) askProject(candidates)
    return project
  }
  $('#rpick', m).addEventListener('click', e => {
    const place = e.target.closest('[data-place]')?.dataset.place
    if (!place) return
    $('#rproject', m).value = place
    $('#rpick', m).hidden = true
    sync()
    $('#ok', m).click()
  })
  $('#ok', m).onclick = async () => {
    if (files.busy()) return toast('Still uploading', 'bad')
    const start = $('#ok', m)
    start.disabled = true
    const project = await run(findProject($('#rprompt', m).value)).catch(() => null)
    start.disabled = false
    if (project === null || project === undefined) return
    const agents = $$('[data-row]', m).map(rowValue)
    const raw = $('#rprompt', m).value.trim()
    const useWrap = hasWrap && $('#rwrap', m).checked
    const prompt = useWrap ? [prefill.preset, raw, prefill.postset].filter(Boolean).join('\n\n') : $('#rprompt', m).value
    const body = { project, prompt, spoken: wasDictated(raw), attachments: files.paths(), worktree: wt.classList.contains('on'), resume: agents.length === 1 ? $('#rresume', m).value || null : null, source: prefill.source || null, agents }
    const out = await run(api('/api/runs', { method: 'POST', body })).catch(() => null)
    if (!out) return
    state.ui.lastProject = project
    saveAiPrefs(project, agents)
    toast(`Started ${out.length} run${out.length > 1 ? 's' : ''}`)
    files.clear()
    closeLayer()
    openRunDrawer(out[0].id)
  }
}

on('runNew', () => openNewRun())

on('providers', async () => {
  const o = await loadOptions(true)
  const m = modal('Providers', `
    <div class="list" style="margin-bottom:14px">${o.providers.map(p => `
      <div class="item" style="cursor:default">${dot(p.agent)}
        <div class="col" style="flex:1;min-width:0"><b>${esc(p.name)}</b><span class="small muted ellipsis">${esc(agentName(p.agent))}${p.baseUrl ? ` · ${esc(p.baseUrl)}` : p.local ? ' · local' : ' · login'}${p.models.length ? ` · ${p.models.length} models` : ''}</span></div>
        ${p.hasKey ? `<span class="chip ok">${icon('check')}key</span>` : ''}
        ${p.builtin ? '<span class="chip">Built in</span>' : `<button class="btn sm icon danger" data-pdel="${esc(p.id)}" title="Delete">${icon('trash')}</button>`}
      </div>`).join('')}</div>
    <div class="section-title">${icon('plus')}Add provider</div>
    <div class="grid g2" style="gap:10px">
      <div class="field"><label>Agent</label><select id="pagent"><option value="claude">Claude Code</option><option value="codex">Codex</option><option value="antigravity">Google Antigravity</option></select></div>
      <div class="field"><label>Name</label><input class="input" id="pname" placeholder="OpenRouter"></div>
    </div>
    <div class="field"><label>Base URL</label><input class="input mono" id="purl" placeholder="https://"></div>
    <div class="field"><label>API key</label><input class="input mono" id="pkey" type="password" autocomplete="off"></div>
    <div class="field"><label>Models</label><input class="input mono" id="pmodels" placeholder="model-a, model-b"></div>
    <div class="field" id="pclaude"><label>Auth</label><select id="pauth"><option value="bearer">Bearer token</option><option value="x-api-key">x-api-key</option></select></div>
    <div class="field" id="pcodex" hidden><label>API style</label><select id="pwire"><option value="responses">Responses</option><option value="chat">Chat completions</option></select></div>`,
  `<button class="btn primary" id="ok">${icon('save')}Save</button>`)
  $('#pagent', m).onchange = e => {
    $('#pclaude', m).hidden = e.target.value !== 'claude'
    $('#pcodex', m).hidden = e.target.value !== 'codex'
  }
  $$('[data-pdel]', m).forEach(b => b.onclick = async () => {
    await run(api('/api/providers', { method: 'DELETE', body: { id: b.dataset.pdel } }), 'Deleted')
    closeLayer()
    options = null
  })
  $('#ok', m).onclick = async () => {
    const body = { agent: $('#pagent', m).value, name: $('#pname', m).value, baseUrl: $('#purl', m).value, key: $('#pkey', m).value, models: $('#pmodels', m).value, authHeader: $('#pauth', m).value, wireApi: $('#pwire', m).value }
    const out = await run(api('/api/providers', { method: 'POST', body }), 'Provider saved').catch(() => null)
    if (!out) return
    options = null
    closeLayer()
  }
})

const TASK_PROMPT = (text, project, file) => `Work on this task in ${project}:\n${text}\n\nRead PLAN.md and ${file || 'TASKS.md'} first. Tick the task in ${file || 'TASKS.md'} when it is done.`
const FOLLOW_PROMPT = (text, file) => `Follow up on this item:\n${text}\n\nThe context is in ${file}. Read it first. Tick the item there when it is done.`

on('runTask', el => openNewRun({ project: el.dataset.project, prompt: TASK_PROMPT(el.dataset.text, el.dataset.project, el.dataset.file), source: { kind: 'task', label: el.dataset.text, file: el.dataset.file } }))
on('runFollowup', el => openNewRun({ project: el.dataset.project, prompt: FOLLOW_PROMPT(el.dataset.text, el.dataset.file), source: { kind: 'followup', label: el.dataset.text, file: el.dataset.file } }))
on('runProject', el => openNewRun({ project: el.dataset.project }))
on('askLines', el => {
  const box = el.closest('.drawer')
  const sel = box?.editor?.selection()
  const dirty = box?.querySelector('#save') && !box.querySelector('#save').disabled
  if (dirty && !window.confirm('Discard unsaved changes?')) return
  openNewRun({ prompt: askPrompt(el.dataset.path, sel) })
})
on('runLog', el => openNewRun({ project: el.dataset.project, prompt: `Continue the work recorded in ${el.dataset.file}. Read it first, then do the open follow-ups.`, source: { kind: 'log', label: el.dataset.title, file: el.dataset.file } }))
on('continueSession', el => {
  const { agent, id, project, sid } = el.dataset
  const sessionId = sid || (agent === 'claude' ? id.split('/').pop().replace(/\.jsonl$/, '') : (id.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/) || [])[1])
  openNewRun({ project, agents: [{ agent }], resume: sessionId })
})
