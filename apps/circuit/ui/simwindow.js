import { icon } from '../../shell/ui/icons.js'
import { $, esc } from '../../shell/ui/core.js'

const EDGE = 8

export function createWindows(layer, sheet, specs, onChange) {
  const placed = new Set()
  let top = 0
  layer.innerHTML = Object.entries(specs).map(([name, { glyph, title, body, tools = '' }]) => `<section class="cv-win" data-win="${name}" role="dialog" aria-label="${esc(title)}" tabindex="-1" hidden>
      <header class="cv-win-head">${icon(glyph)}<b>${esc(title)}</b><span class="cv-grow"></span>${tools}<button type="button" class="btn sm icon" data-winclose title="Close" aria-label="Close ${esc(title)}">${icon('x')}</button></header>
      <div class="cv-win-body">${body}</div></section>`).join('')
  const windows = Object.fromEntries([...layer.children].map(element => [element.dataset.win, element]))

  const moveTo = (element, left, above) => {
    const limit = (value, room) => Math.max(EDGE, Math.min(value, room - EDGE))
    element.style.left = `${limit(left, layer.clientWidth - element.offsetWidth)}px`
    element.style.top = `${limit(above, layer.clientHeight - element.offsetHeight)}px`
  }
  const raise = element => {
    element.style.zIndex = String(++top)
  }
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
  const boxOf = element => ({ x: element.offsetLeft, y: element.offsetTop, w: element.offsetWidth, h: element.offsetHeight })
  const place = name => {
    const element = windows[name]
    const others = [...placed].filter(other => !windows[other].hidden).map(other => boxOf(windows[other]))
    placed.add(name)
    const outer = layer.getBoundingClientRect()
    const inner = sheet.getBoundingClientRect()
    const [left, right] = [inner.left - outer.left + EDGE, inner.right - outer.left - EDGE]
    const w = Math.min(specs[name].size[0], right - left)
    const h = Math.min(specs[name].size[1], layer.clientHeight - 2 * EDGE)
    const spots = [layer.clientHeight - h - EDGE, EDGE].flatMap(y => [left, right - w].map(x => ({ x, y, w, h })))
    const covered = spot => others.reduce((sum, other) => sum + overlap(spot, other), 0)
    const spot = spots.reduce((best, next) => covered(next) < covered(best) ? next : best)
    element.style.width = `${w}px`
    element.style.height = `${h}px`
    moveTo(element, spot.x, spot.y)
  }
  const isOpen = name => !windows[name].hidden
  const setOpen = (name, isWanted) => {
    const element = windows[name]
    if (isOpen(name) === isWanted) return
    element.hidden = !isWanted
    if (isWanted) {
      if (!placed.has(name) && layer.clientWidth) place(name)
      raise(element)
    }
    onChange(name)
  }
  const fitAll = () => {
    if (!layer.clientWidth) return
    for (const [name, element] of Object.entries(windows)) {
      if (element.hidden) continue
      if (placed.has(name)) moveTo(element, element.offsetLeft, element.offsetTop)
      else place(name)
    }
  }
  new ResizeObserver(fitAll).observe(layer)

  let drag = null
  layer.addEventListener('pointerdown', event => {
    const element = event.target.closest('.cv-win')
    if (!element) return
    raise(element)
    const head = event.target.closest('.cv-win-head')
    if (!head || event.button || event.target.closest('button')) return
    drag = { element, x: event.clientX - element.offsetLeft, y: event.clientY - element.offsetTop }
    head.setPointerCapture(event.pointerId)
  })
  layer.addEventListener('pointermove', event => drag && moveTo(drag.element, event.clientX - drag.x, event.clientY - drag.y))
  for (const type of ['pointerup', 'pointercancel']) layer.addEventListener(type, () => { drag = null })
  layer.addEventListener('click', event => {
    const name = event.target.closest('[data-winclose]')?.closest('.cv-win').dataset.win
    if (name) setOpen(name, false)
  })
  layer.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    setOpen(event.target.closest('.cv-win').dataset.win, false)
  })

  return {
    isOpen,
    open: name => setOpen(name, true),
    close: name => setOpen(name, false),
    toggle: name => setOpen(name, !isOpen(name)),
    body: name => $('.cv-win-body', windows[name])
  }
}
