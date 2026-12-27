import { icon } from '../../shell/ui/icons.js'
import { $, $$, esc, api, run, toast, empty } from '../../shell/ui/core.js'
import { state } from '../../shell/ui/shared.js'
import { subscribe } from '../../shell/ui/live.js'
import { qrSvg } from './qr.js'
import { openMirror } from './mirror.js'

const POLL_MS = 3000
const LINKS = { usb: ['usb', 'USB'], wifi: ['wifi', 'Wi-Fi'], emulator: ['laptop', 'Emulator'] }
const WAYS = [['qr', 'qr', 'QR code'], ['code', 'grid', 'Pair code'], ['ip', 'wifi', 'IP'], ['usb', 'usb', 'USB']]
const STEPS = {
  qr: [['settings', 'Developer options'], ['wifi', 'Wireless debugging'], ['qr', 'Pair with QR code']],
  code: [['settings', 'Developer options'], ['wifi', 'Wireless debugging'], ['grid', 'Pair with code']],
  ip: [['wifi', 'Same Wi-Fi'], ['link', 'Paired before']],
  usb: [['settings', 'Tap build number 7 times'], ['checkbox', 'USB debugging'], ['usb', 'Plug in'], ['check', 'Allow']]
}
const PAIR_STATES = { waiting: ['qr', 'Scan with phone'], pairing: ['refresh', 'Pairing'], done: ['check', 'Paired'], error: ['alert', 'Failed'], expired: ['clock', 'Expired'] }

let view = null
let targets = []

const steps = list => `<div class="adb-steps">${list.map(([ic, label]) => `<span class="chip">${icon(ic)}${esc(label)}</span>`).join(icon('right'))}</div>`

export const adbTargets = () => targets

export async function loadAdbTargets() {
  const status = await api('/api/adb').catch(() => null)
  targets = (status?.devices || []).filter(device => device.status === 'ready')
  return targets
}

function guideHtml(status) {
  const install = status.install.map(option => `<div class="adb-cmd"><span class="chip">${esc(option.label)}</span><code class="mono ellipsis">${esc(option.cmd)}</code><button class="btn sm icon" data-dv="copy" data-text="${esc(option.cmd)}" title="Copy">${icon('copy')}</button></div>`).join('')
  return `<div class="adb-guide">
    <div class="adb-title">${icon('phone')}<b>ADB not found</b></div>
    <div class="adb-step"><span class="adb-num">1</span><div class="col"><b>Install</b>${install}
      <a class="btn sm" href="${esc(status.url)}" target="_blank" rel="noopener">${icon('download')}Platform Tools</a></div></div>
    <div class="adb-step"><span class="adb-num">2</span><div class="col"><b>Find</b>
      <button class="btn sm primary" data-dv="rescan">${icon('refresh')}Check again</button></div></div>
    <div class="adb-step"><span class="adb-num">3</span><div class="col"><b>Or set path</b>
      <form class="row" data-dvform="path"><input class="input mono" name="path" placeholder="~/platform-tools" aria-label="ADB path" required><button class="btn sm">${icon('check')}Use</button></form></div></div>
  </div>`
}

function deviceHtml(device) {
  const [ic, label] = LINKS[device.link]
  const ready = device.status === 'ready'
  const attrs = `data-serial="${esc(device.serial)}"`
  const target = state.ui.adbDevice === device.serial
  const hint = device.status === 'unauthorized' ? 'Allow on phone' : device.status
  return `<div class="pp-cmd adb-device">
    <span class="adb-icon">${icon(device.link === 'emulator' ? 'laptop' : 'phone')}</span>
    <div class="col" style="flex:1;min-width:0"><b class="ellipsis">${esc(device.name)}</b>
      <div class="chips"><span class="chip" title="${esc(device.serial)}">${icon(ic)}${label}</span>${device.android ? `<span class="chip">Android ${esc(device.android)}</span>` : ''}${ready ? '' : `<span class="chip warn">${icon('alert')}${esc(hint)}</span>`}</div></div>
    ${ready ? `<button class="btn sm icon ${target ? 'ok-btn' : ''}" data-dv="target" ${attrs} title="${target ? 'Run target' : 'Use as run target'}" aria-pressed="${target}">${icon(target ? 'check' : 'target')}</button>` : ''}
    ${ready && device.link === 'usb' ? `<button class="btn sm icon" data-dv="wireless" ${attrs} title="Switch to Wi-Fi">${icon('wifi')}</button>` : ''}
    ${device.link === 'wifi' ? `<button class="btn sm icon" data-dv="disconnect" ${attrs} title="Disconnect">${icon('x')}</button>` : ''}
    ${ready ? `<button class="btn sm primary" data-dv="mirror" ${attrs} data-name="${esc(device.name)}">${icon('cast')}Mirror</button>` : ''}
  </div>`
}

