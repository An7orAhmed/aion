import { trackCornerRadius, tessellateTrack, isShapedOutline, outlineProbe, ringProbe } from './geometry.js'
import { createIsolation, netClearance } from './netclass.js'
import { fabRules } from './core.js'

const pourCache = new Map()
const MAX_CACHE = 24
const fillCache = new Map()
const MAX_FILLS = 8
const REFILL_SHARE = 0.6
const r3 = v => Math.round(v * 1000) / 1000

export function normalizePours(pcb) {
  const list = []
  const { minEdgeClearance } = fabRules(pcb)
  if (Array.isArray(pcb.pours) && pcb.pours.length) {
    for (let i = 0; i < pcb.pours.length; i++) {
      const p = pcb.pours[i]
      if (!p?.layer) continue
      list.push(withDefaults(p, i, minEdgeClearance))
    }
  } else if (pcb.pour) {
    const layers = Array.isArray(pcb.pour.layers) && pcb.pour.layers.length
      ? pcb.pour.layers
      : (pcb.pour.layer ? [pcb.pour.layer] : [])
    for (let i = 0; i < layers.length; i++) {
      list.push(withDefaults({ ...pcb.pour, layer: layers[i] }, i, minEdgeClearance))
    }
  }
  return list
}

function withDefaults(p, idx, minEdgeClearance) {
  return {
    id: p.id || `pour_${p.layer}_${idx}`,
    layer: p.layer,
    net: p.net || 'GND',
    clearance: Math.max(0.2, Number(p.clearance) || 0.3),
    edgeClearance: Math.max(minEdgeClearance, Number(p.edgeClearance) || 0.4),
    cornerRadius: Math.max(0, Number(p.cornerRadius ?? 0.9)),
    thermalRelief: p.thermalRelief !== false,
    spokeWidth: Math.max(0.2, Number(p.spokeWidth) || 0.35),
    thermalGap: Math.max(0.18, Number(p.thermalGap) || 0.25),
    minWidth: Math.max(0, Number(p.minWidth) || 0),
    priority: Number(p.priority) || 0,
    points: Array.isArray(p.points) && p.points.length > 2 ? p.points : null,
    bounds: p.bounds || null,
    keepouts: Array.isArray(p.keepouts) ? p.keepouts : [],
    removeIslands: p.removeIslands === 'all' ? 'all' : p.removeIslands !== false,
    minIslandArea: p.minIslandArea != null ? Math.max(0, Number(p.minIslandArea)) : 1.5
  }
}

function sdfInsideRoundedRect(x, y, x0, y0, x1, y1, r) {
  const cx = (x0 + x1) * 0.5
  const cy = (y0 + y1) * 0.5
  const hx = Math.max(0, (x1 - x0) * 0.5)
  const hy = Math.max(0, (y1 - y0) * 0.5)
  const rad = Math.max(0, Math.min(r, hx, hy))
  const qx = Math.abs(x - cx) - (hx - rad)
  const qy = Math.abs(y - cy) - (hy - rad)
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad
  return -outDist
}

function segDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const lenSq = dx * dx + dy * dy
  const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0
  const cx = ax + t * dx - px, cy = ay + t * dy - py
  return cx * cx + cy * cy
}

function padDist(px, py, pad) {
  const rw = pad.rw ?? pad.w
  const rh = pad.rh ?? pad.h
  const shape = pad.shape || (rw === rh ? 'circle' : 'oval')
  if (shape === 'circle') return Math.max(0, Math.hypot(px - pad.x, py - pad.y) - Math.min(rw, rh) * 0.5)
  if (shape === 'rect') {
    const dx = Math.max(0, Math.abs(px - pad.x) - rw * 0.5)
    const dy = Math.max(0, Math.abs(py - pad.y) - rh * 0.5)
    return Math.hypot(dx, dy)
  }
  const r = Math.min(rw, rh) * 0.5
  const dx = Math.max(0, Math.abs(px - pad.x) - (rw * 0.5 - r))
  const dy = Math.max(0, Math.abs(py - pad.y) - (rh * 0.5 - r))
  return Math.max(0, Math.hypot(dx, dy) - r)
}

const areaOf = ({ points, bounds }) => points
  ? Math.abs(points.reduce((sum, [ax, ay], index) => {
    const [bx, by] = points[(index + 1) % points.length]
    return sum + ax * by - bx * ay
  }, 0)) / 2
  : bounds ? bounds.w * bounds.h : Infinity

