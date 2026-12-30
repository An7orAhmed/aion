import { $ } from '../../shell/ui/core.js'

const KEY = 'aion.head'
const SIZE = 56
const EDGE = 8
const GAP = 10
const MOVE_PX = 6
const HOLD_MS = 320
const TWICE_MS = 260
const AWAY_PX = 90
const HOME_PX = 70
const THROW_MS = 110
const FOLLOW = 0.34
const TILT = 0.9
const MAX_TILT = 22
const PANEL_WIDTH = 390
const clamp = (value, low, high) => Math.max(low, Math.min(high, value))
const isStill = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const room = () => ({ x: innerWidth - SIZE - EDGE * 2, y: innerHeight - SIZE - EDGE * 2 })
const inside = ({ x, y }) => ({ x: clamp(x, EDGE, EDGE + Math.max(0, room().x)), y: clamp(y, EDGE, EDGE + Math.max(0, room().y)) })

function readSpot() {
  try {
    const { x, y } = JSON.parse(localStorage.getItem(KEY))
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null
  } catch {
    return null
  }
}

function keepSpot(spot) {
  try {
    if (spot) localStorage.setItem(KEY, JSON.stringify(spot))
    else localStorage.removeItem(KEY)
  } catch {}
}

export function bindHead(root, { canTalk, onTap, onTwice, onHold, onAway, onRelease, onDrag }) {
  const fab = $('.ch-fab', root)
  let press = null
  let at = null
  let target = null
  let frame = 0
  let tapTimer = 0
  let lastTap = -Infinity
  let isBlocked = false

  const cornerOf = () => {
    const { left, top } = fab.getBoundingClientRect()
    return { x: left, y: top }
  }

  function homeSpot() {
    const wasMoved = root.classList.contains('moved')
    root.classList.add('measuring')
    root.classList.remove('moved')
    const box = root.getBoundingClientRect()
    if (wasMoved) root.classList.add('moved')
    root.classList.remove('measuring')
    return { x: box.right - SIZE, y: box.bottom - SIZE }
  }

  function fitSides({ x, y }) {
    const isLeft = x + SIZE / 2 < innerWidth / 2
    const isTop = y + SIZE / 2 < innerHeight / 2
    const width = Math.min(PANEL_WIDTH, innerWidth - GAP * 2)
    const beside = isLeft ? innerWidth - x - GAP : x + SIZE - GAP
    const shift = Math.max(0, width - beside)
    root.classList.toggle('at-left', isLeft)
    root.classList.toggle('at-top', isTop)
    root.style.setProperty('--shift', `${isLeft ? -shift : shift}px`)
    root.style.setProperty('--room', `${Math.round((isTop ? innerHeight - y - SIZE : y) - GAP * 2)}px`)
    root.style.setProperty('--beside', `${Math.round(beside)}px`)
  }

  function put(spot) {
    at = spot
    root.classList.add('moved')
    root.style.setProperty('--x', `${spot.x.toFixed(1)}px`)
    root.style.setProperty('--y', `${spot.y.toFixed(1)}px`)
    fitSides(spot)
  }

  function rest() {
    const home = homeSpot()
    root.classList.remove('dragging')
    root.style.removeProperty('--tilt')
    if (Math.hypot(at.x - home.x, at.y - home.y) < 1) {
      root.classList.remove('moved', 'at-left', 'at-top')
      at = null
      return keepSpot(null)
    }
    const { x, y } = room()
    keepSpot({ x: clamp((at.x - EDGE) / Math.max(1, x), 0, 1), y: clamp((at.y - EDGE) / Math.max(1, y), 0, 1) })
  }

  function glide() {
    frame = 0
    const step = { x: (target.x - at.x) * FOLLOW, y: (target.y - at.y) * FOLLOW }
    const isThere = Math.hypot(target.x - at.x, target.y - at.y) < 0.5
    put(isThere || isStill() ? target : { x: at.x + step.x, y: at.y + step.y })
    root.style.setProperty('--tilt', `${clamp(step.x * TILT, -MAX_TILT, MAX_TILT).toFixed(1)}deg`)
    if (!isThere || press?.isDrag) frame = requestAnimationFrame(glide)
    else rest()
  }

  function startDrag() {
    clearTimeout(press.timer)
    press.isDrag = true
    root.classList.remove('pressing')
    root.classList.add('dragging')
    put(at || cornerOf())
    onDrag()
  }

  function drag({ clientX, clientY, timeStamp }) {
    const past = press.past.filter(point => timeStamp - point.t < THROW_MS)
    press.past = [...past, { x: clientX, y: clientY, t: timeStamp }]
    target = inside({ x: clientX - press.grip.x, y: clientY - press.grip.y })
    frame ||= requestAnimationFrame(glide)
  }

  function drop(timeStamp) {
    const [first] = press.past.filter(point => timeStamp - point.t < THROW_MS)
    const last = press.past.at(-1)
    const thrown = first && !isStill() ? { x: target.x + last.x - first.x, y: target.y + last.y - first.y } : target
    const home = homeSpot()
    target = Math.hypot(target.x - home.x, target.y - home.y) < HOME_PX ? home : inside(thrown)
    frame ||= requestAnimationFrame(glide)
  }

  function hold() {
    press.isHold = true
    root.classList.remove('pressing')
    onHold()
  }

  fab.addEventListener('pointerdown', event => {
    if (event.button || press) return
    fab.setPointerCapture?.(event.pointerId)
    const corner = cornerOf()
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, grip: { x: event.clientX - corner.x, y: event.clientY - corner.y }, past: [] }
    isBlocked = false
    if (!canTalk()) return
    root.classList.add('pressing')
    press.timer = setTimeout(hold, HOLD_MS)
  })
  fab.addEventListener('pointermove', event => {
    if (event.pointerId !== press?.id) return
    const far = Math.hypot(event.clientX - press.x, event.clientY - press.y)
    if (press.isHold) {
      const isAway = far > AWAY_PX
      if (isAway !== Boolean(press.isAway)) onAway(press.isAway = isAway)
      return
    }
    if (!press.isDrag && far > MOVE_PX) startDrag()
    if (press.isDrag) drag(event)
  })
  const release = (event, isLost) => {
    if (event.pointerId !== press?.id) return
    const { timer, isDrag, isHold, isAway } = press
    clearTimeout(timer)
    root.classList.remove('pressing')
    isBlocked = Boolean(isDrag || isHold)
    if (isDrag) drop(event.timeStamp)
    press = null
    if (isHold) onRelease(isLost || isAway)
  }
  fab.addEventListener('pointerup', event => release(event, false))
  fab.addEventListener('pointercancel', event => release(event, true))
  fab.addEventListener('contextmenu', event => press && event.preventDefault())

  fab.addEventListener('click', event => {
    if (isBlocked && event.detail) return (isBlocked = false)
    clearTimeout(tapTimer)
    if (!event.detail || !canTalk()) return onTap()
    if (event.timeStamp - lastTap < TWICE_MS + 60) {
      lastTap = -Infinity
      return onTwice()
    }
    lastTap = event.timeStamp
    if (root.classList.contains('open') || root.classList.contains('talking')) return onTap()
    tapTimer = setTimeout(onTap, TWICE_MS)
  })

  function restore() {
    const spot = readSpot()
    if (!spot || press) return
    const { x, y } = room()
    put(inside({ x: EDGE + spot.x * x, y: EDGE + spot.y * y }))
  }
  window.addEventListener('resize', restore)
  restore()
}
