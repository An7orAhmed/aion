import { icon } from '../../shell/ui/icons.js'
import { $, drawer, esc, run, saveUrlAs, toast } from '../../shell/ui/core.js'
import { focusWindowByKey, resizeWindow, updateWindowMeta, workArea } from '../../shell/ui/dockwin.js'

const FRAME = { delta: 0, key: 1, png: 2 }
const QUALITY_KEY = 'hub.mirror.quality'
const QUALITIES = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']]
const NAV = [['BACK', 'left', 'Back'], ['HOME', 'circle', 'Home'], ['APP_SWITCH', 'square', 'Recent apps']]
const VOLUME = [['VOLUME_DOWN', 'volumeDown', 'Volume down'], ['VOLUME_UP', 'volume', 'Volume up']]
const POWER = ['POWER', 'power', 'Power']
const KEYS = { Enter: 'ENTER', Backspace: 'DEL', Delete: 'FORWARD_DEL', Tab: 'TAB', Escape: 'BACK', ArrowUp: 'DPAD_UP', ArrowDown: 'DPAD_DOWN', ArrowLeft: 'DPAD_LEFT', ArrowRight: 'DPAD_RIGHT', Home: 'MOVE_HOME', End: 'MOVE_END' }
const TYPE_DELAY = 60
const WHEEL_DELAY = 70
const MAX_PENDING = 48
const PHONE = { width: 9, height: 19.5 }

export const BOOTING = '<div class="col mirror-end"><div class="spin"></div><b data-booting>Starting</b></div>'

const hex = byte => byte.toString(16).padStart(2, '0')

function codecOf(data) {
  for (let i = 0; i + 7 < data.length; i++) {
    if (data[i] === 0 && data[i + 1] === 0 && data[i + 2] === 1 && (data[i + 3] & 0x1f) === 7) return `avc1.${hex(data[i + 4])}${hex(data[i + 5])}${hex(data[i + 6])}`
  }
  return null
}

const button = ([key, ic, label]) => `<button class="btn icon" data-key="${key}" title="${label}" aria-label="${label}">${icon(ic)}</button>`

const savedQuality = () => localStorage.getItem(QUALITY_KEY) || 'medium'

const headHtml = actions => `${actions}<span class="chip" data-m="state"></span>
  <select class="input mirror-quality" data-m="quality" title="Quality" aria-label="Quality">${QUALITIES.map(([id, label]) => `<option value="${id}" ${id === savedQuality() ? 'selected' : ''}>${label}</option>`).join('')}</select>`

const bodyHtml = (serial, name) => `<div class="mirror-stage" data-m="stage"><canvas data-m="canvas" tabindex="0" aria-label="${esc(name)} screen"></canvas><div class="mirror-cover" data-m="cover"></div></div>
  <div class="mirror-bar">${VOLUME.map(button).join('')}<span style="flex:1"></span>${NAV.map(button).join('')}<span style="flex:1"></span>
    <button class="btn icon" data-m="photo" title="Screenshot" aria-label="Screenshot">${icon('camera')}</button>${button(POWER)}</div>`

export function openMirror(serial, name, { key = '', actions = '', connect } = {}) {
  if (focusWindowByKey(key || `mirror:${serial}`)) return
  let mirror = null
  const box = drawer(name, bodyHtml(serial, name), { actions: headHtml(actions), docked: true, newWindow: true, cls: 'mirror-drawer', onClose: () => mirror?.destroy() })
  Object.assign(box.dataset, { serial, winKey: key })
  $('[data-act="dockWinMenu"]', box).dataset.popout = '0'
  updateWindowMeta(box)
  mirror = mountMirror(box, serial, name, connect)
}

