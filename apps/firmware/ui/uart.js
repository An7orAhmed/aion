import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, run, toast, bytes } from '../../shell/ui/core.js'
import { subscribe } from '../../shell/ui/live.js'

export const FIRMWARE = ['platformio', 'arduino', 'esp-idf', 'zephyr', 'mplabx', 'stm32cube', 'keil', 'iar', 'atmelstudio', 'mikroc', 'ccs', 'picbasic', 'firmware']
const BAUDS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000, 460800, 500000, 921600, 1000000, 2000000]
const ENDINGS = [['', 'None'], ['\n', 'LF'], ['\r', 'CR'], ['\r\n', 'CRLF']]
const KEEP_BYTES = 512 * 1024
const KEEP_CHARS = 300000
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07]*\x07|\x1b[=>()][0-9A-Za-z]?/g
const KEYS = { Enter: '\r', Backspace: '\x7f', Tab: '\t', Escape: '\x1b', ArrowUp: '\x1b[A', ArrowDown: '\x1b[B', ArrowRight: '\x1b[C', ArrowLeft: '\x1b[D', Home: '\x1b[H', End: '\x1b[F', Delete: '\x1b[3~' }

const sessions = new Map()
const buffers = new Map()
const history = new Map()
let info = null
let ports = []
let view = null

const prefKey = p => `hub.uart.${p.path}`
function prefs(p) {
  const base = { port: '', baud: p.baud || 115200, frame: '8N1', ending: '\n', mode: 'line', hex: false, time: false, scroll: true, sendHex: false }
  try {
    return { ...base, ...JSON.parse(localStorage.getItem(prefKey(p)) || '{}') }
  } catch {
    return base
  }
}
const savePrefs = (p, patch) => localStorage.setItem(prefKey(p), JSON.stringify({ ...prefs(p), ...patch }))

const sessionOf = p => [...sessions.values()].filter(s => s.project === p.path).sort((a, b) => b.openedAt - a.openedAt)[0] || null
const fromB64 = d => Uint8Array.from(atob(d), c => c.charCodeAt(0))

function bufferOf(id) {
  if (!buffers.has(id)) buffers.set(id, { chunks: [], size: 0, loaded: false })
  return buffers.get(id)
}

function addChunk(buf, t, data) {
  buf.chunks.push({ t, data })
  buf.size += data.length
  while (buf.size > KEEP_BYTES && buf.chunks.length > 1) buf.size -= buf.chunks.shift().data.length
}

subscribe('serial.update', msg => {
  sessions.set(msg.session.id, msg.session)
  if (view?.session?.id === msg.session.id || (view && msg.session.project === view.p.path)) {
    view.session = msg.session
    paintBar()
  }
})
subscribe('serial.delete', msg => {
  sessions.delete(msg.id)
  buffers.delete(msg.id)
})
subscribe('serial.data', msg => {
  const s = sessions.get(msg.id)
  if (s) s.rx = msg.rx
  const buf = bufferOf(msg.id)
  const data = fromB64(msg.d)
  addChunk(buf, msg.t, data)
  if (view?.session?.id === msg.id && view.term?.isConnected) {
    appendChunk({ t: msg.t, data })
    paintStats()
  }
})

const stamp = t => {
  const d = new Date(t)
  return `[${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')}] `
}

function hexRows(t, data, withTime) {
  let out = ''
  for (let i = 0; i < data.length; i += 8) {
    const row = data.slice(i, i + 8)
    const hex = [...row].map(b => b.toString(16).padStart(2, '0')).join(' ').padEnd(23)
    const ascii = [...row].map(b => b >= 32 && b < 127 ? String.fromCharCode(b) : '.').join('')
    out += `${withTime ? stamp(t) : ''}${hex}  ${ascii}\n`
  }
  return out
}

function textOf(chunk) {
  const pr = view.prefs
  if (pr.hex) return hexRows(chunk.t, chunk.data, pr.time)
  let text = view.decoder.decode(chunk.data, { stream: true }).replace(ANSI, '').replace(/\r\n/g, '\n').replace(/\r/g, '')
  if (!pr.time) return text
  let out = ''
  for (const ch of text) {
    if (view.lineStart) out += stamp(chunk.t)
    out += ch
    view.lineStart = ch === '\n'
  }
  return out
}

