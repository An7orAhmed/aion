import { nextId, normalizeItem } from './model.js'

const FOOT = { d: 10, depth: 1 }
const HEAD_ROOM = 5
const CAP = { d: 7, slack: 0.3, flange: 1.2, thick: 1, above: 1.2, rest: 0.2, travel: 0.6 }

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

export function buttonCap(doc, part, facts, frames) {
  const [x, y] = [0, 1].map(k => Math.round((part.min[k] + part.max[k]) * 50) / 100)
  const start = facts.boardZ + part.max[2] + CAP.rest
  if (facts.roofZ - start < CAP.thick + CAP.travel) throw new Error('No room over the button, raise Over parts')
  const opening = doc.items.find(item => item.ref === part.ref && !item.off)
  if (!opening) doc.items.push(normalizeItem({ id: nextId(doc.items, 'port'), type: 'cylinder', op: 'cut', ref: part.ref, on: 'top', d: CAP.d }))
  const across = opening ? Math.min(...(frames[opening.id]?.size || [CAP.d])) : CAP.d
  const stem = across / 2 - CAP.slack
  if (stem < 1) throw new Error('The opening is too small for a cap')
  const tall = facts.height - start + CAP.above
  const id = nextId(doc.parts, 'cap')
  doc.parts.push({ id, name: `${part.ref} cap`, at: [x, y, start] })
  doc.items.push(normalizeItem({
    id: nextId(doc.items, 'revolve'), type: 'revolve', op: 'add', part: id,
    points: [[0, 0], [stem + CAP.slack + CAP.flange, 0], [stem + CAP.slack + CAP.flange, CAP.thick], [stem, CAP.thick], [stem, tall - 0.5], [stem - 0.5, tall], [0, tall]].map(point => point.map(value => Math.round(value * 100) / 100))
  }, doc.parts))
  return id
}
