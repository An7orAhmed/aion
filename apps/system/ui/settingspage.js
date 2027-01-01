import { icon } from '../../shell/ui/icons.js'
import { modelSelect, openNewRun } from '../../ai-agents/ui/runs.js'
import { $, toast, api, esc, fmt, usd, run, confirmBox, loading } from '../../shell/ui/core.js'
import { pages, top, on, state, renderSide } from '../../shell/ui/shared.js'
import { prefs, setPref } from '../../shell/ui/prefs.js'
import { tung, askPermission } from '../../shell/ui/notify.js'
import { SIDE_LOOKS, currentSideLook, setSideLook, THEMES, accentSwatches, currentTheme, currentAccent, hasCustomAccent, setTheme, setAccent } from './appearance.js'
import { setGlobalAi } from '../../ai-agents/ui/aiprefs.js'
import { microphoneSlot, showMicrophones } from '../../dictation/ui/microphone.js'
import { onWakeChange, wakeRows } from '../../dictation/ui/wakeset.js'
import { loadPhone } from '../../phone/ui/index.js'
import { allProcs, allRuns, ACTIVE, subscribe } from '../../shell/ui/live.js'

const toggle = (isOn, label, attributes) => `<button type="button" class="switch ${isOn ? 'on' : ''}" role="switch" aria-checked="${Boolean(isOn)}" aria-label="${label}" ${attributes}></button>`
const sw = (key, label) => toggle(prefs()[key], label, `data-act="prefToggle" data-key="${key}"`)
const chip = (key, ic, label) => `<button type="button" class="chip ${prefs()[key] ? 'on' : ''}" aria-pressed="${Boolean(prefs()[key])}" data-act="prefToggle" data-key="${key}">${icon(ic)}${label}</button>`
const row = (ic, label, control) => `<div class="set-row"><span class="set-ic">${icon(ic)}</span><span class="set-label">${label}</span>${control}</div>`
const head = (ic, title, control = '') => `<h3><span class="set-ic">${icon(ic)}</span>${title}<span class="sp"></span>${control}</h3>`
const waiting = (id, ic, title) => `<div class="card" id="${id}">${head(ic, title)}${loading()}</div>`

function permissionChip() {
  if (!('Notification' in window)) return '<span class="chip">Not supported</span>'
  const state = Notification.permission
  if (state === 'granted') return `<span class="chip ok">${icon('check')}Allowed</span>`
  if (state === 'denied') return `<span class="chip bad" title="Allow it in the browser site settings">${icon('alert')}Blocked</span>`
  return `<button class="btn sm" data-act="prefAsk">${icon('bell')}Allow</button>`
}

const SECTIONS = [
  { id: 'general', icon: 'settings', label: 'General', hint: 'Service, pages' },
  { id: 'appearance', icon: 'palette', label: 'Appearance', hint: 'Theme, color' },
  { id: 'ai', icon: 'sparkles', label: 'AI', hint: 'Agent, model' },
  { id: 'runs', icon: 'bot', label: 'Runs', hint: 'Limits, cache' },
  { id: 'notifications', icon: 'bell', label: 'Notifications', hint: 'Sound, toasts' }
]
const MOVED = { toasts: 'notifications', cache: 'runs' }
let section = SECTIONS[0].id

function appearanceHtml() {
  const theme = currentTheme()
  const accent = currentAccent(theme)
  const custom = hasCustomAccent(theme)
  const swatches = accentSwatches(theme)
  const known = swatches.some(([c]) => c.toLowerCase() === accent.toLowerCase())
  return `<div class="card">
    ${head('palette', 'Theme')}
    ${[['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']].map(([mode, mic, mlabel]) => `<div class="theme-group">${icon(mic)}${mlabel}</div>
    <div class="theme-picks">${THEMES.filter(t => t[3] === mode).map(([id, ic, label]) => `<button type="button" class="theme-pick ${id === theme ? 'on' : ''}" data-act="pickTheme" data-theme="${id}">
      <span class="theme-prev tp-${id}"><i></i><i></i><i></i></span>
      <span class="row">${icon(ic)}${label}</span>
    </button>`).join('')}</div>`).join('')}
  </div>
  <div class="card">
    ${head('sun', 'Color')}
    ${row('target', theme === 'jarvis' ? 'HUD color' : 'Accent color', `<div class="hud-swatches">${swatches.map(([c, label]) => `<button type="button" class="hud-sw ${c.toLowerCase() === accent.toLowerCase() ? 'on' : ''}" style="--c:${c}" title="${label}" data-act="pickAccent" data-color="${c}"></button>`).join('')}<label class="hud-sw custom ${custom && !known ? 'on' : ''}" title="Custom" style="--c:${accent}"><input type="color" id="accentcustom" value="${accent}"></label>${custom ? `<button type="button" class="btn sm" data-act="resetAccent" title="Reset to theme default">Reset</button>` : ''}</div>`)}
  </div>
  <div class="card">
    ${head('sidebar', 'Sidebar')}
    <div class="theme-picks">${SIDE_LOOKS.map(([id, label]) => `<button type="button" class="theme-pick ${id === currentSideLook() ? 'on' : ''}" data-act="pickSideLook" data-look="${id}" aria-pressed="${id === currentSideLook()}"><span class="side-prev ${id}"><i></i><i></i></span><span class="row">${label}</span></button>`).join('')}</div>
  </div>`
}

