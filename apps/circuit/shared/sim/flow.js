import { pinsOf, segmentDistance } from '../core.js'

const TOUCH = 0.02
const LOGIC = { high: 0.6, low: 0.3 }
const LOW_RAIL = 1
const pointKey = ([x, y]) => `${Math.round(x * 50)},${Math.round(y * 50)}`

export const stateOf = (volts, rail) => {
  if (!Number.isFinite(volts)) return 'open'
  if (rail < LOW_RAIL) return 'mid'
  return volts >= rail * LOGIC.high ? 'high' : volts <= rail * LOGIC.low ? 'low' : 'mid'
}

export function createFlow(design, nets) {
  const netOf = new Map(Object.entries(nets).flatMap(([net, keys]) => keys.map(key => [key, net])))
  const pins = design.parts.flatMap(part => pinsOf(design, part)).filter(({ key }) => netOf.has(key))
  const stops = [...pins, ...design.labels].map(({ x, y }) => [x, y]).concat(design.wires.flatMap(({ points }) => points))
  const edges = []
  const touching = new Map()
  const link = (from, to, edge) => {
    for (const [node, other, sign] of [[from, to, 1], [to, from, -1]]) {
      if (!touching.has(node)) touching.set(node, [])
      touching.get(node).push({ to: other, edge, sign })
    }
  }
  const seen = new Set()
  for (const { points } of design.wires) for (let index = 1; index < points.length; index++) {
    const [from, to] = [points[index - 1], points[index]]
    const size = Math.hypot(to[0] - from[0], to[1] - from[1])
    if (size < TOUCH) continue
    const along = point => ((point[0] - from[0]) * (to[0] - from[0]) + (point[1] - from[1]) * (to[1] - from[1])) / size
    const line = [...new Map(stops.filter(point => segmentDistance(point, from, to) < TOUCH).map(point => [pointKey(point), point])).values()].sort((a, b) => along(a) - along(b))
    for (let at = 1; at < line.length; at++) {
      const ends = [line[at - 1], line[at]]
      const name = ends.map(pointKey).sort().join(' ')
      if (seen.has(name)) continue
      seen.add(name)
      edges.push({ from: ends[0], to: ends[1], net: '' })
      link(pointKey(ends[0]), pointKey(ends[1]), edges.length - 1)
    }
  }
  const roots = []
  const join = (name, point) => {
    if (!roots.includes(name)) roots.push(name)
    link(name, pointKey(point), -1)
  }
  for (const { name, x, y } of design.labels) join(`net ${name}`, [x, y])
  const loads = new Map()
  for (const { key, x, y } of pins) {
    const at = pointKey([x, y])
    loads.set(at, [...(loads.get(at) || []), key])
    if (!touching.has(at)) touching.set(at, [])
  }
  const names = new Map(pins.map(({ key, x, y }) => [pointKey([x, y]), netOf.get(key)]))
  const order = []
  const parents = new Map()
  const visited = new Set()
  for (const start of [...roots, ...touching.keys()]) {
    if (visited.has(start)) continue
    visited.add(start)
    const queue = [start]
    for (let head = 0; head < queue.length; head++) for (const { to, edge, sign } of touching.get(queue[head])) {
      if (visited.has(to)) continue
      visited.add(to)
      parents.set(to, { node: queue[head], edge, sign })
      queue.push(to)
    }
    const net = start.startsWith('net ') ? start.slice(4) : queue.map(node => names.get(node)).find(Boolean) || ''
    for (const node of queue) for (const { edge } of touching.get(node)) if (edge >= 0) edges[edge].net = net
    order.push(...queue)
  }
  return {
    edges,
    pins,
    netOf,
    currents(pinCurrents) {
      const found = new Float64Array(edges.length)
      const below = new Map()
      for (let index = order.length - 1; index >= 0; index--) {
        const node = order[index]
        const total = (below.get(node) || 0) + (loads.get(node) || []).reduce((sum, key) => sum + (pinCurrents.get(key) || 0), 0)
        const parent = parents.get(node)
        if (!parent) continue
        below.set(parent.node, (below.get(parent.node) || 0) + total)
        if (parent.edge >= 0) found[parent.edge] = total * parent.sign
      }
      return found
    }
  }
}