export const pourOrder = pours => pours
  .map((pour, index) => ({ pour, index, area: areaOf(pour) }))
  .sort((a, b) => a.pour.priority - b.pour.priority || (a.area === b.area ? 0 : b.area - a.area) || a.index - b.index)
  .map(({ pour }) => pour)

function zonesAbove(pcb, pourDef) {
  const order = pourOrder(normalizePours(pcb).filter(pour => pour.layer === pourDef.layer))
  const own = order.findIndex(pour => pour.id === pourDef.id)
  return order.slice(own + 1).filter(pour => pour.points && pour.net !== pourDef.net)
}

const CELL = 1
const cellKey = (column, row) => column * 10000 + row

function bucketsOf(boxes) {
  const buckets = new Map()
  for (const box of boxes) {
    for (let column = Math.floor(box.minX / CELL); column <= Math.floor(box.maxX / CELL); column++) {
      for (let row = Math.floor(box.minY / CELL); row <= Math.floor(box.maxY / CELL); row++) {
        const key = cellKey(column, row)
        const bucket = buckets.get(key)
        if (bucket) bucket.push(box)
        else buckets.set(key, [box])
      }
    }
  }
  return (x, y) => buckets.get(cellKey(Math.floor(x / CELL), Math.floor(y / CELL))) || []
}

function distanceToRings(rings, reach) {
  const near = bucketsOf(rings.flatMap(ring => ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]
    return { a, b, minX: Math.min(a[0], b[0]) - reach, maxX: Math.max(a[0], b[0]) + reach, minY: Math.min(a[1], b[1]) - reach, maxY: Math.max(a[1], b[1]) + reach }
  })))
  return (x, y) => {
    let least = reach * reach
    for (const { a, b, minX, maxX, minY, maxY } of near(x, y)) {
      if (x >= minX && x <= maxX && y >= minY && y <= maxY) least = Math.min(least, segDistSq(x, y, a[0], a[1], b[0], b[1]))
    }
    return Math.sqrt(least)
  }
}

function rdpOpen(pts, tolSq) {
  const n = pts.length
  if (n <= 2) return pts
  const keep = new Uint8Array(n)
  keep[0] = 1
  keep[n - 1] = 1
  const stack = [[0, n - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()
    const ax = pts[a][0], ay = pts[a][1]
    const bx = pts[b][0], by = pts[b][1]
    let maxD = 0, idx = -1
    for (let i = a + 1; i < b; i++) {
      const d = segDistSq(pts[i][0], pts[i][1], ax, ay, bx, by)
      if (d > maxD) { maxD = d; idx = i }
    }
    if (maxD > tolSq && idx >= 0) {
      keep[idx] = 1
      stack.push([a, idx], [idx, b])
    }
  }
  const out = []
  for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i])
  return out
}

function simplifyRing(ring, tol = 0.015) {
  const n = ring.length
  if (n <= 4) return ring
  let split = 0, maxDist = -1
  const p0 = ring[0]
  for (let i = 1; i < n; i++) {
    const d = (ring[i][0] - p0[0]) ** 2 + (ring[i][1] - p0[1]) ** 2
    if (d > maxDist) { maxDist = d; split = i }
  }
  const tolSq = tol * tol
  const first = rdpOpen(ring.slice(0, split + 1), tolSq)
  const second = rdpOpen([...ring.slice(split), p0], tolSq)
  const merged = [...first.slice(0, -1), ...second.slice(0, -1)]
  return merged.length >= 3 ? merged : ring
}

const MS_TABLE = [
  [],
  [[3, 0]],
  [[0, 1]],
  [[3, 1]],
  [[1, 2]],
  null,
  [[0, 2]],
  [[3, 2]],
  [[2, 3]],
  [[2, 0]],
  null,
  [[2, 1]],
  [[1, 3]],
  [[1, 0]],
  [[0, 3]],
  []
]

