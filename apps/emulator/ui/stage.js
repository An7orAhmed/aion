import { BOOTING } from '../../devices/ui/mirror.js'
import { $, drawer, esc, toast } from '../../shell/ui/core.js'
import { focusWindowByKey, resizeWindow, updateWindowMeta, workArea } from '../../shell/ui/dockwin.js'
import { icon } from '../../shell/ui/icons.js'

const DRAG = 0.02
const HOLD_MS = 600
const TWICE_MS = 280
const TYPE_MS = 120
const WHEEL_MS = 90
const KEYS = { Enter: 'enter', Backspace: 'backspace', Tab: 'tab', Escape: 'escape', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', Home: 'home', End: 'end' }
const PHONE_KEYS = new Set(['Enter', 'Backspace', 'Tab'])
const SIZES = [['phone', 'phone', 'Phone', '390x844'], ['tablet', 'square', 'Tablet', '820x1180'], ['desktop', 'monitor', 'Desktop', '800x1280']]
const PHONE = { width: 390, height: 844 }
const BAR_WIDTH = 480
const LAST_URL = 'aion.emulator.url'

const button = (name, ic, label, value = '') => `<button type="button" class="btn icon" data-e="${name}" data-value="${value}" title="${label}" aria-label="${label}">${icon(ic)}</button>`
const gap = '<span class="emu-gap"></span>'
const themes = button('theme', 'contrast', 'Dark or light')
const turn = button('size', 'rotateCw', 'Turn')
const bars = {
  ios: `${turn}${gap}${button('key', 'home', 'Home', 'home')}${gap}${themes}`,
  web: `${button('key', 'left', 'Back', 'back')}${button('key', 'right', 'Forward', 'forward')}${button('key', 'refresh', 'Reload', 'reload')}${gap}${turn}${themes}`
}
const address = `<span class="emu-mark">${icon('globe')}</span><form class="emu-address" data-e="address"><input class="input mono" name="url" placeholder="localhost:3000" aria-label="Web address" autocomplete="off" autocapitalize="off" spellcheck="false" required></form>
  <div class="emu-sizes" role="group" aria-label="Device">${SIZES.map(([size, ic, label]) => button('size', ic, label, size)).join('')}</div>`

export function openStage({ kind, name, key, actions, connect }) {
  if (focusWindowByKey(key)) return
  let stage = null
  const isWeb = kind === 'web'
  const html = `<div class="mirror-stage" data-e="stage"><canvas data-e="canvas" tabindex="0" aria-label="${esc(name)} screen"></canvas><div class="mirror-cover" data-e="cover"></div></div><div class="mirror-bar">${bars[kind]}</div>`
  const box = drawer(name, html, { actions: `${isWeb ? address : ''}${actions}`, docked: true, newWindow: true, cls: `mirror-drawer${isWeb ? ' emu-web' : ''}`, onClose: () => stage?.destroy() })
  Object.assign(box.dataset, { winKey: key, winIcon: isWeb ? 'globe' : 'apple' })
  $('[data-act="dockWinMenu"]', box).dataset.popout = '0'
  updateWindowMeta(box)
  stage = mount(box, kind, connect)
}

function mount(root, kind, connect) {
  const part = name => $(`[data-e="${name}"]`, root)
  const [canvas, area, cover, form] = ['canvas', 'stage', 'cover', 'address'].map(part)
  const context = canvas.getContext('2d', { alpha: false })
  let socket = null
  let size = null
  let touch = null
  let lastTap = null
  let typed = ''
  let typeTimer = null
  let wheel = null
  let isDark = false
  let isEnded = false
  let isEditing = false
  let isGone = false

  const send = message => socket?.readyState === WebSocket.OPEN && socket.send(JSON.stringify(message))

  function fit() {
    if (!size || !area.clientWidth) return
    const scale = Math.min(area.clientWidth / size.width, area.clientHeight / size.height)
    canvas.style.width = `${Math.floor(size.width * scale)}px`
    canvas.style.height = `${Math.floor(size.height * scale)}px`
  }

  function fitWindow() {
    const { width, height: tall } = size || PHONE
    const ratio = width / tall
    const space = workArea()
    const frame = root.getBoundingClientRect()
    const [sideX, sideY] = [frame.width - area.clientWidth, frame.height - area.clientHeight]
    const height = Math.min(space.h - sideY, (space.w * 0.8 - sideX) / ratio, ratio > 1 ? 620 : 820)
    resizeWindow(root, Math.min(space.w, Math.max(form ? BAR_WIDTH : 0, Math.round(height * ratio + sideX))), Math.round(height + sideY))
  }

  function end(label) {
    if (isEnded) return
    isEnded = true
    cover.hidden = false
    cover.innerHTML = `<div class="col mirror-end">${icon('power')}<b>${esc(label)}</b><button class="btn primary" data-e="retry">${icon('refresh')}Connect</button></div>`
    part('retry').onclick = open
  }

  function showAddress(url) {
    if (!/^https?:/.test(url || '')) return
    localStorage.setItem(LAST_URL, url)
    if (isEditing || form.url.value === url) return
    form.url.value = url
    if (document.activeElement === form.url) form.url.select()
  }

  function markSize() {
    const shown = [size.width, size.height].sort((a, b) => a - b).join('x')
    for (const [name, , , sides] of SIZES) $(`.emu-sizes [data-value="${name}"]`, root).setAttribute('aria-pressed', shown === sides)
  }

  const onJson = {
    size({ width, height, address: url }) {
      const isNew = width !== size?.width || height !== size?.height
      size = { width, height }
      if (form) {
        showAddress(url)
        markSize()
      }
      if (!isNew) return
      fit()
      fitWindow()
    },
    note: ({ text }) => toast(text, 'bad'),
    error: ({ error }) => end(error)
  }

  async function draw(data) {
    const image = await createImageBitmap(new Blob([data], { type: 'image/jpeg' })).catch(() => null)
    if (!image || isGone) return
    if (canvas.width !== image.width || canvas.height !== image.height) Object.assign(canvas, { width: image.width, height: image.height })
    context.drawImage(image, 0, 0)
    image.close()
    fit()
    if (cover.hidden) return
    cover.hidden = true
  }

  async function open() {
    isEnded = false
    cover.hidden = false
    cover.innerHTML = BOOTING
    const target = await connect().catch(({ message }) => void end(message))
    if (!target || isGone) return
    const current = new WebSocket(`ws://${location.host}/ws/emulator?target=${encodeURIComponent(target.id)}`)
    socket = current
    current.binaryType = 'arraybuffer'
    current.onmessage = ({ data }) => {
      if (current !== socket || isEnded) return
      if (typeof data !== 'string') return draw(data)
      const message = JSON.parse(data)
      onJson[message.type]?.(message)
    }
    current.onclose = () => current === socket && end('Disconnected')
  }

  const place = ({ clientX, clientY }) => {
    const box = canvas.getBoundingClientRect()
    const unit = value => Math.max(0, Math.min(1, value))
    return { x: unit((clientX - box.left) / box.width), y: unit((clientY - box.top) / box.height) }
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return
    event.preventDefault()
    canvas.focus()
    canvas.setPointerCapture(event.pointerId)
    touch = { id: event.pointerId, from: place(event), at: Date.now() }
  })
  canvas.addEventListener('pointerup', event => {
    if (touch?.id !== event.pointerId) return
    const { from, at } = touch
    const to = place(event)
    touch = null
    flushText()
    if (Math.hypot(to.x - from.x, to.y - from.y) > DRAG) return send({ type: 'swipe', ...from, toX: to.x, toY: to.y })
    if (Date.now() - at > HOLD_MS) return send({ type: 'tap', ...from, how: 'hold' })
    if (lastTap) {
      clearTimeout(lastTap)
      lastTap = null
      return send({ type: 'tap', ...from, how: 'twice' })
    }
    if (kind === 'web') return send({ type: 'tap', ...from })
    lastTap = setTimeout(() => {
      lastTap = null
      send({ type: 'tap', ...from })
    }, TWICE_MS)
  })
  canvas.addEventListener('pointercancel', () => (touch = null))
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    wheel ??= { ...place(event), dx: 0, dy: 0, timer: setTimeout(() => {
      const { x, y, dx, dy } = wheel
      wheel = null
      const limit = value => Math.max(-0.4, Math.min(0.4, value))
      const unit = value => Math.max(0.05, Math.min(0.95, value))
      send({ type: 'wheel', x, y, dx, dy, toX: unit(x - limit(dx / canvas.clientWidth)), toY: unit(y - limit(dy / canvas.clientHeight)) })
    }, WHEEL_MS) }
    wheel.dx += event.deltaX
    wheel.dy += event.deltaY
  }, { passive: false })

  function flushText() {
    clearTimeout(typeTimer)
    if (typed) send({ type: 'text', text: typed })
    typed = ''
  }

  function type(text) {
    typed += text
    clearTimeout(typeTimer)
    typeTimer = setTimeout(flushText, TYPE_MS)
  }

  canvas.addEventListener('keyup', event => event.stopPropagation())
  canvas.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.metaKey || event.ctrlKey || event.isComposing) return
    if (event.key.length === 1) {
      event.preventDefault()
      return type(event.key)
    }
    if (!KEYS[event.key] || (kind === 'ios' && !PHONE_KEYS.has(event.key))) return
    event.preventDefault()
    flushText()
    send({ type: 'key', key: KEYS[event.key] })
  })
  const onPaste = event => {
    if (document.activeElement !== canvas) return
    event.preventDefault()
    event.stopPropagation()
    type(event.clipboardData.getData('text'))
  }
  document.addEventListener('paste', onPaste, true)

  const acts = {
    key: key => send({ type: 'key', key }),
    size: value => send({ type: 'mode', size: value || (size?.width > size?.height ? 'portrait' : 'landscape') }),
    theme: () => send({ type: 'mode', theme: (isDark = !isDark) ? 'dark' : 'light' })
  }
  root.addEventListener('click', event => {
    const found = event.target.closest('button[data-e]')
    if (!acts[found?.dataset.e]) return
    event.preventDefault()
    acts[found.dataset.e](found.dataset.value)
  })
  form?.addEventListener('submit', event => {
    event.preventDefault()
    isEditing = false
    send({ type: 'open', url: form.url.value.trim() })
    canvas.focus()
  })
  form?.addEventListener('input', () => (isEditing = true))

  function destroy() {
    if (isGone) return
    isGone = isEnded = true
    for (const timer of [typeTimer, lastTap, wheel?.timer]) clearTimeout(timer)
    observer.disconnect()
    document.removeEventListener('paste', onPaste, true)
    socket?.close()
  }

  const observer = new ResizeObserver(() => root.isConnected ? fit() : destroy())
  observer.observe(area)
  fitWindow()
  open()
  if (form) {
    form.url.value = localStorage.getItem(LAST_URL) || 'localhost:3000'
    form.url.select()
  } else canvas.focus({ preventScroll: true })
  return { destroy }
}