function qrHtml() {
  const pair = view.pair
  if (!pair) return `<button class="btn primary" data-dv="qr">${icon('qr')}Show QR code</button>`
  const [ic, label] = PAIR_STATES[pair.status]
  const live = pair.status === 'waiting' || pair.status === 'pairing'
  const kind = pair.status === 'done' ? 'ok' : live ? 'on' : 'bad'
  return `${live ? `<div class="adb-qr">${qrSvg(pair.text)}</div>` : ''}
    <span class="chip ${kind}">${icon(ic)}${esc(pair.error || label)}</span>
    ${live ? '' : `<button class="btn sm" data-dv="qr">${icon('refresh')}New code</button>`}`
}

function wayHtml() {
  const forms = {
    qr: `<div class="adb-qrbox" id="adbqr">${qrHtml()}</div>`,
    code: `<div id="adbpairing" class="chips"></div><form class="row" data-dvform="pair"><input class="input mono" name="host" placeholder="192.168.0.10:37000" aria-label="Pairing IP and port" autocomplete="off" required style="flex:1"><input class="input mono adb-code" name="code" placeholder="000000" aria-label="Pairing code" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" autocomplete="off" required><button class="btn sm primary">${icon('link')}Pair</button></form>`,
    ip: `<div id="adbopen" class="chips"></div><form class="row" data-dvform="connect"><input class="input mono" name="host" placeholder="192.168.0.10:5555" aria-label="Device IP and port" autocomplete="off" required style="flex:1"><button class="btn sm primary">${icon('plug')}Connect</button></form>`,
    usb: ''
  }
  return `${steps(STEPS[view.way])}${forms[view.way]}`
}

function paintWay() {
  const box = $('#adbway', view.body)
  if (!box) return
  box.innerHTML = wayHtml()
  $$('[data-way]', view.body).forEach(tab => tab.classList.toggle('on', tab.dataset.way === view.way))
  paintNearby()
}

function paintNearby() {
  const fill = (id, type) => {
    const box = $(id, view.body)
    if (box) box.innerHTML = view.status.nearby.filter(service => service.type === type).map(service => `<button type="button" class="chip on" data-dv="fill" data-host="${esc(service.address)}">${icon('live')}${esc(service.address)}</button>`).join('')
  }
  fill('#adbpairing', 'pairing')
  fill('#adbopen', 'connect')
}

function paintDevices() {
  const { devices, version, path, source } = view.status
  const html = `<div class="row adb-head"><span class="chip ok" title="${esc(`${path} (${source})`)}">${icon('check')}ADB ${esc(version)}</span><span style="flex:1"></span><button class="btn sm icon" data-dv="rescan" title="Refresh">${icon('refresh')}</button></div>
    ${devices.map(deviceHtml).join('') || empty('phone', 'No device')}`
  const box = $('#adblist', view.body)
  if (box && view.listHtml !== html) box.innerHTML = html
  view.listHtml = html
}

function paint() {
  const { status, body } = view
  if (!status.found) {
    body.innerHTML = guideHtml(status)
    return
  }
  if (!$('#adblist', body)) {
    view.listHtml = ''
    body.innerHTML = `<div class="adb"><div id="adblist"></div>
      <div class="tabs adb-ways">${WAYS.map(([id, ic, label]) => `<button class="tab" data-dv="way" data-way="${id}">${icon(ic)}<span>${label}</span></button>`).join('')}</div>
      <div id="adbway" class="adb-way"></div></div>`
    paintWay()
  }
  paintDevices()
  paintNearby()
}

const readyKey = status => (status?.devices || []).filter(device => device.status === 'ready').map(device => device.serial).sort().join('|')

function useStatus(status) {
  const changed = readyKey(status) !== readyKey(view.status)
  const wasFound = view.status?.found
  view.status = status
  targets = (status.devices || []).filter(device => device.status === 'ready')
  if (changed) view.onChange()
  if (status.found || wasFound !== false) paint()
}