function extractContours(sdf, cols, rows, ox, oy, step, valueAt) {
  const stride = cols + 1
  const edgeNext = new Map()
  const edgePos = new Map()

  const frac = (a, b) => Math.max(0.002, Math.min(0.998, a / (a - b)))

  const vertical = stride * (rows + 1)
  const edgeKeyAndPos = (gx, gy, side, v0, v1, v2, v3) => {
    const key = side === 0 ? gy * stride + gx : side === 2 ? (gy + 1) * stride + gx : vertical + gy * stride + (side === 1 ? gx + 1 : gx)
    if (!edgePos.has(key)) {
      const along = side === 0 ? frac(v0, v1) : side === 1 ? frac(v1, v2) : side === 2 ? frac(v3, v2) : frac(v0, v3)
      edgePos.set(key, side % 2
        ? [ox + (side === 1 ? gx + 1 : gx) * step, oy + (gy + along) * step]
        : [ox + (gx + along) * step, oy + (side === 2 ? gy + 1 : gy) * step])
    }
    return key
  }

  const addSeg = (kFrom, kTo) => {
    let list = edgeNext.get(kFrom)
    if (!list) { list = []; edgeNext.set(kFrom, list) }
    list.push(kTo)
  }

  for (let gy = 0; gy < rows; gy++) {
    const r0 = gy * stride
    const r1 = (gy + 1) * stride
    for (let gx = 0; gx < cols; gx++) {
      const v0 = sdf[r0 + gx]
      const v1 = sdf[r0 + gx + 1]
      const v2 = sdf[r1 + gx + 1]
      const v3 = sdf[r1 + gx]
      const code = (v0 > 0 ? 1 : 0) | (v1 > 0 ? 2 : 0) | (v2 > 0 ? 4 : 0) | (v3 > 0 ? 8 : 0)
      if (code === 0 || code === 15) continue
      let pairs = MS_TABLE[code]
      if (!pairs) {
        const isJoined = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9].every(along => valueAt(ox + (gx + along) * step, oy + (gy + (code === 5 ? along : 1 - along)) * step) > 0)
        if (code === 5) pairs = isJoined ? [[3, 2], [1, 0]] : [[3, 0], [1, 2]]
        else pairs = isJoined ? [[0, 3], [2, 1]] : [[0, 1], [2, 3]]
      }
      for (let p = 0; p < pairs.length; p++) {
        const kA = edgeKeyAndPos(gx, gy, pairs[p][0], v0, v1, v2, v3)
        const kB = edgeKeyAndPos(gx, gy, pairs[p][1], v0, v1, v2, v3)
        addSeg(kA, kB)
      }
    }
  }

  const rings = []
  const maxIter = (cols + 1) * (rows + 1) * 4
  while (edgeNext.size > 0) {
    const start = edgeNext.keys().next().value
    const loop = []
    let cur = start
    let guard = 0
    while (guard++ < maxIter) {
      const pt = edgePos.get(cur)
      if (pt) loop.push(pt)
      const list = edgeNext.get(cur)
      if (!list || !list.length) break
      const next = list.pop()
      if (!list.length) edgeNext.delete(cur)
      if (next === start) break
      cur = next
    }
    if (loop.length >= 3) rings.push(loop)
  }
  return rings
}

function pourSignature(pcb, pourDef, step) {
  const o = pcb.outline || {}
  return JSON.stringify([
    o.x, o.y, o.w, o.h, o.radius, o.notches, o.points, step, pourDef,
    (pcb.parts || []).map(p => [p.id, p.x, p.y, p.rot, p.side, p.footprint]),
    (pcb.tracks || []).filter(t => t.layer === pourDef.layer).map(t => [t.id, t.net, t.width, t.radius, t.points]),
    (pcb.vias || []).map(v => [v.id, v.net, v.x, v.y, v.size, v.drill]),
    pcb.nets, pcb.classes, fabRules(pcb).holeToPour, fabRules(pcb).minEdgeClearance, zonesAbove(pcb, pourDef)
  ])
}

function openNarrowGaps(sdf, copperAt, { cols, rows, ox, oy, step }) {
  const stride = cols + 1
  const closed = []
  for (let gy = 0; gy <= rows; gy++) {
    for (let gx = 0; gx <= cols; gx++) {
      const index = gy * stride + gx
      const value = sdf[index]
      if (value <= 0 || value >= step) continue
      for (const [dx, dy] of [[1, 0], [0, 1]]) {
        if (gx + dx > cols || gy + dy > rows) continue
        const other = sdf[index + dx + dy * stride]
        if (other <= 0 || value + other >= step) continue
        const open = step - value - other
        const count = Math.ceil(open / 0.02) + 1
        const isSplit = Array.from({ length: count }, (_, part) => value + open * (part + 0.5) / count).some(along => copperAt(ox + gx * step + dx * along, oy + gy * step + dy * along) < 0)
        if (isSplit) closed.push(value < other ? index : index + dx + dy * stride)
      }
    }
  }
  for (const index of closed) sdf[index] = -0.001
}

