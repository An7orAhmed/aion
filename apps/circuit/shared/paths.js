import { pointToPadDistance, segmentDistance, segmentToPadDistance } from './core.js'
import { tessellateTrack, trackCornerRadius } from './geometry.js'

const TOUCH = 0.02
const same = ([ax, ay], [bx, by]) => Math.hypot(ax - bx, ay - by) < 1e-4

export function netSegments(pcb, net) {
  return (pcb.tracks || []).filter(track => track.net === net && track.points?.length > 1).flatMap(track => {
    const points = tessellateTrack(track.points, trackCornerRadius(track))
    return points.slice(1).map((to, index) => ({ id: track.id, net, layer: track.layer, width: track.width, from: points[index], to })).filter(({ from, to }) => !same(from, to))
  })
}

function ratioOn([px, py], { from: [ax, ay], to: [bx, by] }) {
  const length = (bx - ax) ** 2 + (by - ay) ** 2
  return Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length))
}

export function netGraph(pcb, net, pads, layers, { isPhysical = false } = {}) {
  const segments = netSegments(pcb, net)
  const vias = (pcb.vias || []).filter(via => via.net === net)
  const own = pads.filter(pad => pad.net === net)
  const nodes = []
  const nodeAt = (layer, point) => {
    const found = nodes.findIndex(node => node.layer === layer && same(node.at, point))
    return found >= 0 ? found : nodes.push({ layer, at: point, links: [] }) - 1
  }
  const link = (one, other, piece) => {
    if (one === other) return
    nodes[one].links.push({ to: other, piece })
    nodes[other].links.push({ to: one, piece })
  }
  const cuts = segments.map(() => new Set([0, 1]))
  const joins = []
  const attach = (point, layer, reach, skip = -1) => segments.forEach((segment, index) => {
    if (index === skip || segment.layer !== layer || segmentDistance(point, segment.from, segment.to) > reach + segment.width / 2) return
    const ratio = ratioOn(point, segment)
    cuts[index].add(ratio)
    joins.push([layer, point, index, ratio])
  })
  segments.forEach((segment, index) => [segment.from, segment.to].forEach(point => attach(point, segment.layer, TOUCH, index)))
  for (const via of vias) for (const layer of layers) attach([via.x, via.y], layer, via.size / 2)
  for (const pad of own) for (const layer of pad.layers) segments.forEach((segment, index) => {
    for (const [ratio, point] of [[0, segment.from], [1, segment.to]]) {
      if (segment.layer !== layer || Math.abs(point[0] - pad.x) > pad.rw / 2 + TOUCH || Math.abs(point[1] - pad.y) > pad.rh / 2 + TOUCH) continue
      joins.push([layer, [pad.x, pad.y], index, ratio])
    }
  })
  const isIn = (point, pad) => pointToPadDistance(point, pad) < TOUCH
  if (isPhysical) for (const pad of own) for (const layer of pad.layers) segments.forEach((segment, index) => {
    if (segment.layer !== layer || [segment.from, segment.to].some(point => isIn(point, pad)) || segmentToPadDistance(segment.from, segment.to, pad) > segment.width / 2 + TOUCH) return
    const ratio = ratioOn([pad.x, pad.y], segment)
    cuts[index].add(ratio)
    joins.push([layer, [pad.x, pad.y], index, ratio])
  })
  const pointOn = ({ from, to }, ratio) => ratio === 0 ? from : ratio === 1 ? to : [from[0] + (to[0] - from[0]) * ratio, from[1] + (to[1] - from[1]) * ratio]
  segments.forEach((segment, index) => {
    const stops = [...cuts[index]].sort((a, b) => a - b).map(ratio => pointOn(segment, ratio))
    for (let at = 1; at < stops.length; at++) if (!same(stops[at - 1], stops[at])) link(nodeAt(segment.layer, stops[at - 1]), nodeAt(segment.layer, stops[at]), { ...segment, from: stops[at - 1], to: stops[at] })
  })
  for (const [layer, point, index, ratio] of joins) link(nodeAt(layer, point), nodeAt(layer, pointOn(segments[index], ratio)), null)
  for (const { x, y, drill } of vias) layers.slice(1).forEach((layer, index) => link(nodeAt(layers[index], [x, y]), nodeAt(layer, [x, y]), { via: true, gap: index, drill }))
  for (const pad of own) pad.layers.slice(1).forEach((layer, index) => link(nodeAt(pad.layers[index], [pad.x, pad.y]), nodeAt(layer, [pad.x, pad.y]), null))
  if (isPhysical) vias.forEach((via, index) => vias.slice(index + 1).forEach(other => {
    if (Math.hypot(via.x - other.x, via.y - other.y) < (via.size + other.size) / 2) for (const layer of layers) link(nodeAt(layer, [via.x, via.y]), nodeAt(layer, [other.x, other.y]), null)
  }))
  if (isPhysical) own.forEach((pad, index) => {
    for (const layer of pad.layers) {
      for (const via of vias) if (pointToPadDistance([via.x, via.y], pad) < via.size / 2) link(nodeAt(layer, [pad.x, pad.y]), nodeAt(layer, [via.x, via.y]), null)
      for (const other of own.slice(index + 1)) if (other.layers.includes(layer) && pointToPadDistance([other.x, other.y], pad) < TOUCH) link(nodeAt(layer, [pad.x, pad.y]), nodeAt(layer, [other.x, other.y]), null)
    }
  })
  return { nodes, segments, pads: own.map(pad => ({ key: pad.key, node: nodeAt(pad.layers[0], [pad.x, pad.y]) })) }
}

export function reachFrom({ nodes }, start, cost) {
  const best = new Float64Array(nodes.length).fill(Infinity)
  const back = new Array(nodes.length).fill(null)
  const open = new Set([start])
  best[start] = 0
  while (open.size) {
    let now = -1
    for (const node of open) if (now < 0 || best[node] < best[now]) now = node
    open.delete(now)
    for (const { to, piece } of nodes[now].links) {
      const next = best[now] + (piece ? cost(piece) : 0)
      if (next >= best[to] - 1e-12) continue
      best[to] = next
      back[to] = { from: now, piece }
      open.add(to)
    }
  }
  const pieces = node => {
    const list = []
    for (let step = back[node]; step; step = back[step.from]) if (step.piece) list.push(step.piece)
    return list.reverse()
  }
  return { best, pieces }
}

export function longestPath(graph, cost) {
  let worst = null
  let isOpen = false
  graph.pads.forEach((pad, index) => {
    const { best, pieces } = reachFrom(graph, pad.node, cost)
    for (const other of graph.pads.slice(index + 1)) {
      if (!Number.isFinite(best[other.node])) isOpen = true
      else if (!worst || best[other.node] > worst.cost) worst = { from: pad.key, to: other.key, cost: best[other.node], pieces: pieces(other.node) }
    }
  })
  return { worst, isOpen }
}
