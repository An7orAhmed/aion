import { icon } from './icons.js'
import { modelSelect } from './runs.js'
import { $, toast, api, esc, fmt, usd, run, confirmBox } from './core.js'
import { pages, top, on, state, renderSide } from './shared.js'
import { prefs, setPref } from './prefs.js'
import { tung, askPermission } from './notify.js'
import { THEMES, accentSwatches, currentTheme, currentAccent, hasCustomAccent, setTheme, setAccent } from './appearance.js'
import { setGlobalAi, setLearnAi } from './aiprefs.js'
import { allProcs, allRuns, ACTIVE } from './live.js'

const sw = key => `<button type="button" class="switch ${prefs()[key] ? 'on' : ''}" data-act="prefToggle" data-key="${key}"></button>`
const chip = (key, ic, label) => `<button type="button" class="chip ${prefs()[key] ? 'on' : ''}" data-act="prefToggle" data-key="${key}">${icon(ic)}${label}</button>`
const row = (ic, label, control) => `<div class="set-row">${icon(ic, 'muted')}<span class="set-label">${label}</span>${control}</div>`

function permissionChip() {
  if (!('Notification' in window)) return '<span class="chip">Not supported</span>'
  const state = Notification.permission
  if (state === 'granted') return `<span class="chip ok">${icon('check')}Allowed</span>`
  if (state === 'denied') return `<span class="chip bad" title="Allow it in the browser site settings">${icon('alert')}Blocked</span>`
  return `<button class="btn sm" data-act="prefAsk">${icon('bell')}Allow</button>`
}

const SECTIONS = [
  ['general', 'settings', 'General'],
  ['appearance', 'palette', 'Appearance'],
  ['ai', 'sparkles', 'AI'],
  ['notifications', 'bell', 'Notifications'],
  ['toasts', 'msg', 'Toasts'],
  ['runs', 'bot', 'Runs'],
  ['cache', 'zap', 'Cache engine']
]
let section = SECTIONS[0][0]

function appearanceHtml() {
  const theme = currentTheme()
  const accent = currentAccent(theme)
  const custom = hasCustomAccent(theme)
  const swatches = accentSwatches(theme)
  const known = swatches.some(([c]) => c.toLowerCase() === accent.toLowerCase())
  return `<div class="card">
    <h3>${icon('palette')}Appearance</h3>
    ${[['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']].map(([mode, mic, mlabel]) => `<div class="theme-group">${icon(mic)}${mlabel}</div>
    <div class="theme-picks">${THEMES.filter(t => t[3] === mode).map(([id, ic, label]) => `<button type="button" class="theme-pick ${id === theme ? 'on' : ''}" data-act="pickTheme" data-theme="${id}">
      <span class="theme-prev tp-${id}"><i></i><i></i><i></i></span>
      <span class="row">${icon(ic)}${label}</span>
    </button>`).join('')}</div>`).join('')}
    ${row('target', theme === 'jarvis' ? 'HUD color' : 'Accent color', `<div class="hud-swatches">${swatches.map(([c, label]) => `<button type="button" class="hud-sw ${c.toLowerCase() === accent.toLowerCase() ? 'on' : ''}" style="--c:${c}" title="${label}" data-act="pickAccent" data-color="${c}"></button>`).join('')}<label class="hud-sw custom ${custom && !known ? 'on' : ''}" title="Custom" style="--c:${accent}"><input type="color" id="accentcustom" value="${accent}"></label>${custom ? `<button type="button" class="btn sm" data-act="resetAccent" title="Reset to theme default">Reset</button>` : ''}</div>`)}
  </div>`
}

function notificationsHtml(p) {
  return `<div class="card">
    <h3>${icon('bell')}Notifications</h3>
    ${row('volume', 'Sound', sw('sound'))}
    ${row('sliders', 'Volume', `<input type="range" min="0" max="1" step="0.05" value="${p.volume}" id="prefvol" ${p.sound ? '' : 'disabled'}><button class="btn sm icon" data-act="prefTest" title="Test">${icon('play')}</button>`)}
    ${row('laptop', 'System popup', `${permissionChip()}${sw('system')}`)}
    ${row('target', 'Notify on', `<div class="chips">${chip('onDone', 'check', 'Done')}${chip('onFailed', 'alert', 'Failed')}${chip('onStopped', 'stop', 'Stopped')}</div>`)}
    ${row('filter', 'From', `<div class="chips">${chip('fromRuns', 'bot', 'AI runs')}${chip('fromTasks', 'terminal', 'Tasks')}</div>`)}
  </div>`
}

