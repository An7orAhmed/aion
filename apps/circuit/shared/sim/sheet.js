import { defOf, pinsOf, transform } from '../core.js'
import { partBox, shapeBounds } from '../edit.js'
import { pinLabels, showsPinNames } from '../labels.js'

const CONTACT = 0.4
const TRACK = 0.66
const TOUCH = 0.4
const GAP = 2.5
const LETTER = 0.62
const FIT = 0.4
const SWITCHES = { button: ['p', 'n'], switch_spst: ['p', 'n'], switch_spdt: ['c', 'a', 'b'] }
const LIFT = { push: 0.9, blade: 1.2 }
const REACH = { push: [3, 1.3], blade: [1.3, 1.2] }
const PRESSED = 0.35
const STEM = 0.5
const WIPERS = { potentiometer: ['a', 'b'], variable_resistor: ['p', 'n'] }

const between = ([ax, ay], [bx, by], ratio) => [ax + (bx - ax) * ratio, ay + (by - ay) * ratio]
const boundsOf = points => [Math.min(...points.map(([x]) => x)), Math.min(...points.map(([, y]) => y)), Math.max(...points.map(([x]) => x)), Math.max(...points.map(([, y]) => y))]
const grow = ([x1, y1, x2, y2], by) => [x1 - by, y1 - by, x2 + by, y2 + by]
const join = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]
const shift = ([x, y], [ux, uy], by) => [x + ux * by, y + uy * by]
const overlap = (a, b) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))

export function bodyBox(design, part) {
  const def = defOf(design, part)
  const isLead = ({ pts }) => pts?.some(([x, y]) => def.pins.some(pin => Math.hypot(pin.x - x, pin.y - y) < 0.05))
  const xs = []
  const ys = []
  shapeBounds(part, def?.draw.filter(shape => !isLead(shape)), xs, ys)
  return xs.length ? [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] : partBox(design, part)
}

function contactsOf(pins, ports) {
  const spots = ports.map(port => pins[port])
  if (spots.some(spot => !spot)) return null
  const [x1, y1, x2, y2] = boundsOf(spots)
  const isWide = x2 - x1 >= y2 - y1
  const [mx, my] = [(x1 + x2) / 2, (y1 + y2) / 2]
  return spots.map(([x, y]) => isWide ? [mx + (x - mx) * CONTACT, y] : [x, my + (y - my) * CONTACT])
}

function upOf(part, [[ax, ay], [bx, by]]) {
  const [x, y] = transform(part, 0, -1)
  const up = [x - part.x, y - part.y]
  const length = Math.hypot(bx - ax, by - ay) || 1
  const along = ((bx - ax) * up[0] + (by - ay) * up[1]) / length
  return Math.abs(along) < 0.5 ? up : [(by - ay) / length, (ax - bx) / length]
}

export function controlOf(design, item, siblings = []) {
  const part = design.parts.find(({ id }) => id === item.id)
  if (!part) return null
  const body = bodyBox(design, part)
  const middle = [(body[0] + body[2]) / 2, (body[1] + body[3]) / 2]
  const { ref, param, kind, model, label, pins } = item
  const base = { ref, param, kind, label, isBare: String(part.part).startsWith('kitsim:') }
  if (kind === 'slider') {
    const ends = WIPERS[model]?.map(port => pins[port])
    const reach = Math.min(4, Math.max(2, (body[2] - body[0]) * 0.35))
    const y = siblings.length > 1 ? body[3] - 1.1 : middle[1]
    const track = ends?.every(Boolean) ? [between(...ends, (1 - TRACK) / 2), between(...ends, (1 + TRACK) / 2)] : [[middle[0] - reach, y], [middle[0] + reach, y]]
    return { ...base, shape: 'slide', track, hit: grow(boundsOf(track), 0.9) }
  }
  const contacts = SWITCHES[model] && contactsOf(pins, SWITCHES[model])
  if (!contacts) return { ...base, shape: 'dot', spot: middle, hit: grow([...middle, ...middle], 1.8) }
  const shape = model === 'button' ? 'push' : 'blade'
  const up = upOf(part, contacts)
  const art = contacts.flatMap(point => [point, shift(point, up, REACH[shape][base.isBare ? 1 : 0])])
  return { ...base, shape, contacts, up, hit: grow(join(body, boundsOf(art)), TOUCH) }
}

export function strokesOf({ shape, contacts, up, isBare }, value) {
  const [from, ...ends] = contacts
  if (ends.length > 1) return [[from, ends[value ? 1 : 0]]]
  if (shape === 'blade') return value ? [[from, ends[0]]] : isBare ? [[from, shift(ends[0], up, LIFT.blade)]] : []
  if (!value && !isBare) return []
  const height = value ? PRESSED : LIFT.push
  const bar = [from, ends[0]].map(point => shift(point, up, height))
  const top = between(...bar, 0.5)
  return [bar, [top, shift(top, up, isBare ? STEM : STEM * 2)]]
}

export function slideValue([[ax, ay], [bx, by]], [x, y]) {
  const ratio = ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2)
  return Math.round(Math.min(1, Math.max(0, ratio)) * 200) / 2
}
export const handleOf = (track, value) => between(...track, value / 100)

function roomIn(part, pins, body) {
  const room = [...body]
  if (showsPinNames(pins)) for (const pin of pins) {
    const { side, name } = pinLabels(part, pins, pin)
    if (!name || ((side === 't' || side === 'b') && (name.x < body[0] || name.x > body[2]))) continue
    const length = String(pin.name).length * name.size * LETTER + 0.5
    if (side === 'l') room[0] = Math.max(room[0], name.x + length)
    else if (side === 'r') room[2] = Math.min(room[2], name.x - length)
    else if (name.y < (body[1] + body[3]) / 2) room[1] = Math.max(room[1], name.y + name.size)
    else room[3] = Math.min(room[3], name.y - name.size)
  }
  return grow(room, -0.6)
}

export function placeFace(design, part, [width, height]) {
  const body = bodyBox(design, part)
  const pins = pinsOf(design, part)
  const room = roomIn(part, pins, body)
  const fit = Math.min(1, (room[2] - room[0]) / width, (room[3] - room[1]) / height)
  if (fit >= FIT) return { x: (room[0] + room[2] - width * fit) / 2, y: (room[1] + room[3] - height * fit) / 2, scale: fit }
  const [x1, y1, x2, y2] = partBox(design, part)
  const [mx, my] = [(x1 + x2 - width) / 2, (y1 + y2 - height) / 2]
  const spots = [[x2 + GAP, my], [x1 - GAP - width, my], [mx, y1 - 2 * GAP - height], [mx, y2 + 2 * GAP]]
  const others = design.parts.filter(other => other !== part).map(other => partBox(design, other))
  const lines = design.wires.flatMap(({ points }) => points.slice(1).map((point, at) => grow(boundsOf([points[at], point]), 0.3)))
  const names = design.labels.map(({ x, y, name }) => [x - name.length * 0.6, y - 2.5, x + name.length * 0.6, y + 0.5])
  const cost = ([x, y]) => [...others, ...lines, ...names].reduce((sum, box) => sum + overlap([x, y, x + width, y + height], box), 0)
  const [x, y] = spots.reduce((best, spot) => cost(spot) < cost(best) - 0.01 ? spot : best)
  return { x, y, scale: 1 }
}