function mountMirror(root, serial, name, connect) {
  let quality = savedQuality()
  let socket = null
  let decoder = null
  let codec = ''
  let clock = 0
  let live = false
  let screenSize = null
  let touch = null
  let typed = ''
  let typeTimer = null
  let wheel = null
  let ended = false
  let destroyed = false
  let landscape = null

  const part = name => $(`[data-m="${name}"]`, root)
  const canvas = part('canvas')
  const stage = part('stage')
  const cover = part('cover')
  const context = canvas.getContext('2d', { alpha: false })

  const savePhoto = () => run(saveUrlAs(`/api/adb/screenshot?serial=${encodeURIComponent(serial)}`, `${name.replace(/\W+/g, '-')}.png`)).catch(() => {})

  const send = message => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }

  function setState(kind, ic, label) {
    const chip = part('state')
    chip.className = `chip ${kind}`
    chip.innerHTML = `${icon(ic)}${esc(label)}`
  }

  function fit() {
    if (!canvas.width || !stage.clientWidth) return
    const { width, height } = screenSize || canvas
    const scale = Math.min(stage.clientWidth / width, stage.clientHeight / height)
    canvas.style.width = `${Math.floor(width * scale)}px`
    canvas.style.height = `${Math.floor(height * scale)}px`
  }

  function fitWindow() {
    const { width, height: tall } = screenSize || PHONE
    const ratio = width / tall
    const area = workArea()
    const frame = root.getBoundingClientRect()
    const chromeX = frame.width - stage.clientWidth
    const chromeY = frame.height - stage.clientHeight
    const height = Math.min(area.h - chromeY, (area.w * 0.8 - chromeX) / ratio, ratio > 1 ? 560 : 820)
    resizeWindow(root, Math.round(height * ratio + chromeX), Math.round(height + chromeY))
  }

  function draw(image, width, height) {
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
      fit()
    }
    context.drawImage(image, 0, 0, width, height)
    image.close()
    if (!cover.hidden) {
      cover.hidden = true
      setState('ok', 'live', 'Live')
    }
  }

  function dropDecoder() {
    if (decoder && decoder.state !== 'closed') decoder.close()
    decoder = null
    codec = ''
  }

  function configure(next) {
    dropDecoder()
    codec = next
    const current = new VideoDecoder({
      output: frame => current === decoder ? draw(frame, frame.displayWidth, frame.displayHeight) : frame.close(),
      error: () => {
        if (current !== decoder) return
        dropDecoder()
        send({ type: 'quality', quality })
      }
    })
    decoder = current
    decoder.configure({ codec, optimizeForLatency: true, hardwareAcceleration: 'prefer-software' })
  }

  function onVideo(kind, data) {
    const isKey = kind === FRAME.key
    if (isKey) {
      const next = codecOf(data)
      if (next && (next !== codec || decoder?.state !== 'configured')) configure(next)
    }
    if (decoder?.state !== 'configured') return
    if (decoder.decodeQueueSize > MAX_PENDING) return send({ type: 'quality', quality })
    decoder.decode(new EncodedVideoChunk({ type: isKey ? 'key' : 'delta', timestamp: clock += 16667, data }))
  }

  function end(label) {
    if (ended) return
    ended = true
    dropDecoder()
    setState('bad', 'alert', 'Offline')
    cover.hidden = false
    cover.innerHTML = `<div class="col mirror-end">${icon('phone')}<b>${esc(label)}</b><button class="btn primary" data-m="retry">${icon('refresh')}Reconnect</button></div>`
    part('retry').onclick = open
  }

  const onJson = {
    device: message => setState('on', message.link === 'usb' ? 'usb' : 'wifi', 'Connecting'),
    size: message => {
      const turned = landscape !== message.width > message.height
      landscape = message.width > message.height
      screenSize = { width: message.width, height: message.height }
      live = message.live
      fit()
      if (turned) fitWindow()
    },
    fallback: () => toast('Video not supported, using pictures'),
    error: message => end(message.error)
  }

  async function open() {
    ended = false
    screenSize = null
    cover.hidden = false
    cover.innerHTML = '<div class="spin"></div>'
    setState('on', 'refresh', 'Connecting')
    if (!('VideoDecoder' in window)) return end('Browser has no video decoder')
    if (connect) {
      cover.innerHTML = BOOTING
      const target = await connect().catch(({ message }) => void end(message))
      if (!target || destroyed) return
      serial = root.dataset.serial = target.id
      $('a[download]', root).href = `/api/adb/screenshot?serial=${encodeURIComponent(serial)}`
    }
    const current = new WebSocket(`ws://${location.host}/ws/mirror?serial=${encodeURIComponent(serial)}&quality=${quality}`)
    socket = current
    current.binaryType = 'arraybuffer'
    current.onmessage = async event => {
      if (current !== socket || ended) return
      if (typeof event.data === 'string') {
        const message = JSON.parse(event.data)
        return onJson[message.type]?.(message)
      }
      const bytes = new Uint8Array(event.data)
      if (bytes[0] !== FRAME.png) return onVideo(bytes[0], bytes.subarray(1))
      const image = await createImageBitmap(new Blob([bytes.subarray(1)], { type: 'image/png' })).catch(() => null)
      if (image && !destroyed) draw(image, image.width, image.height)
    }
    current.onclose = () => current === socket && end('Disconnected')
  }

  const place = event => {
    const box = canvas.getBoundingClientRect()
    const unit = value => Math.max(0, Math.min(1, value))
    return { x: unit((event.clientX - box.left) / box.width), y: unit((event.clientY - box.top) / box.height) }
  }

  canvas.addEventListener('pointerdown', event => {
    if (event.button === 2) return send({ type: 'key', key: 'BACK' })
    if (event.button !== 0) return
    event.preventDefault()
    canvas.focus()
    canvas.setPointerCapture(event.pointerId)
    touch = { id: event.pointerId, start: place(event), at: Date.now() }
    if (live) send({ type: 'touch', action: 'DOWN', ...touch.start })
  })
  canvas.addEventListener('pointermove', event => {
    if (live && touch?.id === event.pointerId) send({ type: 'touch', action: 'MOVE', ...place(event) })
  })
  const release = event => {
    if (touch?.id !== event.pointerId) return
    const to = place(event)
    if (live) send({ type: 'touch', action: 'UP', ...to })
    else send({ type: 'swipe', ...touch.start, toX: to.x, toY: to.y, duration: Date.now() - touch.at })
    touch = null
  }
  canvas.addEventListener('pointerup', release)
  canvas.addEventListener('pointercancel', release)
  canvas.addEventListener('contextmenu', event => event.preventDefault())
  canvas.addEventListener('wheel', event => {
    event.preventDefault()
    wheel ??= { ...place(event), dx: 0, dy: 0, timer: setTimeout(() => {
      const { x, y, dx, dy } = wheel
      wheel = null
      const limit = value => Math.max(-0.4, Math.min(0.4, value))
      send({ type: 'swipe', x, y, toX: Math.max(0, Math.min(1, x - limit(dx))), toY: Math.max(0, Math.min(1, y - limit(dy))), duration: 120 })
    }, WHEEL_DELAY) }
    wheel.dx += event.deltaX / canvas.clientWidth
    wheel.dy += event.deltaY / canvas.clientHeight
  }, { passive: false })

  function flushText() {
    clearTimeout(typeTimer)
    if (typed) send({ type: 'text', text: typed })
    typed = ''
  }

  function type(text) {
    const plain = text.replace(/[^\x20-\x7e]/g, '')
    if (plain !== text) toast('English letters only', 'bad')
    typed += plain
    clearTimeout(typeTimer)
    typeTimer = setTimeout(flushText, TYPE_DELAY)
  }

  function press(key) {
    flushText()
    send({ type: 'key', key })
  }

  canvas.addEventListener('keyup', event => event.stopPropagation())
  canvas.addEventListener('keydown', event => {
    event.stopPropagation()
    if (event.metaKey || event.ctrlKey || event.isComposing) return
    const key = KEYS[event.key]
    if (!key && event.key.length !== 1) return
    event.preventDefault()
    if (key) press(key)
    else type(event.key)
  })
  const onPaste = event => {
    if (document.activeElement !== canvas) return
    event.preventDefault()
    event.stopPropagation()
    event.clipboardData.getData('text').split(/\r?\n/).forEach((line, i) => {
      if (i) press('ENTER')
      if (line) type(line)
    })
  }
  document.addEventListener('paste', onPaste, true)
  root.addEventListener('click', event => {
    if (event.target.closest('[data-m="photo"]')) return savePhoto()
    const key = event.target.closest('[data-key]')?.dataset.key
    if (!key) return
    press(key)
    canvas.focus()
  })
  part('quality').addEventListener('change', event => {
    quality = event.target.value
    localStorage.setItem(QUALITY_KEY, quality)
    send({ type: 'quality', quality })
    canvas.focus()
  })
  function destroy() {
    if (destroyed) return
    destroyed = ended = true
    clearTimeout(typeTimer)
    clearTimeout(wheel?.timer)
    observer.disconnect()
    document.removeEventListener('paste', onPaste, true)
    dropDecoder()
    socket?.close()
  }

  const observer = new ResizeObserver(() => root.isConnected ? fit() : destroy())
  observer.observe(stage)
  if (connect) fitWindow()
  open()
  canvas.focus({ preventScroll: true })
  return { destroy }
}
