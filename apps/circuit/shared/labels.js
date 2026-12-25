import { round, segmentDistance, pinsOf } from './core.js'
import { partBox } from './edit.js'

export const SILK_WIDTH = 0.15
export const LABEL_SIZE = 1.4
export const JUNCTION_RADIUS = 0.48
export const noteSize = (design, note) => note.size || (design.kind === 'sch' ? 1.8 : 1.2)

export const plainText = text => String(text ?? '').replace(/~\{([^}]*)\}/g, '$1')

export const fitFont = (text, maxW, maxH, minS = 0.08, maxS = 0.65) => {
  const len = Math.max(1, plainText(text).length)
  const byW = (maxW * 0.88) / (len * 0.62)
  const byH = maxH * 0.82
  return round(Math.max(minS, Math.min(maxS, byW, byH)))
}

export function junctionsOf(wires) {
  const counts = new Map()
  const key = ([x, y]) => `${round(x)},${round(y)}`
  const bump = pt => {
    const k = key(pt)
    const entry = counts.get(k) || { pt, n: 0 }
    entry.n++
    counts.set(k, entry)
  }
  const segs = wires.flatMap(w => w.points.slice(1).map((p, i) => [w.points[i], p]))
  for (const w of wires) {
    if (!w.points.length) continue
    bump(w.points[0])
    if (w.points.length > 1) bump(w.points.at(-1))
    for (let i = 1; i < w.points.length - 1; i++) {
      bump(w.points[i])
      bump(w.points[i])
    }
  }
  for (const { pt } of counts.values()) {
    for (const [a, b] of segs) {
      if ((Math.hypot(pt[0] - a[0], pt[1] - a[1]) < 0.02) || (Math.hypot(pt[0] - b[0], pt[1] - b[1]) < 0.02)) continue
      if (segmentDistance(pt, a, b) < 0.02) bump(pt), bump(pt)
    }
  }
  return [...counts.values()].filter(e => e.n >= 3).map(e => e.pt)
}

export const showsPinNames = pins => pins.length > 2 || pins.some(pin => pin.name && pin.name !== pin.num)

export function pinLabels(part, pins, pin) {
  const xs = pins.map(p => p.x), ys = pins.map(p => p.y)
  const halfW = Math.max(2, (Math.max(...xs) - Math.min(...xs)) / 2)
  const halfH = Math.max(2, (Math.max(...ys) - Math.min(...ys)) / 2)
  const dx = pin.x - part.x, dy = pin.y - part.y
  const side = Math.abs(dx) / halfW >= Math.abs(dy) / halfH ? (dx <= 0 ? 'l' : 'r') : (dy <= 0 ? 't' : 'b')
  const across = side === 'l' || side === 'r'
  const peers = pins.filter(p => p !== pin && (across ? Math.abs(p.x - pin.x) < 0.5 : Math.abs(p.y - pin.y) < 0.5))
  const minPitch = peers.reduce((m, p) => Math.min(m, across ? Math.abs(p.y - pin.y) : Math.abs(p.x - pin.x)), 5.08)
  const inset = Math.min(2.9, Math.max(1.1, (across ? halfW : halfH) * 0.28))
  const labels = { side, inset }
  if (pin.name) labels.name = across
    ? { x: pin.x + (side === 'l' ? inset : -inset), y: pin.y, size: fitFont(pin.name, Math.max(2.2, halfW * 0.78), Math.max(1.1, minPitch * 0.78), 0.55, 1.05) }
    : { x: pin.x, y: pin.y + (side === 't' ? inset : -inset), size: fitFont(pin.name, Math.max(1.8, minPitch * 0.9), 1.4, 0.5, 1.0) }
  if (pins.length > 2 && pin.num) labels.num = {
    x: side === 'l' ? pin.x + 1.15 : side === 'r' ? pin.x - 1.15 : pin.x + 0.6,
    y: across ? pin.y + Math.min(0.75, minPitch * 0.28) : pin.y + (side === 't' ? 1.1 : -1.1),
    size: round(Math.max(0.5, Math.min(0.75, minPitch * 0.28)))
  }
  return labels
}

export function partLabels(design, part, box = partBox(design, part, pinsOf(design, part))) {
  const [minX, minY, maxX, maxY] = box
  const span = Math.max(maxX - minX, maxY - minY)
  const isSheet = design.kind === 'sch'
  const size = round(isSheet ? Math.max(1.2, Math.min(1.75, span * 0.12)) : Math.max(0.55, Math.min(1.1, span * 0.22)))
  return {
    size,
    ref: part.refPos || [0, round(minY - part.y - size * 0.65)],
    value: part.valPos || [0, round(maxY - part.y + size * 1.45)]
  }
}