function cornerBetween(a, b) {
  const cross = a.nx * b.ny - a.ny * b.nx
  if (a.nx * b.nx + a.ny * b.ny > 0.9 || Math.abs(cross) < 0.1) return null
  const [alongA, alongB] = [a.nx * a.x + a.ny * a.y, b.nx * b.x + b.ny * b.y]
  const [x, y] = [(alongA * b.ny - alongB * a.ny) / cross, (a.nx * alongB - b.nx * alongA) / cross]
  return Math.max(Math.hypot(x - a.x, y - a.y), Math.hypot(x - b.x, y - b.y)) < 0.3 ? [x, y] : null
}

function crossing([ax, ay], [bx, by], [cx, cy], [dx, dy]) {
  const [ux, uy, vx, vy] = [bx - ax, by - ay, dx - cx, dy - cy]
  const cross = ux * vy - uy * vx
  if (Math.abs(cross) < 1e-12) return null
  const along = ((cx - ax) * vy - (cy - ay) * vx) / cross
  const across = ((cx - ax) * uy - (cy - ay) * ux) / cross
  return along > 0 && along < 1 && across > 0 && across < 1 ? [r3(ax + ux * along), r3(ay + uy * along)] : null
}

function dropFolds(ring) {
  const [span, longest] = [12, 0.5]
  const points = [...ring]
  for (let index = 0; index < points.length; index++) {
    const at = offset => points[(index + offset) % points.length]
    let length = 0
    for (let ahead = 2; ahead <= Math.min(span, points.length / 2 - 1) && length < longest; ahead++) {
      length += Math.hypot(at(ahead)[0] - at(ahead - 1)[0], at(ahead)[1] - at(ahead - 1)[1])
      const meet = crossing(at(0), at(1), at(ahead), at(ahead + 1))
      if (!meet) continue
      const folded = new Set(Array.from({ length: ahead }, (_, step) => at(step + 1)))
      const start = at(0)
      const rest = points.filter(point => !folded.has(point))
      rest.splice(rest.indexOf(start) + 1, 0, meet)
      points.splice(0, points.length, ...rest)
      index = Math.max(-1, rest.indexOf(start) - 1)
      break
    }
  }
  return points
}

function fitRing(ring, copperAt, level) {
  const [piece, probe, reach, settled] = [0.09, 0.002, 0.1, 0.002]
  const fit = (x, y) => {
    for (let pass = 0; ; pass++) {
      const value = copperAt(x, y)
      const short = level - value
      const [gx, gy] = [copperAt(x + probe, y) - value, copperAt(x, y + probe) - value]
      const slope = Math.hypot(gx, gy)
      if (Math.abs(short) < settled || pass === 6 || slope < probe / 2) return { x, y, nx: gx / (slope || 1), ny: gy / (slope || 1), isSettled: short < settled }
      const move = Math.max(-reach, Math.min(reach, short)) / slope
      x += gx * move
      y += gy * move
    }
  }
  const fitted = ring.flatMap((a, index) => {
    const b = ring[(index + 1) % ring.length]
    const count = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / piece))
    return Array.from({ length: count }, (_, part) => fit(a[0] + (b[0] - a[0]) * part / count, a[1] + (b[1] - a[1]) * part / count))
  })
  const kept = fitted.filter(point => point.isSettled)
  const points = kept.length > 2 ? kept : fitted
  const floor = level - 0.004
  const between = (a, b, depth) => {
    const corner = cornerBetween(a, b)
    if (corner && copperAt(...corner) >= floor) return [corner]
    const span = Math.hypot(b.x - a.x, b.y - a.y)
    if (!depth || span < 0.01) return []
    const count = Math.max(2, Math.ceil(span / 0.05))
    const isClear = Array.from({ length: count - 1 }, (_, part) => (part + 1) / count).every(along => copperAt(a.x + (b.x - a.x) * along, a.y + (b.y - a.y) * along) >= floor)
    if (isClear) return []
    const middle = fit((a.x + b.x) / 2, (a.y + b.y) / 2)
    return middle.isSettled ? [...between(a, middle, depth - 1), [middle.x, middle.y], ...between(middle, b, depth - 1)] : []
  }
  const sharp = points.flatMap((point, index) => [[point.x, point.y], ...between(point, points[(index + 1) % points.length], 4)])
  return dropFolds(simplifyRing(sharp, 0.002).map(point => point.map(r3)))
}

