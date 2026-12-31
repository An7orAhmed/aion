import { addApp } from '../../shell/ui/appcenter.js'
import { $, esc, api, toast } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { on } from '../../shell/ui/shared.js'
import { POPOUT, renderTaskbar } from '../../shell/ui/dockwin.js'
import { subscribe } from '../../shell/ui/live.js'
import { TerminalView } from './view.js'

const KEY = 'hub.terminal'
const OPEN_MESSAGE = 'terminal-open'
const DEFAULT_HEIGHT = 300
const MIN_HEIGHT = 120
const PAGE_SPACE = 200
const STEP = 24
const MAX_RETRY_MS = 10000

const panel = $('#terminal')
const tabs = new Map()
let activeId = null
let isBuilt = false
let isOpen = false
let hasShells = false
let height = DEFAULT_HEIGHT
let resizeFrame = 0

function loadState() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    return {}
  }
}

const saveState = () => localStorage.setItem(KEY, JSON.stringify({ isOpen, height, activeId }))
const fitHeight = value => Math.round(Math.max(MIN_HEIGHT, Math.min(innerHeight - PAGE_SPACE, value)))

const goTo = folder => `cd ${folder.startsWith('~/') ? '~/' : ''}'${folder.replace(/^~\//, '').replaceAll("'", "'\\''")}'`

function send(tab, message) {
  if (tab.socket?.readyState === WebSocket.OPEN) tab.socket.send(JSON.stringify(message))
}

function layout() {
  const visible = fitHeight(height)
  const root = document.documentElement.style
  root.setProperty('--term-size', `${visible}px`)
  root.setProperty('--term-h', isOpen ? `${visible}px` : '0px')
  $('.term-grip', panel)?.setAttribute('aria-valuenow', visible)
  resizeFrame ||= requestAnimationFrame(() => {
    resizeFrame = 0
    dispatchEvent(new Event('resize'))
  })
}

