import { esc } from '../../shell/ui/core.js'
import { lcdSize } from '../shared/sim/displays.js'
import { controlOf, handleOf, placeFace, slideValue, strokesOf } from '../shared/sim/sheet.js'
import { tilesAcross } from '../shared/sim/models.js'
import { createScreens } from './screens.js'

const MIN_PRESS = 120
const FACE_WIDTH = { seven_segment: 11, led_matrix: 18, glcd: 40, hub75: 50 }
const TFT_LONG = 42
const DOTS_PER_MM = 4
const fixed = value => Number(value.toFixed(3))
const pathOf = lines => lines.map(points => `M${points.map(point => point.map(fixed).join(' ')).join('L')}`).join('')

export function createSheetControls(svg, { isFree, onLive }) {
  const group = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  group.setAttribute('class', 'cv-sim-parts')
  let controls = []
  let values = []
  const held = new Map()

  const paint = index => {
    const control = controls[index]
    const element = group.querySelector(`[data-live="${index}"]`)
    if (!element) return
    const value = values[index]
    const art = element.querySelector('g')
    element.classList.toggle('on', control.kind !== 'slider' && Boolean(value))
    element.dataset.value = String(value)
    if (control.shape === 'slide') {
      const [x, y] = handleOf(control.track, value).map(fixed)
      art.innerHTML = `<path d="${pathOf([control.track])}"/><circle cx="${x}" cy="${y}" r="0.8"/><text x="${x}" y="${fixed(y + 2.1)}" font-size="1.3" text-anchor="middle">${Math.round(value)}%</text>`
    } else if (control.shape === 'dot') art.innerHTML = `<circle cx="${fixed(control.spot[0])}" cy="${fixed(control.spot[1])}" r="1"/>`
    else art.innerHTML = `<path d="${pathOf(strokesOf(control, value))}"/>`
  }
  const mark = (index, isHeld) => group.querySelector(`[data-live="${index}"]`)?.classList.toggle('held', isHeld)
  const set = (index, value) => {
    if (values[index] === value) return
    values[index] = value
    paint(index)
    onLive(index, value)
  }
  const pointOf = event => {
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse())
    return [x, y]
  }
  const indexAt = event => event.target.closest?.('.cv-sim-part')?.dataset.live
  const letGo = ({ pointerId }) => {
    const press = held.get(pointerId)
    if (!press) return
    held.delete(pointerId)
    mark(press.index, false)
    if (press.kind !== 'momentary' || [...held.values()].some(({ index }) => index === press.index)) return
    const { owner, index } = press
    setTimeout(() => {
      if (owner === controls && ![...held.values()].some(other => other.index === index)) set(index, 0)
    }, Math.max(0, MIN_PRESS - (performance.now() - press.at)))
  }

  svg.addEventListener('pointerdown', event => {
    const found = indexAt(event)
    if (found === undefined || event.button || event.shiftKey || event.metaKey || event.ctrlKey || !isFree()) return
    event.stopImmediatePropagation()
    event.preventDefault()
    svg.focus()
    const index = Number(found)
    const { kind, track } = controls[index]
    mark(index, true)
    held.set(event.pointerId, { index, kind, at: performance.now(), owner: controls })
    svg.setPointerCapture(event.pointerId)
    if (kind === 'slider') set(index, slideValue(track, pointOf(event)))
    else set(index, kind === 'momentary' || !values[index] ? 1 : 0)
  }, true)
  svg.addEventListener('pointermove', event => {
    const press = held.get(event.pointerId)
    if (!press) return
    event.stopImmediatePropagation()
    if (press.kind === 'slider') set(press.index, slideValue(controls[press.index].track, pointOf(event)))
  }, true)
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) svg.addEventListener(type, letGo, true)
  svg.addEventListener('dblclick', event => {
    if (indexAt(event) !== undefined && isFree()) event.stopImmediatePropagation()
  }, true)

  return {
    setup(design, live, start) {
      held.clear()
      controls = live.map(item => controlOf(design, item, live.filter(({ id }) => id === item.id)))
      values = [...start]
      group.innerHTML = controls.map((control, index) => {
        if (!control) return ''
        const [x1, y1, x2, y2] = control.hit.map(fixed)
        return `<g class="cv-sim-part ${control.shape}" data-live="${index}" data-id="${esc(live[index].id)}" data-ref="${esc(control.ref)}" role="img" aria-label="${esc(`${control.ref} ${control.label}`)}"><rect x="${x1}" y="${y1}" width="${fixed(x2 - x1)}" height="${fixed(y2 - y1)}" rx="0.8"/><g></g></g>`
      }).join('')
      controls.forEach((control, index) => control && paint(index))
    },
    show(index, value) {
      if (index !== undefined) {
        if (values[index] === value) return
        values[index] = value
        return paint(index)
      }
      if (group.parentNode !== svg) svg.append(group)
    },
    hide() {
      held.clear()
      group.remove()
    }
  }
}