export function computePour(pcb, pourDef, pads, { step = 0.2, useCache = true } = {}) {
  const ox = pcb.outline?.x ?? 0
  const oy = pcb.outline?.y ?? 0
  const ow = Math.max(4, pcb.outline?.w || 50)
  const oh = Math.max(4, pcb.outline?.h || 40)
  const effStep = Math.max(0.15, Math.min(0.25, ow * oh > 8000 ? 0.25 : Math.min(step, 0.2)))

  const sig = useCache ? pourSignature(pcb, pourDef, effStep) : ''
  if (useCache && pourCache.has(sig)) return pourCache.get(sig)

  const cols = Math.max(4, Math.ceil(ow / effStep))
  const rows = Math.max(4, Math.ceil(oh / effStep))
  const stride = cols + 1
  const vCount = stride * (rows + 1)
  const zones = zonesAbove(pcb, pourDef)
  const fillKey = useCache ? JSON.stringify([ox, oy, ow, oh, pcb.outline?.radius, pcb.outline?.notches, pcb.outline?.points, effStep, pourDef, zones]) : ''
  const known = fillCache.get(fillKey)

  const bx0 = (pourDef.bounds?.x ?? ox) + pourDef.edgeClearance
  const by0 = (pourDef.bounds?.y ?? oy) + pourDef.edgeClearance
  const bx1 = (pourDef.bounds ? pourDef.bounds.x + pourDef.bounds.w : ox + ow) - pourDef.edgeClearance
  const by1 = (pourDef.bounds ? pourDef.bounds.y + pourDef.bounds.h : oy + oh) - pourDef.edgeClearance
  const cr = pourDef.cornerRadius
  const shaped = isShapedOutline(pcb.outline)
  const edgeDistance = outlineProbe(pcb.outline)
  const zoneDistance = pourDef.points && ringProbe(pourDef.points)

  const baseAt = (x, y) => {
    const inset = zoneDistance ? zoneDistance(x, y) : sdfInsideRoundedRect(x, y, bx0, by0, bx1, by1, cr)
    return shaped || zoneDistance ? Math.min(inset, edgeDistance(x, y) - pourDef.edgeClearance) : inset
  }
  const base = known?.base || new Float32Array(vCount)
  if (!known) for (let gy = 0; gy <= rows; gy++) {
    for (let gx = 0; gx <= cols; gx++) base[gy * stride + gx] = baseAt(ox + gx * effStep, oy + gy * effStep)
  }

  const wholeGrid = [0, cols, 0, rows]
  const gridBox = ({ minX, maxX, minY, maxY }) => [
    Math.max(0, Math.floor((minX - ox) / effStep)), Math.min(cols, Math.ceil((maxX - ox) / effStep)),
    Math.max(0, Math.floor((minY - oy) / effStep)), Math.min(rows, Math.ceil((maxY - oy) / effStep))
  ]
  const cuts = new Map()
  const cut = (shape, minX, maxX, minY, maxY, fn) => cuts.set(shape.join(), { minX, maxX, minY, maxY, fn })
  const applyRect = (sdf, { minX, maxX, minY, maxY, fn }, within = wholeGrid) => {
    const [left, right, top, bottom] = gridBox({ minX, maxX, minY, maxY })
    const [gx0, gx1, gy0, gy1] = [Math.max(left, within[0]), Math.min(right, within[1]), Math.max(top, within[2]), Math.min(bottom, within[3])]
    for (let gy = gy0; gy <= gy1; gy++) {
      const y = oy + gy * effStep
      const rowOff = gy * stride
      for (let gx = gx0; gx <= gx1; gx++) {
        const idx = rowOff + gx
        const val = fn(ox + gx * effStep, y)
        if (val < sdf[idx]) sdf[idx] = val
      }
    }
  }

  const ownClearance = netClearance(pcb, pourDef.net, pourDef.clearance)
  const isolationGap = createIsolation(pcb)
  const clearanceTo = net => Math.max(netClearance(pcb, net, ownClearance), isolationGap(pourDef.net, net))
  const halfWidth = pourDef.minWidth / 2
  const padMargin = effStep * 1.5 + halfWidth
  const { holeToPour, minEdgeClearance } = fabRules(pcb)
  for (const ko of pourDef.keepouts) {
    const kx0 = ko.x, ky0 = ko.y, kx1 = ko.x + ko.w, ky1 = ko.y + ko.h
    const kr = ko.radius ?? 0.5
    cut(['keepout', kx0, ky0, kx1, ky1, kr], kx0 - padMargin, kx1 + padMargin, ky0 - padMargin, ky1 + padMargin, (x, y) => -sdfInsideRoundedRect(x, y, kx0, ky0, kx1, ky1, kr))
  }
  for (const { net, points, clearance } of zones) {
    const probe = ringProbe(points)
    const gap = Math.max(clearanceTo(net), clearance)
    const [xs, ys] = [0, 1].map(axis => points.map(point => point[axis]))
    const m = gap + padMargin
    cut(['zone', gap, ...points], Math.min(...xs) - m, Math.max(...xs) + m, Math.min(...ys) - m, Math.max(...ys) + m, (x, y) => -probe(x, y) - gap)
  }
  const sameNetSeeds = []
  const ownPads = []

  for (const pad of pads) {
    if (!pad.layers.includes(pourDef.layer)) continue
    const rx = (pad.rw ?? pad.w) * 0.5
    const ry = (pad.rh ?? pad.h) * 0.5
    if (pad.net && pad.net === pourDef.net) {
      sameNetSeeds.push([pad.x, pad.y])
      if (pourDef.thermalRelief) ownPads.push([pad, rx, ry])
      continue
    }
    const drillR = pad.drill ? pad.drill * 0.5 + holeToPour : 0
    const clr = Math.max(clearanceTo(pad.net), pad.drill && !pad.num ? minEdgeClearance : 0)
    const m = Math.max(clr, drillR) + padMargin
    cut(['pad', pad.x, pad.y, rx, ry, pad.shape, clr, drillR], pad.x - rx - m, pad.x + rx + m, pad.y - ry - m, pad.y + ry + m, (x, y) => {
      let d = padDist(x, y, pad) - clr
      if (drillR > 0) {
        const hd = Math.hypot(x - pad.x, y - pad.y) - drillR
        if (hd < d) d = hd
      }
      return d
    })
  }

  for (const track of pcb.tracks || []) {
    if (track.layer !== pourDef.layer || !track.points || track.points.length < 2) continue
    const isSame = Boolean(track.net && track.net === pourDef.net)
    const pts = tessellateTrack(track.points, trackCornerRadius(track), 0.003)
    if (isSame) {
      for (let i = 0; i < pts.length; i++) sameNetSeeds.push(pts[i])
      continue
    }
    const r = (track.width || 0.25) * 0.5 + clearanceTo(track.net)
    const m = r + padMargin
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]
      cut(['track', a, b, r], Math.min(a[0], b[0]) - m, Math.max(a[0], b[0]) + m, Math.min(a[1], b[1]) - m, Math.max(a[1], b[1]) + m, (x, y) => Math.sqrt(segDistSq(x, y, a[0], a[1], b[0], b[1])) - r)
    }
  }

  for (const via of pcb.vias || []) {
    if (via.net && via.net === pourDef.net) {
      sameNetSeeds.push([via.x, via.y])
      continue
    }
    const r = Math.max((via.size || 0.7) * 0.5 + clearanceTo(via.net), (via.drill || 0.35) * 0.5 + holeToPour)
    const m = r + padMargin
    cut(['via', via.x, via.y, r], via.x - m, via.x + m, via.y - m, via.y + m, (x, y) => Math.hypot(x - via.x, y - via.y) - r)
  }

  const spokeHalf = Math.max(pourDef.spokeWidth * 0.5, effStep * 0.65)
  const spokesSurvive = spokeHalf >= halfWidth + effStep / 2
  const reliefs = ownPads.map(([pad, rx, ry]) => {
    const gap = pourDef.thermalGap
    const m = gap + padMargin
    const fn = (x, y) => {
      const away = padDist(x, y, pad)
      return Math.max(away - gap, 0.04 - away, spokeHalf - Math.abs(x - pad.x), spokeHalf - Math.abs(y - pad.y))
    }
    return { pad, rx, ry, minX: pad.x - rx - m, maxX: pad.x + rx + m, minY: pad.y - ry - m, maxY: pad.y + ry + m, fn }
  })
  if (spokesSurvive) for (const { pad, rx, ry, minX, maxX, minY, maxY, fn } of reliefs) cut(['relief', pad.x, pad.y, rx, ry, pad.shape], minX, maxX, minY, maxY, fn)

  const changed = known && [...cuts].filter(([key]) => !known.cuts.has(key)).concat([...known.cuts].filter(([key]) => !cuts.has(key))).map(([, box]) => gridBox(box)).filter(([left, right, top, bottom]) => left <= right && top <= bottom)
  const dirty = changed?.length ? [Math.min(...changed.map(box => box[0])), Math.max(...changed.map(box => box[1])), Math.min(...changed.map(box => box[2])), Math.max(...changed.map(box => box[3]))] : null
  const isLocal = known && (!dirty || (dirty[1] - dirty[0] + 1) * (dirty[3] - dirty[2] + 1) < vCount * REFILL_SHARE)
  const raw = isLocal ? known.raw : base.slice()
  const area = isLocal ? dirty : wholeGrid
  if (isLocal && dirty) for (let gy = dirty[2]; gy <= dirty[3]; gy++) raw.set(base.subarray(gy * stride + dirty[0], gy * stride + dirty[1] + 1), gy * stride + dirty[0])
  if (area) for (const item of cuts.values()) applyRect(raw, item, area)
  if (fillKey) {
    fillCache.delete(fillKey)
    if (fillCache.size >= MAX_FILLS) fillCache.delete(fillCache.keys().next().value)
    fillCache.set(fillKey, { base, raw, cuts })
  }
  const leastOf = near => (x, y, start) => {
    let least = start
    for (const box of near(x, y)) {
      if (x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY) least = Math.min(least, box.fn(x, y))
    }
    return least
  }
  const cutAt = leastOf(bucketsOf(cuts.values()))
  const rawAt = (x, y) => cutAt(x, y, baseAt(x, y))
  const contoursOf = (field, valueAt) => extractContours(field, cols, rows, ox, oy, effStep, valueAt)
  const sdf = raw.slice()
  let wideAt = rawAt
  if (halfWidth) {
    const core = contoursOf(raw.map(value => value - halfWidth), (x, y) => rawAt(x, y) - halfWidth).map(ring => fitRing(ring, rawAt, halfWidth))
    const toCore = distanceToRings(core, halfWidth + effStep * 2)
    const widen = (value, x, y) => value >= halfWidth ? value : Math.min(value, halfWidth + 0.004 - toCore(x, y))
    wideAt = (x, y) => widen(rawAt(x, y), x, y)
    for (let index = 0; index < vCount; index++) {
      if (sdf[index] > -effStep * 1.5 && sdf[index] < halfWidth) sdf[index] = widen(sdf[index], ox + index % stride * effStep, oy + Math.floor(index / stride) * effStep)
    }
  }
  let copperAt = wideAt
  if (!spokesSurvive) {
    for (const relief of reliefs) applyRect(sdf, relief)
    const reliefAt = leastOf(bucketsOf(reliefs))
    copperAt = (x, y) => reliefAt(x, y, wideAt(x, y))
  }

  if (halfWidth) openNarrowGaps(sdf, copperAt, { cols, rows, ox, oy, step: effStep })

  let islandsRemoved = 0
  if (pourDef.removeIslands) {
    const strict = pourDef.removeIslands === 'all' && sameNetSeeds.length > 0
    const minCells = Math.max(1, Math.round(pourDef.minIslandArea / (effStep * effStep)))
    const seedMask = new Uint8Array(vCount)
    for (const [sx, sy] of sameNetSeeds) {
      const gx = Math.max(0, Math.min(cols, Math.round((sx - ox) / effStep)))
      const gy = Math.max(0, Math.min(rows, Math.round((sy - oy) / effStep)))
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = gx + dx, ny = gy + dy
          if (nx >= 0 && nx <= cols && ny >= 0 && ny <= rows) seedMask[ny * stride + nx] = 1
        }
      }
    }
    const visited = new Uint8Array(vCount)
    const queue = new Int32Array(vCount)
    for (let start = 0; start < vCount; start++) {
      if (sdf[start] <= 0 || visited[start]) continue
      let head = 0, tail = 0
      let seeded = false
      visited[start] = 1
      queue[tail++] = start
      while (head < tail) {
        const cur = queue[head++]
        if (seedMask[cur]) seeded = true
        const cy = (cur / stride) | 0
        const cx = cur - cy * stride
        if (cx > 0) { const n = cur - 1; if (sdf[n] > 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
        if (cx < cols) { const n = cur + 1; if (sdf[n] > 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
        if (cy > 0) { const n = cur - stride; if (sdf[n] > 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
        if (cy < rows) { const n = cur + stride; if (sdf[n] > 0 && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
      }
      if (!seeded && (strict || tail < minCells)) {
        for (let k = 0; k < tail; k++) {
          const idx = queue[k]
          sdf[idx] = -Math.max(0.02, sdf[idx])
        }
        islandsRemoved += tail
      }
    }
  }

  const finalMask = new Uint8Array(cols * rows)
  let copperCells = 0
  for (let gy = 0; gy < rows; gy++) {
    const r0 = gy * stride
    const r1 = (gy + 1) * stride
    for (let gx = 0; gx < cols; gx++) {
      if ((sdf[r0 + gx] + sdf[r0 + gx + 1] + sdf[r1 + gx] + sdf[r1 + gx + 1]) > 0) {
        finalMask[gy * cols + gx] = 1
        copperCells++
      }
    }
  }

  const rings = contoursOf(sdf, copperAt).map(ring => fitRing(ring, copperAt, 0.008)).filter(ring => ring.length >= 3)
  const result = {
    pour: pourDef,
    rings,
    grid: { ox, oy, cols, rows, step: effStep, mask: finalMask },
    stats: {
      areaMm2: Math.round(copperCells * effStep * effStep * 10) / 10,
      islandsRemoved,
      rings: rings.length
    }
  }

  if (useCache) {
    if (pourCache.size >= MAX_CACHE) pourCache.delete(pourCache.keys().next().value)
    pourCache.set(sig, result)
  }
  return result
}

export function computeAllPours(pcb, pads, options = {}) {
  const defs = normalizePours(pcb)
  return defs.map(def => computePour(pcb, def, pads, options))
}

function copperIslands({ cols, rows, mask }) {
  const labels = new Int32Array(cols * rows)
  const queue = new Int32Array(cols * rows)
  let count = 0
  for (let start = 0; start < labels.length; start++) {
    if (!mask[start] || labels[start]) continue
    labels[start] = ++count
    queue[0] = start
    for (let head = 0, tail = 1; head < tail; head++) {
      const cell = queue[head]
      const column = cell % cols
      for (const next of [column ? cell - 1 : -1, column + 1 < cols ? cell + 1 : -1, cell - cols, cell + cols]) {
        if (next < 0 || next >= labels.length || !mask[next] || labels[next]) continue
        labels[next] = count
        queue[tail++] = next
      }
    }
  }
  return labels
}

export function joinPours(groups, pcb, pads, pours) {
  pours.forEach(({ pour, grid }, index) => {
    const labels = copperIslands(grid)
    const islandAt = (x, y) => {
      const [column, row] = [Math.floor((x - grid.ox) / grid.step), Math.floor((y - grid.oy) / grid.step)]
      return column < 0 || row < 0 || column >= grid.cols || row >= grid.rows ? 0 : labels[row * grid.cols + column]
    }
    const join = (key, x, y) => {
      const island = islandAt(x, y)
      if (island) groups.join(key, `pour:${index}:${island}`)
    }
    for (const pad of pads) if (pad.net === pour.net && pad.layers.includes(pour.layer)) join(`pad:${pad.key}`, pad.x, pad.y)
    for (const via of pcb.vias || []) if (via.net === pour.net) join(via.id, via.x, via.y)
    for (const track of pcb.tracks || []) if (track.net === pour.net && track.layer === pour.layer) for (const [x, y] of track.points) join(track.id, x, y)
  })
}