function notificationsHtml(p) {
  return `<div class="card">
    ${head('bell', 'Notifications')}
    ${row('volume', 'Sound', sw('sound', 'Sound'))}
    ${row('sliders', 'Volume', `<input type="range" min="0" max="1" step="0.05" value="${p.volume}" id="prefvol" ${p.sound ? '' : 'disabled'}><button class="btn sm icon" data-act="prefTest" title="Test">${icon('play')}</button>`)}
    ${row('laptop', 'System popup', `${permissionChip()}${sw('system', 'System popup')}`)}
    ${row('target', 'Notify on', `<div class="chips">${chip('onDone', 'check', 'Done')}${chip('onFailed', 'alert', 'Failed')}${chip('onStopped', 'stop', 'Stopped')}</div>`)}
    ${row('filter', 'From', `<div class="chips">${chip('fromRuns', 'bot', 'AI runs')}${chip('fromTasks', 'terminal', 'Tasks')}</div>`)}
  </div>`
}

function toastsHtml(p) {
  return `<div class="card">
    ${head('msg', 'Toasts', `<button class="btn sm" data-act="prefPreview">${icon('play')}Preview</button>`)}
    ${row('layers', 'Stack', sw('stack', 'Stack'))}
    ${row('clock', 'Auto dismiss', sw('autoDismiss', 'Auto dismiss'))}
    ${row('timer', 'After', `<select id="prefsec" ${p.autoDismiss ? '' : 'disabled'}>${[2, 3, 4, 6, 8, 12, 20].map(n => `<option value="${n}" ${n === p.dismissSeconds ? 'selected' : ''}>${n}s</option>`).join('')}</select>`)}
    ${row('list', 'Max shown', `<select id="prefmax">${[1, 3, 5, 8].map(n => `<option value="${n}" ${n === p.maxToasts ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
  </div>`
}

const ago2 = ms => {
  const m = Math.floor(ms / 60000)
  return m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
}

const PAGE_SWITCHES = {
  businessEnabled: { name: 'Business', icon: 'store', act: 'bizPageToggle' },
  personalEnabled: { name: 'Personal', icon: 'person', act: 'personalPageToggle' }
}

async function loadGeneral() {
  const el = $('#genset')
  const [s, cfg] = await Promise.all([api('/api/service').catch(() => null), api('/api/settings').catch(() => null)])
  if (!el?.isConnected || !s) return
  if (cfg) for (const key of Object.keys(PAGE_SWITCHES)) state[key] = cfg[key] !== false
  const fact = (ic, value, label) => `<div class="st-tile">${icon(ic)}<b>${value}</b><span>${label}</span></div>`
  el.innerHTML = `${head('pulse', 'Service', `<span class="chip ${s.managed ? 'ok' : 'warn'}">${icon(s.managed ? 'check' : 'alert')}${s.managed ? 'Background' : 'Manual'}</span>`)}
    <div class="st-tiles set-facts">${fact('clock', ago2(Date.now() - s.startedAt), 'Uptime')}${fact('globe', s.port, 'Port')}${fact('cpu', s.pid, 'Process')}${fact('code', esc(s.node.replace(/^v/, '')), 'Node')}</div>
    ${row('refresh', 'Restart AION', `<button class="btn sm danger" data-act="svcRestart" ${s.managed ? '' : 'disabled title="Only for the app or the background service"'}>${icon('power')}Restart</button>`)}`
  $('#pageset').innerHTML = `${head('grid', 'Pages')}
    ${Object.entries(PAGE_SWITCHES).map(([key, { name, icon: mark, act }]) => row(mark, name, toggle(state[key], `${name} page`, `data-act="${act}"`))).join('')}`
}

const OUTPUT_PARTS = [['film', 'Videos'], ['volume', 'Voices'], ['folder', 'Projects'], ['file', 'Files'], ['notebook', 'Notes'], ['laptop', 'Presenter'], ['clock', 'Temp']]

async function loadOutput() {
  const now = await api('/api/output').catch(error => ({ error: error.message }))
  const el = $('#outputset')
  if (!el?.isConnected) return
  if (now.error) return (el.innerHTML = `${head('folder', 'Storage')}<div class="small muted">${esc(now.error)}</div>`)
  el.dataset.dir = now.dir
  el.innerHTML = `${head('folder', 'Storage')}
    <div class="set-row"><span class="set-ic">${icon('folder')}</span><span class="set-label ellipsis" title="${esc(now.dir)}">${esc(now.dir)}</span>${now.isDefault ? '' : '<button class="btn sm" data-act="outputReset">Reset</button>'}<button class="btn sm" data-act="outputOpen">${icon('external')}Open</button><button class="btn sm" data-act="outputPick">${icon('pencil')}Change</button></div>
    <div class="chips set-uses">${OUTPUT_PARTS.map(([glyph, label]) => `<span class="chip">${icon(glyph)}${label}</span>`).join('')}</div>`
}

async function moveOutput(dir, shown) {
  if (!await confirmBox('Move AION files?', shown, 'Move')) return
  const buttons = [...document.querySelectorAll('#outputset button')]
  buttons.forEach(button => { button.disabled = true })
  await run(api('/api/output', { method: 'POST', body: { dir } }), 'Moved').catch(() => {})
  loadOutput()
}
on('outputOpen', () => run(api('/api/output/open', { method: 'POST' })).catch(() => {}))
on('outputReset', () => moveOutput('', '~/Public/AION'))
on('outputPick', async () => {
  const picked = await api('/api/pick-folder', { method: 'POST', body: { purpose: 'output', start: $('#outputset').dataset.dir } }).catch(error => ({ error: error.message }))
  if (picked.error) return toast(picked.error, 'bad')
  if (picked.path) moveOutput(picked.path, /[\\/]AION$/.test(picked.path) ? picked.short : `${picked.short}/AION`)
})

const FEATURE_LOOK_MS = 1500
const FEATURES = {
  studio: {
    box: 'studioset', name: 'Studio', icon: 'film', label: 'Voice and video', glyph: 'volume', key: 'studioEnabled',
    ask: 'Checks every part and installs what is missing. The first time needs about 9 GB.',
    problem: 'The AION Studio (voice and video)',
    fix: 'Look with the tool system.studio, find the cause and fix it on this computer. Then switch it on with system.studio-switch on=yes and check again.'
  },
  dictation: {
    box: 'dictationset', name: 'Speak to AION', icon: 'mic', label: 'Bangla and English', glyph: 'msg', key: 'dictationEnabled',
    ask: 'Installs the speech engine and its models, about 0.8 GB once. Your voice stays on this computer.',
    problem: 'Dictation of AION (speech to text with whisper-cli, Bangla with TinyASR)',
    fix: 'GET /api/dictation shows every part. Find the cause and fix it on this computer. Then I turn it on again in Settings.'
  }
}
const LANGUAGES = [['auto', 'Auto'], ['bn', 'বাংলা'], ['en', 'English']]
const featureTurns = {}

const languageRow = language => row('globe', 'Language', `<select data-dictation-language aria-label="Language">${LANGUAGES.map(([id, label]) => `<option value="${id}" ${id === language ? 'selected' : ''}>${label}</option>`).join('')}</select>`)

function featureHtml(id, { on: isOn, working, problem, parts = [], left = [], language, isMuted, wake }) {
  const { name, icon: mark, label, glyph } = FEATURES[id]
  const chips = parts.map(({ name: part, ok, need, problem: why }) => `<span class="chip ${ok ? 'ok' : need ? 'bad' : 'warn'}" title="${esc(why || 'Ready')}">${icon(ok ? 'check' : 'alert')}${esc(part)}</span>`).join('')
  const sick = parts.some(({ ok }) => !ok)
  const repair = isOn && sick && !working ? `<button class="btn sm" data-act="featureRepair" data-feature="${id}">${icon('wrench')}Repair</button>` : ''
  const notes = [problem, ...left].filter(Boolean)
  return `${head(mark, name, working ? '<span class="chip on"><span class="spin"></span>Checking</span>' : repair)}
    ${row(glyph, label, `<button type="button" class="switch ${isOn || working ? 'on' : ''}" role="switch" aria-checked="${Boolean(isOn)}" aria-label="${name}" data-act="featureToggle" data-feature="${id}" data-on="${Boolean(isOn)}" ${working ? 'disabled' : ''}></button>`)}
    ${isOn && language ? languageRow(language) + row('mic', 'Microphone', microphoneSlot()) : ''}
    ${isOn && isMuted ? row('micOff', 'Microphone muted', '<button type="button" class="btn sm" data-act="micMute">Unmute</button>') : ''}
    ${isOn && wake ? wakeRows(wake) : ''}
    ${working ? `<div class="set-row small muted" role="status">${esc(working)}</div>` : ''}
    ${!working && notes.length ? notes.map(note => `<div class="set-row small">${icon('alert')}<span class="set-label">${esc(note)}</span></div>`).join('') + `<div class="set-row"><span class="set-label"></span><button class="btn sm" data-act="featureAsk" data-feature="${id}">${icon('sparkles')}Let AION fix it</button></div>` : ''}
    ${!working && (isOn || problem) && chips ? `<div class="chips set-uses">${chips}</div>` : ''}`
}

async function loadFeature(id) {
  const { box, key, name } = FEATURES[id]
  const turn = featureTurns[id] = (featureTurns[id] || 0) + 1
  for (let wasWorking = false; ;) {
    const now = await api(`/api/${id}`).catch(error => ({ on: Boolean(state[key]), problem: error.message }))
    const el = $(`#${box}`)
    if (!el?.isConnected || turn !== featureTurns[id]) return
    if (now.on !== state[key]) {
      state[key] = now.on
      renderSide('settings')
    }
    el.innerHTML = featureHtml(id, now)
    if (id === 'dictation') showMicrophones()
    el.featureNotes = [now.problem, ...(now.left || [])].filter(Boolean)
    if (!now.working) {
      if (wasWorking) toast(now.on ? `${name} is on` : now.problem || `${name} stays off`, now.on ? 'ok' : 'bad')
      return
    }
    wasWorking = true
    await new Promise(resolve => setTimeout(resolve, FEATURE_LOOK_MS))
  }
}

onWakeChange(() => loadFeature('dictation'))
subscribe('microphone', () => loadFeature('dictation'))

const switchFeature = (id, isOn) => run(api(`/api/${id}`, { method: 'POST', body: { on: isOn } }), `${FEATURES[id].name}: ${isOn ? 'checking' : 'off'}`).then(() => loadFeature(id), () => {})
on('featureToggle', async ({ dataset: { feature, on: isOn } }) => {
  if (isOn === 'true') return switchFeature(feature, false)
  const { name, ask } = FEATURES[feature]
  if (await confirmBox(`Turn on ${name}?`, ask, 'Turn on')) switchFeature(feature, true)
})
on('featureRepair', ({ dataset }) => switchFeature(dataset.feature, true))
on('featureAsk', ({ dataset }) => {
  const { box, problem, fix } = FEATURES[dataset.feature]
  openNewRun({ prompt: `${problem} has a problem:\n${$(`#${box}`).featureNotes.join('\n')}\n\n${fix} If I must do a step myself, tell me exactly what.` })
})
document.addEventListener('change', ({ target }) => {
  if (target.matches('[data-dictation-language]')) run(api('/api/settings', { method: 'PUT', body: { dictationLanguage: target.value } }), 'Saved').catch(() => loadFeature('dictation'))
})

for (const [key, { name, act }] of Object.entries(PAGE_SWITCHES)) on(act, async () => {
  const next = !state[key]
  const saved = await run(api('/api/settings', { method: 'PUT', body: { [key]: next } }), `${name} page ${next ? 'enabled' : 'hidden'}`).catch(() => null)
  if (!saved) return
  state[key] = saved[key] !== false
  renderSide('settings')
  loadGeneral()
})

on('svcRestart', async el => {
  const procs = allProcs().filter(p => p.status === 'running').length
  const runs = allRuns().filter(r => ACTIVE.has(r.status)).length
  const ok = await confirmBox('Restart AION?', procs || runs ? `Stops ${procs} running command${procs === 1 ? '' : 's'} and ${runs} AI run${runs === 1 ? '' : 's'}.` : 'Takes a few seconds.', 'Restart')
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
    if (Date.now() - started > 60000) return toast('AION did not come back, see ~/.aion/logs', 'bad')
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
  el.innerHTML = `${head('sparkles', 'Default AI', `<span class="small muted" id="aitest"></span><button class="btn sm" data-act="aiTest">${icon('play')}Test</button>`)}
    ${row('bot', 'Agent', `<div class="tabs">${AGENTS.map(([id, label]) => `<button type="button" class="tab ${ai.agent === id ? 'on' : ''}" data-act="aiAgent" data-a="${id}">${label}</button>`).join('')}</div>`)}
    ${row('plug', 'Provider', `<select id="aiprov">${providers.map(p => `<option value="${esc(p.id)}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
    ${row('brain', 'Model', modelSelect(models, ai.model, 'Default', 'id="aimodel" style="width:220px"', ai.agent))}
    ${row('gauge', 'Think level', `<select id="aieffort"><option value="">Default</option>${(o.efforts[ai.agent] || []).map(x => `<option value="${x}" ${x === ai.effort ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}
    ${row('branch', 'Commit model', modelSelect(models, ai.commitModel || '', 'Same as model', 'id="aicommit" style="width:220px"', ai.agent))}
    <div class="chips set-uses"><span class="chip">${icon('branch')}Commits</span><span class="chip">${icon('play')}New runs</span></div>`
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

function loadBusinessAi(s, o) {
  const el = $('#bizaiset')
  if (!el?.isConnected) return
  const ai = s.businessAi || { agent: '', providerId: '', model: '', effort: '' }
  const own = Boolean(ai.agent)
  const providers = own ? o.providers.filter(p => p.agent === ai.agent) : []
  const provider = providers.find(p => p.id === ai.providerId) || providers.find(p => p.builtin && !p.local) || providers[0]
  el.innerHTML = `${head('store', 'Business AI')}
    ${row('bot', 'Agent', `<div class="tabs">${[['', 'Same as default'], ...AGENTS].map(([id, label]) => `<button type="button" class="tab ${ai.agent === id ? 'on' : ''}" data-act="bizAiAgent" data-a="${id}">${label}</button>`).join('')}</div>`)}
    ${own ? `${row('plug', 'Provider', `<select id="bizaiprov">${providers.map(p => `<option value="${esc(p.id)}" ${p.id === provider?.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>`)}
    ${row('brain', 'Model', modelSelect(provider?.models || [], ai.model, 'Default', 'id="bizaimodel" style="width:220px"', ai.agent))}
    ${row('gauge', 'Think level', `<select id="bizaieffort"><option value="">Default</option>${(o.efforts[ai.agent] || []).map(x => `<option value="${x}" ${x === ai.effort ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}` : ''}
    <div class="chips set-uses"><span class="chip">${icon('sparkles')}Business brief</span><span class="chip">${icon('megaphone')}Marketing copy</span><span class="chip">${icon('headphones')}Support replies</span></div>`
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

async function loadRuns() {
  const el = $('#runsset')
  const s = await api('/api/settings').catch(() => null)
  if (!el?.isConnected || !s) return
  el.innerHTML = `${head('bot', 'Runs')}
    ${row('layers', 'Parallel runs', `<select id="setparallel">${[1, 2, 3, 4, 5, 6, 7, 8].map(n => `<option value="${n}" ${n === s.maxParallel ? 'selected' : ''}>${n}</option>`).join('')}</select>`)}
    ${row('check', 'Check after AI runs', `<input type="checkbox" id="setcheck" ${s.checkRuns !== false ? 'checked' : ''}>`)}
    ${row('pulse', 'Live window', `<select id="setlive">${[...new Set([5, 10, 15, 30, 60, s.liveMinutes])].sort((a, b) => a - b).map(n => `<option value="${n}" ${n === s.liveMinutes ? 'selected' : ''}>${n} min</option>`).join('')}</select>`)}`
  $('#setparallel', el).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { maxParallel: Number(e.target.value) } }), `Up to ${e.target.value} at once`))
  $('#setcheck', el).addEventListener('change', e => run(api('/api/settings', { method: 'PUT', body: { checkRuns: e.target.checked } }), 'Saved'))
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
    $('#prefsec', main).addEventListener('change', e => setPref('dismissSeconds', Number(e.target.value)))
    $('#prefmax', main).addEventListener('change', e => setPref('maxToasts', Number(e.target.value)))
  }
  if (section === 'runs') {
    loadRuns()
    loadEngine()
  }
  if (section === 'ai') loadAi()
  if (section === 'general') {
    loadGeneral()
    loadOutput()
    loadPhone($('#phoneset'))
    for (const id of Object.keys(FEATURES)) loadFeature(id)
  }
}

const BODIES = {
  general: () => waiting('genset', 'pulse', 'Service') + waiting('phoneset', 'phone', 'Phone') + waiting('outputset', 'folder', 'Storage') + waiting('pageset', 'grid', 'Pages') + waiting('dictationset', 'mic', 'Speak to AION') + waiting('studioset', 'film', 'Studio'),
  appearance: appearanceHtml,
  ai: () => waiting('aiset', 'sparkles', 'Default AI') + waiting('bizaiset', 'store', 'Business AI'),
  runs: () => waiting('runsset', 'bot', 'Runs') + waiting('engine', 'zap', 'Cache engine'),
  notifications: p => notificationsHtml(p) + toastsHtml(p)
}

function render(main) {
  main.innerHTML = top('Settings', { isSticky: true }) + `
    <div class="set-layout">
      <nav class="set-nav" aria-label="Settings">${SECTIONS.map(({ id, icon: glyph, label, hint }) => `<a class="set-link ${id === section ? 'on' : ''}" ${id === section ? 'aria-current="page"' : ''} href="#/settings/${id}"><span class="set-ic">${icon(glyph)}</span><span class="col"><b>${label}</b><span class="small muted">${hint}</span></span></a>`).join('')}</nav>
      <div class="set-main set-${section}">${BODIES[section](prefs())}</div>
    </div>`
  const nav = $('.set-nav', main)
  nav.scrollLeft = $('.set-link.on', nav).offsetLeft - nav.offsetLeft - 8
  bindSection(main)
}

const CAPS = [null, 1, 5, 10, 25]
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
  if (e.error) return (el.innerHTML = `${head('zap', 'Cache engine')}<div class="small muted">${esc(e.error)}</div>`)
  const c = e.config
  const st = e.stats
  const kept = e.sessions.filter(s => s.until && s.warm)
  el.innerHTML = `${head('zap', 'Cache engine', toggle(c.enabled, 'Keep cache warm', 'data-act="engToggle"'))}
    <div class="grid g2 eng-grid">
      <div>
        ${row('timer', 'Fallback cache TTL', select('engttl', e.options.ttls, c.ttl, v => v >= 60 ? '1 hour' : `${v} min`))}
        ${row('clock', 'Keep warm for', select('enghours', e.options.hours, c.hours, v => `${v}h`))}
        ${row('coins', 'Daily cap', select('engcap', CAPS, c.cap, v => v ? `$${v}` : 'None'))}
        ${row('target', 'Stop at break even', toggle(c.breakEven, 'Stop at break even', 'data-act="engBreakEven"'))}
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
  const wanted = MOVED[arg] || arg
  section = SECTIONS.some(({ id }) => id === wanted) ? wanted : SECTIONS[0].id
  render(main)
}

const rerender = () => {
  const main = $('#main')
  if (main && location.hash.startsWith('#/settings')) render(main)
}

on('prefToggle', el => {
  setPref(el.dataset.key, !prefs()[el.dataset.key])
  rerender()
  $(`#main [data-key="${el.dataset.key}"]`)?.focus()
})
on('pickTheme', el => {
  setTheme(el.dataset.theme)
})
addEventListener('themechange', () => $('[data-act="pickTheme"]') && rerender())
on('pickSideLook', el => {
  setSideLook(el.dataset.look)
  rerender()
  $(`#main [data-look="${el.dataset.look}"]`)?.focus()
})
on('pickAccent', el => {
  setAccent(el.dataset.color)
})
on('resetAccent', () => {
  setAccent('')
})
on('prefTest', () => tung(true))
on('prefAsk', async () => {
  await askPermission()
  rerender()
})
on('prefPreview', () => {
  const samples = [['Done · Sample task', 'ok'], ['Failed · Sample build', 'bad'], ['Needs attention · Sample run', 'warn'], ['Stopped · Sample run', 'info'], ['Needs you · Sample question', 'ask']]
  samples.forEach(([text, kind], i) => setTimeout(() => toast(text, kind), i * 300))
})