function connect(tab) {
  clearTimeout(tab.retryTimer)
  if (tab.socket) return
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/terminal?id=${tab.id}`)
  const decoder = new TextDecoder()
  socket.binaryType = 'arraybuffer'
  tab.socket = socket
  socket.onopen = () => {
    tab.retries = 0
    tab.view.fit()
    send(tab, { type: 'start', folder: tab.folder, ...tab.view.size() })
  }
  socket.onmessage = ({ data }) => {
    if (typeof data !== 'string') return tab.view.write(decoder.decode(data, { stream: true }))
    const message = JSON.parse(data)
    if (message.type === 'replay') {
      tab.view.reset()
      if (message.name && !tab.title) {
        tab.title = message.name
        paintTabs()
      }
    }
    if (message.type === 'replay' && tab.folder && message.name === undefined) {
      send(tab, { type: 'input', data: `${goTo(tab.folder)}\r` })
      tab.title = tab.folder.split('/').pop()
      tab.folder = null
      paintTabs()
    }
    if (message.type === 'live') tab.view.isLive = true
    if (message.type !== 'exit') return
    if (message.error) toast(message.error, 'bad')
    socket.onclose = null
    socket.close()
    removeTab(tab)
  }
  socket.onclose = () => {
    tab.socket = null
    if (isOpen) tab.retryTimer = setTimeout(connect, Math.min(MAX_RETRY_MS, 500 * 2 ** tab.retries++), tab)
  }
}

function paintTabs() {
  $('.term-tabs', panel).innerHTML = [...tabs.values()].map(tab => {
    const name = tab.title || `Terminal ${tab.number}`
    return `<div class="term-tab ${tab.id === activeId ? 'on' : ''}">
      <button class="term-pick" role="tab" aria-selected="${tab.id === activeId}" data-act="termPick" data-id="${tab.id}" title="${esc(name)}">${icon('terminal')}<span class="ellipsis">${esc(name)}</span></button>
      <button class="tb-x" data-act="termClose" data-id="${tab.id}" title="End shell" aria-label="End ${esc(name)}">${icon('x')}</button>
    </div>`
  }).join('')
}

function nextNumber() {
  const used = new Set([...tabs.values()].map(tab => tab.number))
  let number = 1
  while (used.has(number)) number++
  return number
}

const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6)

function addTab(id = newId(), folder = null) {
  if (tabs.has(id)) return tabs.get(id)
  const host = document.createElement('div')
  host.className = 'term-body'
  host.tabIndex = -1
  $('.term-views', panel).append(host)
  const tab = { id, folder, host, number: nextNumber(), title: '', socket: null, retryTimer: null, retries: 0 }
  tab.view = new TerminalView(host, {
    onInput: data => send(tab, { type: 'input', data }),
    onResize: size => send(tab, { type: 'resize', ...size }),
    onTitle: title => {
      tab.title = title
      paintTabs()
    }
  })
  tabs.set(id, tab)
  connect(tab)
  return tab
}

function pickTab(id, { focus = true } = {}) {
  activeId = id
  for (const tab of tabs.values()) tab.host.classList.toggle('on', tab.id === id)
  paintTabs()
  $('.term-tab.on', panel)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  saveState()
  if (focus) tabs.get(id).view.focus()
}

function removeTab(tab) {
  const ids = [...tabs.keys()]
  const at = ids.indexOf(tab.id)
  if (at < 0) return
  clearTimeout(tab.retryTimer)
  tab.host.remove()
  tabs.delete(tab.id)
  hasShells = tabs.size > 0
  if (!tabs.size) {
    activeId = null
    return setOpen(false)
  }
  if (tab.id === activeId) pickTab(ids[at + 1] || ids[at - 1], { focus: isOpen })
  else paintTabs()
}

function build() {
  isBuilt = true
  panel.innerHTML = `<div class="term-in">
    <div class="term-grip" role="separator" aria-orientation="horizontal" aria-label="Terminal height" aria-valuemin="${MIN_HEIGHT}" tabindex="0"></div>
    <div class="term-head">
      <div class="term-tabs" role="tablist"></div>
      <button class="tb-tool" data-act="termNew" title="New terminal" aria-label="New terminal">${icon('plus')}</button>
      <button class="tb-tool" data-act="termClear" title="Clear" aria-label="Clear terminal">${icon('broom')}</button>
    </div>
    <div class="term-views"></div>
  </div>`
  bindGrip($('.term-grip', panel))
}

async function showTabs(focus) {
  const running = await api('/api/terminals').catch(() => [])
  if (!isOpen) return
  running.forEach(id => addTab(id))
  if (!tabs.size) addTab()
  hasShells = true
  tabs.forEach(connect)
  const wanted = activeId || loadState().activeId
  pickTab(tabs.has(wanted) ? wanted : tabs.keys().next().value, { focus })
}

function bindGrip(grip) {
  const setHeight = value => {
    height = fitHeight(value)
    layout()
  }
  grip.addEventListener('pointerdown', event => {
    if (event.button) return
    event.preventDefault()
    grip.setPointerCapture(event.pointerId)
    const startY = event.clientY
    const startHeight = fitHeight(height)
    const move = next => setHeight(startHeight + startY - next.clientY)
    document.body.classList.add('term-drag')
    grip.addEventListener('pointermove', move)
    grip.addEventListener('lostpointercapture', () => {
      grip.removeEventListener('pointermove', move)
      document.body.classList.remove('term-drag')
      saveState()
    }, { once: true })
  })
  grip.addEventListener('dblclick', () => {
    setHeight(DEFAULT_HEIGHT)
    saveState()
  })
  grip.addEventListener('keydown', event => {
    const direction = { ArrowUp: 1, ArrowDown: -1 }[event.key]
    if (!direction) return
    event.preventDefault()
    setHeight(fitHeight(height) + direction * STEP)
    saveState()
  })
}

function setOpen(open, { focus = true } = {}) {
  isOpen = open
  if (open && !isBuilt) build()
  panel.inert = !open
  layout()
  saveState()
  renderTaskbar()
  if (open) return showTabs(focus)
  for (const tab of tabs.values()) clearTimeout(tab.retryTimer)
}

function openIn(folder) {
  if (!isOpen) setOpen(true)
  pickTab(addTab(newId(), folder).id)
  window.focus()
}

if (POPOUT) {
  on('termOpen', ({ dataset }) => {
    const main = window.opener
    if (!main || main.closed) return toast('Main window is closed', 'bad')
    main.postMessage({ type: OPEN_MESSAGE, folder: dataset.path }, location.origin)
    main.focus()
  })
} else {
  addApp({ act: 'termToggle', icon: 'terminal', label: 'Terminal', hint: 'Terminal (Ctrl + `)', group: 'System', isOn: () => isOpen || hasShells, check: async () => (hasShells = (await api('/api/terminals')).length > 0) })
  on('termToggle', () => setOpen(!isOpen))
  on('termOpen', ({ dataset }) => openIn(dataset.path))
  addEventListener('message', ({ origin, data }) => {
    if (origin === location.origin && data?.type === OPEN_MESSAGE && typeof data.folder === 'string') openIn(data.folder)
  })
  on('termNew', () => pickTab(addTab().id))
  on('termPick', el => pickTab(el.dataset.id))
  on('termClose', el => {
    const tab = tabs.get(el.dataset.id)
    if (tab?.socket?.readyState === WebSocket.OPEN) send(tab, { type: 'kill' })
    else if (tab) removeTab(tab)
  })
  on('termClear', () => {
    const { view } = tabs.get(activeId)
    view.clear()
    view.focus()
  })
  subscribe('terminals', ({ ids }) => {
    if (!isOpen || !activeId) return
    ids.forEach(id => addTab(id))
    paintTabs()
  })
  addEventListener('keydown', event => {
    if (!event.ctrlKey || event.code !== 'Backquote') return
    event.preventDefault()
    setOpen(!isOpen)
  })
  let lastInnerHeight = innerHeight
  addEventListener('resize', () => {
    if (innerHeight === lastInnerHeight) return
    lastInnerHeight = innerHeight
    layout()
  })
  const saved = loadState()
  height = Number(saved.height) || DEFAULT_HEIGHT
  activeId = saved.activeId || null
  if (saved.isOpen) setOpen(true, { focus: false })
}