const widthOf = (device, [width, height]) => {
  if (device.model === 'lcd_char') return lcdSize(device)[1] * 2.4
  if (device.model === 'dot_matrix') return width / DOTS_PER_MM
  return FACE_WIDTH[device.model] || TFT_LONG * width / Math.max(width, height)
}

export function createSheetFaces(host, svg, getDesign) {
  const faces = createScreens(host)
  let shown = []
  let places = []
  const move = () => {
    if (host.hidden || !shown.length) return
    const matrix = svg.getScreenCTM()
    if (!matrix) return
    const frame = svg.getBoundingClientRect()
    const outer = host.parentElement.getBoundingClientRect()
    Object.assign(host.style, { left: `${frame.left - outer.left}px`, top: `${frame.top - outer.top}px`, width: `${frame.width}px`, height: `${frame.height}px` })
    places.forEach((place, index) => {
      if (!place) return
      const { x, y } = new DOMPoint(place.x, place.y).matrixTransform(matrix)
      host.children[index].style.transform = `translate(${x - frame.left}px, ${y - frame.top}px) scale(${place.scale * matrix.a})`
    })
  }
  const place = () => {
    const design = getDesign()
    const parts = new Map(design.parts.map(part => [part.id, part]))
    places = []
    for (const [id, group] of Map.groupBy(shown.keys(), index => shown[index].id)) {
      const part = parts.get(id)
      const cards = group.map(index => {
        const card = host.children[index]
        const size = [card.offsetWidth, card.offsetHeight]
        return { index, size, scale: size[0] ? widthOf(shown[index].device, size) / size[0] : 0 }
      })
      for (const { index } of cards) host.children[index].hidden = !part
      if (!part || cards.some(({ scale, size }) => !scale || !size[1])) continue
      const across = Math.min(cards.length, tilesAcross(part))
      const [width, height] = cards[0].size.map(side => side * cards[0].scale)
      const spot = placeFace(design, part, [width * across, height * Math.ceil(cards.length / across)])
      cards.forEach(({ index, size, scale }, at) => {
        places[index] = { x: spot.x + at % across * width * spot.scale, y: spot.y + Math.floor(at / across) * height * spot.scale, scale: spot.scale * scale, size: size.join() }
      })
    }
    move()
  }
  new MutationObserver(move).observe(svg, { attributes: true, attributeFilter: ['viewBox'] })
  new ResizeObserver(move).observe(svg)
  return {
    setup(devices, owners) {
      shown = devices.map(device => ({ device, id: owners[device.name] }))
      places = []
      faces.setup(devices)
    },
    update(...state) {
      if (!shown.length) return
      faces.update(...state)
      host.hidden = false
      if (shown.some((_, index) => places[index]?.size !== `${host.children[index].offsetWidth},${host.children[index].offsetHeight}`)) place()
    },
    hide() {
      host.hidden = true
    }
  }
}
