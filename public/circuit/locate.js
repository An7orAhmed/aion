import { pinsOf, segmentDistance } from './core.js'
import { partBox } from './edit.js'

const PIN_RING = { sch: 2, pcb: 1.4 }
const WORDS = /[A-Za-z0-9_+~-]+(?:\.[A-Za-z0-9_+~-]+)?/g
const PLACE = /(?:@|\bat) (-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/

const linesOf = design => [...(design.tracks || []), ...(design.wires || [])]
const middleOf = ([left, top, right, bottom]) => [(left + right) / 2, (top + bottom) / 2]

function closestSpot(one, other) {
  let best = null
  const probe = (points, line) => {
    for (let index = 1; index < points.length; index++) {
      const [a, b] = [points[index - 1], points[index]]
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2))
      for (let step = 0; step <= steps; step++) {
        const at = [a[0] + (b[0] - a[0]) * step / steps, a[1] + (b[1] - a[1]) * step / steps]
        for (let leg = 1; leg < line.length; leg++) {
          const away = segmentDistance(at, line[leg - 1], line[leg])
          if (!best || away < best.away) best = { away, at }
        }
      }
    }
  }
  if (one.length > 1 && other.length > 1) {
    probe(one, other)
    probe(other, one)
  } else if (one.length > 1) return closestSpot(other, one)
  else for (let leg = 1; leg < other.length; leg++) {
    const away = segmentDistance(one[0], other[leg - 1], other[leg])
    if (!best || away < best.away) best = { away, at: one[0] }
  }
  return best?.at || one[0]
}

function middleOfLine(points) {
  const lengths = points.slice(1).map((point, index) => Math.hypot(point[0] - points[index][0], point[1] - points[index][1]))
  let left = lengths.reduce((sum, length) => sum + length, 0) / 2
  for (let index = 0; index < lengths.length; index++) {
    if (left <= lengths[index]) {
      const ratio = lengths[index] ? left / lengths[index] : 0
      return points[index].map((value, axis) => value + (points[index + 1][axis] - value) * ratio)
    }
    left -= lengths[index]
  }
  return points[0]
}

export function locateIssue(design, { text, ids = [] }) {
  const { kind } = design
  const words = new Set(text.match(WORDS) || [])
  const refs = new Set([...words].map(word => word.split('.')[0]))
  const wanted = new Set(ids)
  const everything = [...design.parts, ...linesOf(design), ...(design.vias || []), ...(design.labels || []), ...(design.texts || []), ...(design.pours || []).filter(pour => pour.id)]
  let items = everything.filter(item => wanted.has(item.id) || item.ref && wanted.has(item.ref))
  const quoted = new Set([...text.matchAll(/"([^"]+)"/g)].map(match => match[1]))
  if (!items.length) items = everything.filter(item => words.has(item.id) || item.ref && (refs.has(item.ref) || quoted.has(item.value)) || quoted.has(item.text))
  if (!items.length) items = everything.filter(item => item.net && words.has(item.net) || item.name && words.has(item.name))
  if (!items.length) return null

  const parts = items.filter(item => design.parts.includes(item))
  const lines = items.filter(item => item.points)
  const points = items.filter(item => !item.points && !parts.includes(item))
  const pins = design.parts.filter(part => refs.has(part.ref)).flatMap(part => pinsOf(design, part)).filter(pin => words.has(pin.key))
  const place = text.match(PLACE)
  const ring = PIN_RING[kind]
  let spots
  if (place) spots = [[Number(place[1]), Number(place[2]), ring]]
  else if (pins.length && pins.length <= 6) spots = pins.map(pin => [pin.x, pin.y, Math.max(ring, Math.max(pin.w || 0, pin.h || 0) * 0.75)])
  else if (lines.length > 1) spots = [[...closestSpot(lines[0].points, lines[1].points), ring]]
  else if (lines.length && points.length) spots = [[...closestSpot([[points[0].x, points[0].y]], lines[0].points), ring]]
  else if (points.length) spots = points.slice(0, 6).map(item => [item.x, item.y, ring])
  else if (parts.length) spots = parts.slice(0, 6).map(part => {
    const box = partBox(design, part)
    return [...middleOf(box), Math.hypot(box[2] - box[0], box[3] - box[1]) / 2 + 0.6]
  })
  else spots = [[...middleOfLine(lines[0].points), ring]]
  const box = [Math.min(...spots.map(([x, , r]) => x - r)), Math.min(...spots.map(([, y, r]) => y - r)), Math.max(...spots.map(([x, , r]) => x + r)), Math.max(...spots.map(([, y, r]) => y + r))]
  const layers = [...new Set(lines.map(line => line.layer).filter(Boolean))]
  return { ids: items.map(item => item.id), other: lines.length === 2 && items.length === 2 ? lines[1].id : '', spots, box, layers }
}