function toastsHtml(p) {
  return `<div class="card">
    <h3>${icon('msg')}Toasts</h3>
    ${row('layers', 'Stack', sw('stack'))}
    ${row('clock', 'Auto dismiss', sw('autoDismiss'))}
    ${row('timer', 'After', `<select id="prefsec" ${p.autoDismiss ? '' : 'disabled'}>${[2, 3, 4, 6, 8, 12, 20].map(n => `<option value="${n}" ${n === p.dismissSeconds ? 'selected' : ''}>${n}s</option>`).join('')}</select>`)}
    ${row('list', 'Max shown', `<select id="prefmax">${[1, 3, 5, 8].map(n => `<option value="${n}" ${n === p.maxToasts ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
    ${row('eye', 'Preview', `<button class="btn sm" data-act="prefPreview">${icon('play')}Show</button>`)}
  </div>`
}

const ago2 = ms => {
  const m = Math.floor(ms / 60000)
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
}

async function loadGeneral() {
  const el = $('#genset')
  const [s, cfg] = await Promise.all([api('/api/service').catch(() => null), api('/api/settings').catch(() => null)])
  if (!el?.isConnected || !s) return
  const bizOn = cfg ? cfg.businessEnabled !== false : state.businessEnabled !== false
  state.businessEnabled = bizOn
  el.innerHTML = `<h3>${icon('settings')}General</h3>
    ${row('store', 'Business page', `<button type="button" class="switch ${bizOn ? 'on' : ''}" data-act="bizPageToggle" aria-label="Toggle Business page"></button>`)}
    ${row('pulse', 'Service', `<div class="chips"><span class="chip ${s.managed ? 'ok' : ''}">${icon(s.managed ? 'check' : 'alert')}${s.managed ? 'Background service' : 'Manual'}</span><span class="chip">${icon('clock')}Up ${ago2(Date.now() - s.startedAt)}</span><span class="chip">pid ${s.pid}</span><span class="chip">Node ${esc(s.node.replace(/^v/, ''))}</span></div>`)}
    ${row('refresh', 'Restart Agent Hub', `<button class="btn sm danger" data-act="svcRestart" ${s.managed ? '' : 'disabled title="Only for the background service"'}>${icon('power')}Restart</button>`)}`
}

on('bizPageToggle', async () => {
  const next = !state.businessEnabled
  const saved = await run(api('/api/settings', { method: 'PUT', body: { businessEnabled: next } }), next ? 'Business page enabled' : 'Business page hidden').catch(() => null)
  if (!saved) return
  state.businessEnabled = saved.businessEnabled !== false
  renderSide('settings')
  loadGeneral()
})

on('svcRestart', async el => {
  const procs = allProcs().filter(p => p.status === 'running').length
  const runs = allRuns().filter(r => ACTIVE.has(r.status)).length
  const ok = await confirmBox('Restart Agent Hub?', procs || runs ? `Stops ${procs} running command${procs === 1 ? '' : 's'} and ${runs} AI run${runs === 1 ? '' : 's'}.` : 'Takes a few seconds.', 'Restart')
  if (!ok) return
  const before = await api('/api/service/restart', { method: 'POST' }).catch(e => (toast(e.message, 'bad'), null))
  if (!before) return
  el.disabled = true
  el.innerHTML = '<span class="spin"></span>Restarting'
  const started = Date.now()
  for (;;) {
    await new Promise(r => setTimeout(r, 1000))
    const now = await api('/api/service').catch(() => null)
    if (now && now.pid !== before.pid) return location.reload()
    if (Date.now() - started > 60000) return toast('Service did not come back, check launchctl', 'bad')
  }
})

const AGENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['antigravity', 'Google Antigravity']]

async function loadAi() {
  const el = $('#aiset')
  const [s, o] = await Promise.all([api('/api/settings').catch(() => null), api('/api/runs/options').catch(() => null)])
  if (!el?.isConnected || !s || !o) return
  const ai = s.ai
  const providers = o.providers.filter(p => p.agent === ai.agent)
  const provider = providers.find(p => p.id === ai.providerId) || providers.find(p => p.builtin && !p.local) || providers[0]
  const models = provider?.models || []
  el.innerHTML = `<h3>${icon('sparkles')}Default AI</h3>
    ${row('bot', 'Agent', `<div class="tabs">${AGENTS.map(([id, label]) => `<button type="button" class="tab ${ai.agent === id ? 'on' : ''}" data-act="aiAgent" data-a="${id}">${label}</button>`).join('')}</div>`)}
    ${row('plug', 'Provider', `<select id="aiprov">${providers.map(p => `<option value="${esc(p.id)}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
    ${row('brain', 'Model', modelSelect(models, ai.model, 'Default', 'id="aimodel" style="width:220px"', ai.agent))}
    ${row('gauge', 'Think level', `<select id="aieffort"><option value="">Default</option>${(o.efforts[ai.agent] || []).map(x => `<option value="${x}" ${x === ai.effort ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}
    ${row('branch', 'Commit model', modelSelect(models, ai.commitModel || '', 'Same as model', 'id="aicommit" style="width:220px"', ai.agent))}
    ${row('zap', 'Check', `<button class="btn sm" data-act="aiTest">${icon('play')}Test</button><span class="small muted" id="aitest"></span>`)}
    <div class="chips"><span class="chip">${icon('branch')}Commits</span><span class="chip">${icon('play')}New runs</span></div>`
  loadLearnAi(s, o)
  loadBusinessAi(s, o)
  const save = patch => run(api('/api/settings', { method: 'PUT', body: { ai: { ...ai, ...patch } } }), 'Saved').then(next => {
    setGlobalAi(next.ai)
    loadAi()
  }).catch(() => {})
  $('#aiprov', el).addEventListener('change', e => save({ providerId: e.target.value }))
  $('#aimodel', el).addEventListener('change', e => save({ model: e.target.value.trim() }))
  $('#aieffort', el).addEventListener('change', e => save({ effort: e.target.value }))
  $('#aicommit', el).addEventListener('change', e => save({ commitModel: e.target.value.trim() }))
  el.aiSave = save
}

function loadLearnAi(s, o) {
  const el = $('#learnaiset')
  if (!el?.isConnected) return
  const ai = s.learnAi
  const own = Boolean(ai.agent)
  const providers = own ? o.providers.filter(p => p.agent === ai.agent) : []
  const provider = providers.find(p => p.id === ai.providerId) || providers.find(p => p.builtin && !p.local) || providers[0]
  el.innerHTML = `<h3>${icon('book')}Learn AI</h3>
    ${row('bot', 'Agent', `<div class="tabs">${[['', 'Same as default'], ...AGENTS].map(([id, label]) => `<button type="button" class="tab ${ai.agent === id ? 'on' : ''}" data-act="learnAiAgent" data-a="${id}">${label}</button>`).join('')}</div>`)}
    ${own ? `${row('plug', 'Provider', `<select id="lnaiprov">${providers.map(p => `<option value="${esc(p.id)}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
    ${row('brain', 'Model', modelSelect(provider?.models || [], ai.model, 'Default', 'id="lnaimodel" style="width:220px"', ai.agent))}
    ${row('gauge', 'Think level', `<select id="lnaieffort"><option value="">Default</option>${(o.efforts[ai.agent] || []).map(x => `<option value="${x}" ${x === ai.effort ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}` : ''}
    <div class="chips"><span class="chip">${icon('sparkles')}Course ideas</span><span class="chip">${icon('book')}Syllabus</span><span class="chip">${icon('file')}Lessons</span></div>`
  const save = patch => run(api('/api/settings', { method: 'PUT', body: { learnAi: { ...ai, ...patch } } }), 'Saved').then(next => {
    setLearnAi(next.learnAi)
    loadLearnAi(next, o)
  }).catch(() => {})
  if (own) {
    $('#lnaiprov', el).addEventListener('change', e => save({ providerId: e.target.value }))
    $('#lnaimodel', el).addEventListener('change', e => save({ model: e.target.value.trim() }))
    $('#lnaieffort', el).addEventListener('change', e => save({ effort: e.target.value }))
  }
  el.learnSave = save
}

function loadBusinessAi(s, o) {
  const el = $('#bizaiset')
  if (!el?.isConnected) return
  const ai = s.businessAi || { agent: '', providerId: '', model: '', effort: '' }
  const own = Boolean(ai.agent)
  const providers = own ? o.providers.filter(p => p.agent === ai.agent) : []
  const provider = providers.find(p => p.id === ai.providerId) || providers.find(p => p.builtin && !p.local) || providers[0]
  el.innerHTML = `<h3>${icon('store')}Business AI</h3>
    ${row('bot', 'Agent', `<div class="tabs">${[['', 'Same as default'], ...AGENTS].map(([id, label]) => `<button type="button" class="tab ${ai.agent === id ? 'on' : ''}" data-act="bizAiAgent" data-a="${id}">${label}</button>`).join('')}</div>`)}
    ${own ? `${row('plug', 'Provider', `<select id="bizaiprov">${providers.map(p => `<option value="${esc(p.id)}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
    ${row('brain', 'Model', modelSelect(provider?.models || [], ai.model, 'Default', 'id="bizaimodel" style="width:220px"', ai.agent))}
    ${row('gauge', 'Think level', `<select id="bizaieffort"><option value="">Default</option>${(o.efforts[ai.agent] || []).map(x => `<option value="${x}" ${x === ai.effort ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}` : ''}
    <div class="chips"><span class="chip">${icon('sparkles')}Business brief</span><span class="chip">${icon('megaphone')}Marketing copy</span><span class="chip">${icon('headphones')}Support replies</span></div>`
  const save = patch => run(api('/api/settings', { method: 'PUT', body: { businessAi: { ...ai, ...patch } } }), 'Saved').then(next => {
    loadBusinessAi(next, o)
  }).catch(() => {})
  if (own) {
    $('#bizaiprov', el).addEventListener('change', e => save({ providerId: e.target.value }))
    $('#bizaimodel', el).addEventListener('change', e => save({ model: e.target.value.trim() }))
    $('#bizaieffort', el).addEventListener('change', e => save({ effort: e.target.value }))
  }
  el.bizSave = save
}

on('bizAiAgent', el => $('#bizaiset')?.bizSave?.({ agent: el.dataset.a, providerId: '', model: '', effort: '' }))
on('learnAiAgent', el => $('#learnaiset')?.learnSave?.({ agent: el.dataset.a, providerId: '', model: '', effort: '' }))
on('aiAgent', el => $('#aiset')?.aiSave?.({ agent: el.dataset.a, providerId: '', model: '', effort: '', commitModel: '' }))
on('aiTest', async el => {
  const out = $('#aitest')
  el.disabled = true
  out.textContent = 'Asking…'
  const r = await api('/api/ai/test', { method: 'POST' }).catch(e => ({ error: e.message }))
  el.disabled = false
  if (!out.isConnected) return
  out.innerHTML = r.error ? `<span style="color:var(--bad)">${esc(r.error)}</span>` : `${icon('check', 'ok')} ${esc(r.text)} · ${(r.ms / 1000).toFixed(1)}s`
})

const runsHtml = () => `<div class="card" id="runsset"><h3>${icon('bot')}Runs</h3><div class="loading"><div class="spin"></div></div></div>`

async function loadRuns() {
  const el = $('#runsset')
  const s = await api('/api/settings').catch(() => null)
  if (!el?.isConnected || !s) return
  el.innerHTML = `<h3>${icon('bot')}Runs</h3>
    ${row('layers', 'Parallel runs', `<select id="setparallel">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${n === s.maxParallel ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
    ${row('pulse', 'Live window', `<select id="setlive">${[...new Set([5, 10, 15, 30, 60, s.liveMinutes])].sort((a, b) => a - b).map(n => `<option value="${n}" ${n === s.liveMinutes ? 'selected' : ''}>${n} min</option>`).join('')}</select>`)}`
  $('#setparallel', el).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { maxParallel: Number(e.target.value) } }), `Up to ${e.target.value} at once`))
  $('#setlive', el).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { liveMinutes: Number(e.target.value) } }), 'Saved'))
}

function bindSection(main) {
  if (section === 'appearance') {
    $('#accentcustom', main)?.addEventListener('input', e => setAccent(e.target.value))
    $('#accentcustom', main)?.addEventListener('change', rerender)
  }
  if (section === 'notifications') {
    $('#prefvol', main).addEventListener('input', e => setPref('volume', Number(e.target.value)))
    $('#prefvol', main).addEventListener('change', () => tung(true))
  }
  if (section === 'toasts') {
    $('#prefsec', main).addEventListener('change', e => setPref('dismissSeconds', Number(e.target.value)))
    $('#prefmax', main).addEventListener('change', e => setPref('maxToasts', Number(e.target.value)))
  }
  if (section === 'runs') loadRuns()
  if (section === 'ai') loadAi()
  if (section === 'general') loadGeneral()
  if (section === 'cache') loadEngine()
}

function render(main) {
  const p = prefs()
  const body = { general: () => `<div class="card" id="genset"><h3>${icon('settings')}General</h3><div class="loading"><div class="spin"></div></div></div>`, ai: () => `<div class="card" id="aiset"><h3>${icon('sparkles')}Default AI</h3><div class="loading"><div class="spin"></div></div></div><div class="card" id="learnaiset"><h3>${icon('book')}Learn AI</h3><div class="loading"><div class="spin"></div></div></div><div class="card" id="bizaiset"><h3>${icon('store')}Business AI</h3><div class="loading"><div class="spin"></div></div></div>`, appearance: appearanceHtml, notifications: notificationsHtml, toasts: toastsHtml, runs: runsHtml, cache: () => `<div class="card" id="engine">${loadingEngine()}</div>` }[section](p)
  main.innerHTML = top('Settings') + `
    <div class="set-layout">
      <nav class="set-nav">${SECTIONS.map(([id, ic, label]) => `<a class="set-link ${id === section ? 'on' : ''}" href="#/settings/${id}">${icon(ic)}<span>${label}</span></a>`).join('')}</nav>
      <div class="set-main">${body}</div>
    </div>`
  bindSection(main)
}

const ENGINE_HEAD = `<h3>${icon('zap')}Local cache engine</h3>`
const CAPS = [null, 1, 5, 10, 25]
const loadingEngine = () => `${ENGINE_HEAD}<div class="loading"><div class="spin"></div></div>`
const price = n => `$${n.toFixed(2)}`
const hours = h => h < 1 ? `${Math.round(h * 60)}m` : `${h.toFixed(h < 10 ? 1 : 0)}h`
const select = (id, list, value, label) => `<select id="${id}">${list.map(v => `<option value="${v ?? ''}" ${v === value ? 'selected' : ''}>${label(v)}</option>`).join('')}</select>`

function sessionRow(s) {
  const left = s.until ? (s.until - Date.now()) / 3600000 : 0
  return `<div class="eng-row">
    <span class="chip ${s.warm ? (s.until ? 'on' : '') : 'warn'}" title="${s.warm ? 'Warm' : 'Expired'}">${icon(s.until && s.warm ? 'zap' : s.warm ? 'flame' : 'alert')}</span>
    <span class="col eng-name"><span class="ellipsis">${esc(s.title)}</span><span class="small muted">${fmt(s.tokens)} tokens · ${esc(s.model.replace(/^claude-/, ''))} · ${s.ttl >= 60 ? '1h' : `${s.ttl}m`} cache</span></span>
    <span class="eng-num" title="Per ping">${usd(s.ping)}</span>
    <span class="eng-num" title="Per hour">${usd(s.hour)}</span>
    <span class="eng-num ${s.until && s.rest > s.cold ? 'warn-t' : ''}" title="Rest of window${s.until ? ` · ${hours(left)} left` : ''}${s.spent ? ` · spent ${usd(s.spent)}` : ''}">${s.until ? usd(s.rest) : '–'}</span>
    <span class="eng-num" title="Keep alive costs more than a restore after this">${hours(s.breakEvenHours)}</span>
    <span class="eng-num warn-t" title="Cold restore">${usd(s.cold)}</span>
  </div>`
}

async function loadEngine() {
  const el = $('#engine')
  const e = await api('/api/cache-engine').catch(err => ({ error: err.message }))
  if (!el?.isConnected) return
  if (e.error) return (el.innerHTML = `${ENGINE_HEAD}<div class="small muted">${esc(e.error)}</div>`)
  const c = e.config
  const st = e.stats
  const kept = e.sessions.filter(s => s.until && s.warm)
  el.innerHTML = `${ENGINE_HEAD}
    <div class="grid g2 eng-grid">
      <div>
        ${row('power', 'Keep cache warm', `<button type="button" class="switch ${c.enabled ? 'on' : ''}" data-act="engToggle"></button>`)}
        ${row('timer', 'Fallback cache TTL', select('engttl', e.options.ttls, c.ttl, v => v >= 60 ? '1 hour' : `${v} min`))}
        ${row('clock', 'Keep warm for', select('enghours', e.options.hours, c.hours, v => `${v}h`))}
        ${row('coins', 'Daily cap', select('engcap', CAPS, c.cap, v => v ? `$${v}` : 'None'))}
        ${row('target', 'Stop at break even', `<button type="button" class="switch ${c.breakEven ? 'on' : ''}" data-act="engBreakEven"></button>`)}
        ${row('refresh', 'Ping every', `<span class="chip">${e.pingEveryMin} min</span>`)}
      </div>
      <div>
        <div class="st-tiles eng-tiles">
          <div class="st-tile">${icon('dollar')}<b>${usd(st.spent)}</b><span>Spent today</span></div>
          <div class="st-tile">${icon('pulse')}<b>${st.pings}</b><span>Pings</span></div>
          <div class="st-tile">${icon('check')}<b>${st.pings ? Math.round((st.hits / st.pings) * 100) : 0}%</b><span>Hits</span></div>
        </div>
        <div class="chips eng-rates" title="${esc(e.rates.model)} per 1M tokens">
          <span class="chip">${icon('in')}Read ${price(e.rates.read)}</span>
          <span class="chip">${icon('out')}Write 5m ${price(e.rates.write5m)}</span>
          <span class="chip">${icon('out')}Write 1h ${price(e.rates.write1h)}</span>
          <span class="chip">${icon('zap')}${kept.length} kept warm</span>
        </div>
      </div>
    </div>
    ${e.sessions.length ? `<div class="eng-list">
      <div class="eng-row eng-head small muted"><span></span><span class="eng-name">Chat</span><span class="eng-num">Ping</span><span class="eng-num">Hour</span><span class="eng-num">Window</span><span class="eng-num">Even</span><span class="eng-num">Cold</span></div>
      ${e.sessions.slice(0, 12).map(sessionRow).join('')}
    </div>` : `<div class="small muted eng-empty">${icon('msg')}No Claude chats yet</div>`}`
  const save = patch => run(api('/api/settings', { method: 'PUT', body: { cacheEngine: { ...c, ...patch } } }), 'Saved').then(loadEngine).catch(() => {})
  $('#engttl', el).addEventListener('change', ev => save({ ttl: Number(ev.target.value) }))
  $('#enghours', el).addEventListener('change', ev => save({ hours: Number(ev.target.value) }))
  $('#engcap', el).addEventListener('change', ev => save({ cap: Number(ev.target.value) || null }))
  el.engineSave = save
  el.engineOn = c.enabled
  el.engineBreakEven = c.breakEven
}

on('engBreakEven', () => {
  const el = $('#engine')
  el?.engineSave?.({ breakEven: !el.engineBreakEven })
})

on('engToggle', () => {
  const el = $('#engine')
  el?.engineSave?.({ enabled: !el.engineOn })
})

pages.settings = (main, arg) => {
  section = SECTIONS.some(([id]) => id === arg) ? arg : SECTIONS[0][0]
  render(main)
}

const rerender = () => {
  const main = $('#main')
  if (main && location.hash.startsWith('#/settings')) render(main)
}

on('prefToggle', el => {
  setPref(el.dataset.key, !prefs()[el.dataset.key])
  rerender()
})
on('pickTheme', el => {
  setTheme(el.dataset.theme)
  rerender()
})
on('pickAccent', el => {
  setAccent(el.dataset.color)
  rerender()
})
on('resetAccent', () => {
  setAccent('')
  rerender()
})
on('prefTest', () => tung(true))
on('prefAsk', async () => {
  await askPermission()
  rerender()
})
on('prefPreview', () => {
  toast('Done · Sample task finished')
  setTimeout(() => toast('Failed · Sample build failed', 'bad'), 400)
  setTimeout(() => toast('Done · Another run finished'), 800)
})