function appendChunk(chunk) {
  const term = view.term
  const text = textOf(chunk)
  if (!text) return
  if (text.includes('\b') || term.textContent.length + text.length > KEEP_CHARS) {
    let all = term.textContent + text
    while (/[^\b\n]\b/.test(all)) all = all.replace(/[^\b\n]\b/g, '')
    term.textContent = all.replace(/\b/g, '').slice(-KEEP_CHARS * 0.8)
  } else term.append(text)
  if (view.prefs.scroll) term.scrollTop = term.scrollHeight
}

function repaintTerm() {
  if (!view?.term) return
  view.decoder = new TextDecoder()
  view.lineStart = true
  view.term.textContent = ''
  const buf = view.session && buffers.get(view.session.id)
  for (const c of buf?.chunks || []) appendChunk(c)
  view.term.scrollTop = view.term.scrollHeight
}

const statusChip = s => {
  if (!s) return '<span class="chip">idle</span>'
  if (s.status === 'open') return `<span class="chip ok"><span class="live-dot"></span>${esc(s.baud)}</span>`
  if (s.status === 'paused') return `<span class="chip on">${icon('zap')}flashing</span>`
  return `<span class="chip ${s.error ? 'bad' : ''}" title="${esc(s.error || '')}">${s.error ? icon('alert') : ''}${esc(s.error ? 'lost' : 'closed')}</span>`
}

function portOptions(pr, s) {
  const list = [...ports]
  const cur = s?.port || pr.port
  if (cur && !list.some(x => x.id === cur)) list.push({ id: cur, name: cur.replace(/^\/dev\/(cu\.)?/, '') })
  return list.length ? list.map(x => `<option value="${esc(x.id)}" ${x.id === cur ? 'selected' : ''}>${esc(x.name)}</option>`).join('') : '<option value="">No USB serial</option>'
}

function paintBar() {
  const bar = view && $('#uartbar', view.body)
  if (!bar) return
  const { prefs: pr, session: s } = view
  const open = s?.status === 'open' || s?.status === 'paused'
  const dis = open ? 'disabled' : ''
  bar.innerHTML = `
    <select class="input uart-port" id="uport" ${dis} title="Port">${portOptions(pr, s)}</select>
    <button class="btn sm icon" data-uact="ports" title="Rescan ports" ${dis}>${icon('refresh')}</button>
    <input class="input mono uart-baud" id="ubaud" list="ubauds" value="${esc(s?.baud || pr.baud)}" ${dis} title="Baud">
    <datalist id="ubauds">${BAUDS.map(b => `<option value="${b}">`).join('')}</datalist>
    <select class="input uart-frame" id="uframe" ${dis} title="Data bits, parity, stop">${(info?.frames || ['8N1']).map(f => `<option ${f === (s?.frame || pr.frame) ? 'selected' : ''}>${f}</option>`).join('')}</select>
    ${open ? `<button class="btn sm danger" data-uact="close">${icon('stop')}Disconnect</button>` : `<button class="btn sm primary" data-uact="open" ${ports.length || pr.port ? '' : 'disabled'}>${icon('plug')}Connect</button>`}`
  paintTools()
}

function paintTools() {
  const tools = view && $('#uarttools', view.body)
  if (!tools) return
  const { prefs: pr, session: s } = view
  const open = s?.status === 'open'
  const tog = (key, ic, label, title) => `<button class="chip ${pr[key] ? 'on' : ''}" data-utog="${key}" title="${title}">${icon(ic)}${label}</button>`
  tools.innerHTML = `
    ${tog('mode', 'terminal', pr.mode === 'keys' ? 'Keys' : 'Line', 'Line: send a line. Keys: type straight into the device')}
    ${tog('hex', 'grid', 'Hex', 'Hex view')}
    ${tog('time', 'clock', 'Time', 'Timestamps')}
    ${tog('scroll', 'pulse', 'Follow', 'Auto scroll')}
    <span class="sp" style="flex:1"></span>
    ${statusChip(s)}
    <span class="small muted mono" id="ustats"></span>
    ${info?.reset ? `<button class="btn sm icon" data-uact="reset" title="Reset board (DTR/RTS)" ${open ? '' : 'disabled'}>${icon('power')}</button>` : ''}
    <button class="btn sm icon" data-uact="save" title="Save log">${icon('download')}</button>
    <button class="btn sm icon" data-uact="clear" title="Clear">${icon('trash')}</button>`
  $$('[data-utog="mode"]', tools).forEach(b => b.classList.toggle('on', pr.mode === 'keys'))
  paintStats()
  paintInput()
}