async function refresh(fresh = false) {
  const current = view
  clearTimeout(current.timer)
  try {
    const status = await api(`/api/adb${fresh ? '?fresh=1' : ''}`)
    if (view !== current) return
    useStatus(status)
    current.failed = false
  } catch (e) {
    if (view !== current) return
    if (!current.failed) toast(e.message, 'bad')
    current.failed = true
    if (!current.status) current.body.innerHTML = `<div class="adb">${empty('alert', 'ADB failed')}<button class="btn" data-dv="rescan">${icon('refresh')}Retry</button></div>`
  }
  schedule()
}

function schedule() {
  const current = view
  clearTimeout(current.timer)
  current.timer = setTimeout(() => {
    if (view !== current) return
    if (!current.body.isConnected) return leaveDevices()
    if (document.hidden || current.status?.found === false) return schedule()
    refresh()
  }, POLL_MS)
}

async function busy(button, work) {
  if (button) button.disabled = true
  try {
    return await work()
  } catch {} finally {
    if (button) button.disabled = false
  }
}

const post = (path, body) => api(`/api/adb/${path}`, { method: 'POST', body })

async function startQr() {
  const current = view
  const pair = await run(post('qr'))
  if (view !== current) return
  current.pair = pair
  paintQr()
}

function paintQr() {
  const box = view && $('#adbqr', view.body)
  if (box) box.innerHTML = qrHtml()
}

const actions = {
  rescan: button => busy(button, () => refresh(true)),
  copy: button => navigator.clipboard.writeText(button.dataset.text).then(() => toast('Copied'), () => toast('Copy failed', 'bad')),
  mirror: button => openMirror(button.dataset.serial, button.dataset.name),
  target: button => {
    state.ui.adbDevice = state.ui.flutterDevice = button.dataset.serial
    paintDevices()
  },
  wireless: button => busy(button, async () => {
    await run(post('wireless', { serial: button.dataset.serial }), 'On Wi-Fi, unplug now')
    await refresh()
  }),
  disconnect: button => busy(button, async () => {
    await run(post('disconnect', { serial: button.dataset.serial }), 'Disconnected')
    await refresh()
  }),
  way: button => {
    view.way = button.dataset.way
    paintWay()
  },
  fill: button => {
    const form = $('#adbway form', view.body)
    form.host.value = button.dataset.host
    ;(form.code || form.host).focus()
  },
  qr: button => busy(button, startQr)
}

const forms = {
  path: async form => useStatus(await run(post('path', { path: form.path.value }), 'ADB ready')),
  connect: async form => {
    await run(post('connect', { host: form.host.value }), 'Connected')
    form.reset()
    await refresh()
  },
  pair: async form => {
    const { serial } = await run(post('pair', { host: form.host.value, code: form.code.value }))
    toast(serial ? 'Paired and connected' : 'Paired, now connect by IP')
    form.reset()
    if (!serial) {
      view.way = 'ip'
      paintWay()
    }
    await refresh()
  }
}

function onClick(event) {
  const button = event.target.closest('[data-dv]')
  if (button && view) actions[button.dataset.dv](button)
}

function onSubmit(event) {
  const form = event.target.closest('[data-dvform]')
  if (!form || !view) return
  event.preventDefault()
  busy(form.querySelector('button'), () => forms[form.dataset.dvform](form))
}

subscribe('adb.pair', ({ pair }) => {
  if (!view?.pair || view.pair.id !== pair.id) return
  Object.assign(view.pair, pair)
  paintQr()
  if (pair.status !== 'done') return
  toast(pair.serial ? 'Paired and connected' : 'Paired, now connect by IP')
  refresh()
})

export function devicesTab(body, onChange) {
  leaveDevices()
  body.innerHTML = '<div class="pp-loading"><div class="spin"></div><span>Looking for ADB</span></div>'
  view = { body, onChange, status: null, way: 'qr', pair: null, listHtml: '', timer: null }
  if (!body.adbBound) {
    body.addEventListener('click', onClick)
    body.addEventListener('submit', onSubmit)
    body.adbBound = true
  }
  return refresh()
}

export const holdsDevices = body => view?.body === body

export function leaveDevices(body = view?.body) {
  if (!view || (view.body.isConnected && !holdsDevices(body))) return
  clearTimeout(view.timer)
  if (['waiting', 'pairing'].includes(view.pair?.status)) api('/api/adb/qr', { method: 'DELETE' }).catch(() => {})
  view = null
}
