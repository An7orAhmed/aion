import { nextId, normalizeItem } from './model.js'

const FOOT = { d: 10, depth: 1 }
const HEAD_ROOM = 5
export const FITS = { button: 'button', knob: 'knob', display: 'display', light: 'led' }

export function feetFor({ bounds: [x0, y0, x1, y1], edge, screwSpots }) {
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2]
  const inset = edge + FOOT.d / 2 + 3
  const y = Math.max(0, (y1 - y0) / 2 - inset)
  const isFree = x => [-1, 1].every(sx => [-1, 1].every(sy => screwSpots.every(([px, py]) => Math.hypot(cx + sx * x - px, cy + sy * y - py) > FOOT.d / 2 + HEAD_ROOM)))
  const widest = Math.max(0, (x1 - x0) / 2 - inset)
  let x = widest
  while (x > FOOT.d && !isFree(x)) x -= 1
  if (!isFree(x)) x = widest
  return { type: 'cylinder', op: 'cut', on: 'bottom', name: 'Feet', at: [cx + x, cy + y], ...FOOT, mirror: 'xy' }
}

export function fitControl(doc, part) {
  const type = FITS[part.kind]
  const [w, h] = [0, 1].map(k => Math.round((part.max[k] - part.min[k]) * 10) / 10)
  const sizes = { display: { size: [w, h], post: 0 }, led: { d: Math.max(3, Math.max(w, h) + 0.4) } }[type]
  const on = part.side === 'B' ? 'bottom' : 'top'
  doc.items = doc.items.filter(item => item.ref !== part.ref || item.op !== 'cut' || (item.on && item.on !== on))
  const item = normalizeItem({ id: nextId(doc.items, type), type, ref: part.ref, on, ...sizes }, doc.parts)
  doc.items.push(item)
  return item.id
}