function paintStats() {
  const el = view && $('#ustats', view.body)
  const s = view?.session
  if (el) el.textContent = s ? `↓${bytes(s.rx || 0)} ↑${bytes(s.tx || 0)}` : ''
}

function paintInput() {
  const box = view && $('#uartin', view.body)
  if (!box) return
  const { prefs: pr, session: s } = view
  const open = s?.status === 'open'
  view.term.classList.toggle('keys', pr.mode === 'keys' && open)
  if (pr.mode === 'keys') {
    box.innerHTML = `<span class="small muted row" style="gap:6px">${icon('terminal')}${open ? 'Click the terminal and type' : 'Connect to type'}</span>`
    return
  }
  box.innerHTML = `<form class="row" id="usend" style="gap:6px;flex:1">
      <input class="input mono" id="utext" placeholder="${pr.sendHex ? '48 65 6c 6c 6f' : 'Send'}" autocomplete="off" ${open ? '' : 'disabled'} style="flex:1">
      <select class="input uart-end" id="uend" title="Line ending">${ENDINGS.map(([v, l]) => `<option value="${esc(JSON.stringify(v))}" ${v === pr.ending ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <button type="button" class="chip ${pr.sendHex ? 'on' : ''}" data-utog="sendHex" title="Send hex bytes">0x</button>
      <button class="btn sm primary" ${open ? '' : 'disabled'}>${icon('send')}</button>
    </form>`
  const text = $('#utext', box)
  const hist = history.get(view.p.path) || []
  let at = hist.length
  text.addEventListener('keydown', e => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    at = Math.max(0, Math.min(hist.length, at + (e.key === 'ArrowUp' ? -1 : 1)))
    text.value = hist[at] ?? ''
  })
  $('#uend', box).addEventListener('change', e => setPref({ ending: JSON.parse(e.target.value) }, false))
  $('#usend', box).addEventListener('submit', async e => {
    e.preventDefault()
    const value = text.value
    const ok = await send(view.prefs.sendHex ? { hex: value } : { text: value + view.prefs.ending })
    if (!ok) return
    if (value && hist.at(-1) !== value) hist.push(value)
    history.set(view.p.path, hist.slice(-50))
    at = hist.length
    text.value = ''
  })
  if (open) text.focus({ preventScroll: true })
}

let queue = Promise.resolve()

function send(body) {
  const s = view?.session
  if (s?.status !== 'open') return Promise.resolve(false)
  const job = queue.then(() => api(`/api/serial/${s.id}/write`, { method: 'POST', body })).then(out => {
    s.tx = out.tx
    paintStats()
    return true
  }, e => (toast(e.message, 'bad'), false))
  queue = job
  return job
}

function setPref(patch, repaint = true) {
  savePrefs(view.p, patch)
  view.prefs = prefs(view.p)
  if (repaint) paintTools()
}

async function loadPorts() {
  ports = await api('/api/serial/ports').catch(() => [])
}

async function connect() {
  const { p, prefs: pr } = view
  const port = $('#uport', view.body)?.value
  const baud = Number($('#ubaud', view.body)?.value)
  const frame = $('#uframe', view.body)?.value || '8N1'
  if (!port) return toast('Pick a port', 'bad')
  savePrefs(p, { port, baud, frame })
  view.prefs = prefs(p)
  const old = view.session
  const s = await run(api('/api/serial', { method: 'POST', body: { project: p.path, port, baud, frame } })).catch(() => null)
  if (!s) return
  if (old && buffers.has(old.id)) buffers.set(s.id, buffers.get(old.id))
  bufferOf(s.id).loaded = true
  if (old) sessions.delete(old.id)
  sessions.set(s.id, s)
  view.session = s
  paintBar()
  if (pr.mode === 'keys') view.term.focus()
}

function saveLog() {
  const text = view.term.textContent
  if (!text) return toast('Nothing to save', 'bad')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' }))
  a.download = `${view.p.name}-uart-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-')}.txt`
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

function onKey(e) {
  if (view?.prefs.mode !== 'keys' || view.session?.status !== 'open') return
  if (e.metaKey || (e.ctrlKey && e.key === 'v')) return
  let data = KEYS[e.key]
  if (!data && e.ctrlKey && /^[a-z]$/i.test(e.key)) data = String.fromCharCode(e.key.toUpperCase().charCodeAt(0) - 64)
  if (!data && e.key.length === 1 && !e.ctrlKey && !e.altKey) data = e.key
  if (!data) return
  e.preventDefault()
  send({ text: data })
}

function onPaste(e) {
  if (view?.prefs.mode !== 'keys' || view.session?.status !== 'open') return
  e.preventDefault()
  const text = e.clipboardData.getData('text')
  if (text) send({ text: text.replace(/\r?\n/g, '\r') })
}

async function onAction(e) {
  const btn = e.target.closest('[data-uact], [data-utog]')
  if (!btn || !view) return
  const tog = btn.dataset.utog
  if (tog) {
    const patch = tog === 'mode' ? { mode: view.prefs.mode === 'keys' ? 'line' : 'keys' } : { [tog]: !view.prefs[tog] }
    setPref(patch)
    if (tog === 'hex' || tog === 'time') repaintTerm()
    if (tog === 'mode' && view.prefs.mode === 'keys') view.term.focus()
    return
  }
  const act = btn.dataset.uact
  const s = view.session
  if (act === 'open') return connect()
  if (act === 'close' && s) return run(api(`/api/serial/${s.id}/close`, { method: 'POST' }))
  if (act === 'ports') {
    await loadPorts()
    return paintBar()
  }
  if (act === 'reset' && s) return run(api(`/api/serial/${s.id}/reset`, { method: 'POST' }), 'Board reset')
  if (act === 'save') return saveLog()
  if (act === 'clear') {
    if (s) buffers.set(s.id, { chunks: [], size: 0, loaded: true })
    return repaintTerm()
  }
}

export async function uartTab(p, body) {
  body.innerHTML = `<div class="uart">
    <div class="row uart-bar" id="uartbar"></div>
    <div class="row uart-tools" id="uarttools"></div>
    <pre class="term uart-term" id="uterm" tabindex="0"></pre>
    <div class="row uart-in" id="uartin"></div>
  </div>`
  view = { p, body, prefs: prefs(p), session: null, term: $('#uterm', body), decoder: new TextDecoder(), lineStart: true }
  const v = view
  if (!body.uartBound) {
    body.addEventListener('click', onAction)
    body.uartBound = true
  }
  v.term.addEventListener('keydown', onKey)
  v.term.addEventListener('paste', onPaste)
  const [list, inf] = await Promise.all([api('/api/serial').catch(() => []), info ? info : api('/api/serial/info').catch(() => null), loadPorts()])
  if (view !== v) return
  info = inf
  for (const s of list) sessions.set(s.id, s)
  v.session = sessionOf(p)
  if (v.session && !bufferOf(v.session.id).loaded) {
    const log = await api(`/api/serial/${v.session.id}`).catch(() => null)
    if (view !== v) return
    const buf = bufferOf(v.session.id)
    buf.chunks = []
    buf.size = 0
    for (const c of log?.chunks || []) addChunk(buf, c.t, fromB64(c.d))
    buf.loaded = true
  }
  paintBar()
  repaintTerm()
}

export const holdsUart = body => view?.body === body

export function leaveUart(body) {
  if (view?.body.isConnected && !holdsUart(body)) return
  view = null
}
