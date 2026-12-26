import { OUTLINE, cornersOf, moveOutline, turnOutline } from './outline.js'
import { round, snap, transform, pinsOf, defOf, newId, nextRef, segmentDistance } from './core.js'

const EPS = 0.02
const LISTS = ['parts', 'labels', 'vias', 'texts']
const LINES = ['wires', 'tracks']

export const segKey = (id, seg) => `${id}#${seg}`
export function parseKey(key) {
  const at = key.indexOf('#')
  return at < 0 ? { id: key, seg: null } : { id: key.slice(0, at), seg: Number(key.slice(at + 1)) }
}
export const baseIds = keys => [...new Set([...keys].map(key => parseKey(key).id))]

const segsOf = points => points.slice(1).map((point, index) => [points[index], point])
const ptKey = ([x, y]) => `${round(x)},${round(y)}`
const same = (a, b) => Math.abs(a[0] - b[0]) < EPS && Math.abs(a[1] - b[1]) < EPS
const zonesIn = (design, ids) => (design.pours || []).filter(zone => zone.points && ids.has(zone.id))
const linesOf = design => LINES.flatMap(key => design[key] || [])

export function splitKeys(keys) {
  const whole = new Set()
  const segs = new Map()
  for (const key of keys) {
    const { id, seg } = parseKey(key)
    if (seg === null) whole.add(id)
    else {
      if (!segs.has(id)) segs.set(id, new Set())
      segs.get(id).add(seg)
    }
  }
  return { whole, segs }
}

export function selectedSegs(keys, line) {
  if (keys.has(line.id)) return null
  const out = []
  for (let index = 0; index < line.points.length - 1; index++) if (keys.has(segKey(line.id, index))) out.push(index)
  return out
}

export const lineDistance = (points, point) => Math.min(...segsOf(points).map(([a, b]) => segmentDistance(point, a, b)))

export function nearestSeg(points, point) {
  let best = 0
  let dist = Infinity
  segsOf(points).forEach(([a, b], index) => {
    const d = segmentDistance(point, a, b)
    if (d < dist) [best, dist] = [index, d]
  })
  return best
}

export const lineLength = (points, only = null) => segsOf(points).reduce((sum, [a, b], index) => (only && !only.has(index) ? sum : sum + Math.hypot(b[0] - a[0], b[1] - a[1])), 0)

export const padSize = (part, pad) => {
  const turned = (part.rot || 0) % 180 === 90
  return [turned ? pad.h : pad.w, turned ? pad.w : pad.h]
}

export const holeSize = (part, pad) => {
  const [w, h] = pad.slot || [pad.drill, pad.drill]
  return (part.rot || 0) % 180 === 90 ? [h, w] : [w, h]
}

export function shapeBounds(part, shapes, xs, ys) {
  const move = point => transform(part, ...point)
  for (const s of shapes || []) {
    if (s.pts) for (const pt of s.pts) { const [x, y] = move(pt); xs.push(x); ys.push(y) }
    else if (s.t === 'circle') { const [x, y] = move([s.x, s.y]); xs.push(x - s.r, x + s.r); ys.push(y - s.r, y + s.r) }
    else if (s.t === 'rect') {
      for (const pt of [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]]) {
        const [x, y] = move(pt); xs.push(x); ys.push(y)
      }
    }
  }
}

export function partBox(design, part, pins = pinsOf(design, part)) {
  const xs = [part.x - 1, part.x + 1]
  const ys = [part.y - 1, part.y + 1]
  shapeBounds(part, defOf(design, part)?.draw, xs, ys)
  for (const pin of pins) {
    const [pw, ph] = design.kind === 'pcb' ? padSize(part, pin) : [0, 0]
    xs.push(pin.x - pw / 2, pin.x + pw / 2)
    ys.push(pin.y - ph / 2, pin.y + ph / 2)
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

function segHitsRect([a, b], [lx, ty, rx, by]) {
  const inside = ([x, y]) => x >= lx && x <= rx && y >= ty && y <= by
  if (inside(a) || inside(b)) return true
  let t0 = 0
  let t1 = 1
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  for (const [p, q] of [[-dx, a[0] - lx], [dx, rx - a[0]], [-dy, a[1] - ty], [dy, by - a[1]]]) {
    if (!p) { if (q < 0) return false; continue }
    const r = q / p
    if (p < 0) t0 = Math.max(t0, r)
    else t1 = Math.min(t1, r)
    if (t0 > t1) return false
  }
  return true
}

export function rectSelect(design, rect, crossing) {
  const [lx, ty, rx, by] = rect
  const inside = ([x, y]) => x >= lx && x <= rx && y >= ty && y <= by
  const keys = []
  for (const part of design.parts) {
    const [x1, y1, x2, y2] = partBox(design, part)
    const isWithin = lx > x1 && rx < x2 && ty > y1 && by < y2
    const hit = crossing ? x1 <= rx && x2 >= lx && y1 <= by && y2 >= ty && (!isWithin || pinsOf(design, part).some(pin => inside([pin.x, pin.y]))) : inside([x1, y1]) && inside([x2, y2])
    if (hit) keys.push(part.id)
  }
  for (const item of ['labels', 'vias', 'texts'].flatMap(key => design[key] || [])) if (inside([item.x, item.y])) keys.push(item.id)
  for (const zone of design.pours || []) if (zone.points?.every(inside)) keys.push(zone.id)
  if (design.kind === 'pcb' && design.outline && cornersOf(design.outline).every(inside)) keys.push(OUTLINE)
  for (const line of linesOf(design)) {
    const hits = segsOf(line.points).map(seg => (crossing ? segHitsRect(seg, rect) : inside(seg[0]) && inside(seg[1])))
    if (hits.length && hits.every(Boolean)) keys.push(line.id)
    else hits.forEach((hit, index) => hit && keys.push(segKey(line.id, index)))
  }
  return keys
}

function runsOf(points, keep) {
  const runs = []
  let run = null
  for (let index = 0; index < points.length - 1; index++) {
    if (!keep(index)) { run = null; continue }
    if (!run) runs.push((run = [points[index]]))
    run.push(points[index + 1])
  }
  return runs
}

export function deleteKeys(design, keys) {
  const { whole, segs } = splitKeys(keys)
  for (const key of [...LISTS, ...LINES, 'highlights']) if (design[key]) design[key] = design[key].filter(item => !whole.has(item.id) && !whole.has(item.ref))
  if (design.pours) design.pours = design.pours.filter(pour => !whole.has(pour.id))
  for (const key of LINES) for (const line of [...(design[key] || [])]) {
    const drop = segs.get(line.id)
    if (!drop) continue
    const [first, ...rest] = runsOf(line.points, index => !drop.has(index))
    if (!first) { design[key] = design[key].filter(item => item !== line); continue }
    line.points = first
    for (const points of rest) design[key].push({ ...line, id: newId(design, key === 'wires' ? 'w' : 't'), points })
  }
}

export function copyKeys(design, keys) {
  const { whole, segs } = splitKeys(keys)
  const clip = { kind: design.kind, defs: {}, parts: [], labels: [], vias: [], texts: [], wires: [], tracks: [], pours: [] }
  for (const key of LISTS) for (const item of design[key] || []) if (whole.has(item.id)) clip[key].push(structuredClone(item))
  for (const part of clip.parts) {
    const id = design.kind === 'sch' ? part.part : part.footprint
    if (design.defs[id]) clip.defs[id] = design.defs[id]
  }
  for (const key of LINES) for (const line of design[key] || []) {
    if (whole.has(line.id)) clip[key].push(structuredClone(line))
    else if (segs.has(line.id)) for (const points of runsOf(line.points, index => segs.get(line.id).has(index))) clip[key].push({ ...structuredClone(line), points })
  }
  clip.pours = structuredClone(zonesIn(design, whole))
  const pts = [...LISTS.flatMap(key => clip[key].map(item => [item.x, item.y])), ...[...LINES, 'pours'].flatMap(key => clip[key].flatMap(line => line.points))]
  if (!pts.length) return null
  const xs = pts.map(p => p[0])
  const ys = pts.map(p => p[1])
  clip.center = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2]
  return clip
}

export function pasteClip(design, clip, dx, dy) {
  const shift = ([x, y]) => [round(x + dx), round(y + dy)]
  const created = []
  Object.assign(design.defs, clip.defs)
  const prefixes = { parts: 'p', labels: 'l', vias: 'v', texts: 'tx', wires: 'w', tracks: 't', pours: 'z' }
  for (const key of [...LISTS, ...LINES, 'pours']) for (const src of clip[key] || []) {
    const item = structuredClone(src)
    item.id = newId(design, prefixes[key])
    if (item.points) item.points = item.points.map(shift)
    else [item.x, item.y] = shift([item.x, item.y])
    if (key === 'parts') {
      item.ref = nextRef(design, item.ref.replace(/\d+$/, '') || 'U')
      delete item.synced
    }
    ;(design[key] ||= []).push(item)
    created.push(item.id)
  }
  return created
}

function orthoFix(pts, atStart, [a, b, c], grid) {
  const i = atStart ? 0 : pts.length - 1
  const j = atStart ? 1 : pts.length - 2
  const horiz = Math.abs(a[1] - b[1]) < EPS
  const vert = Math.abs(a[0] - b[0]) < EPS
  if (!horiz && !vert) return pts
  const na = pts[i]
  if ((horiz && Math.abs(na[1] - b[1]) < EPS) || (vert && Math.abs(na[0] - b[0]) < EPS)) return pts
  if (c) {
    const perpendicular = horiz ? Math.abs(b[0] - c[0]) < EPS : Math.abs(b[1] - c[1]) < EPS
    if (perpendicular) {
      pts[j] = horiz ? [b[0], na[1]] : [na[0], b[1]]
      return pts
    }
  }
  const corners = horiz
    ? [[snap((na[0] + b[0]) / 2, grid), na[1]], [snap((na[0] + b[0]) / 2, grid), b[1]]]
    : [[na[0], snap((na[1] + b[1]) / 2, grid)], [b[0], snap((na[1] + b[1]) / 2, grid)]]
  if (atStart) pts.splice(1, 0, ...corners)
  else pts.splice(pts.length - 1, 0, ...corners.reverse())
  return pts
}

const dedupe = pts => pts.filter((pt, index) => !index || !same(pt, pts[index - 1]))

export function moveKeys(design, keys, dx, dy, { rubber = true, grid = 1.27 } = {}) {
  const { whole, segs } = splitKeys(keys)
  const out = new Set(keys)
  if (!dx && !dy) return out
  const shift = ([x, y]) => [round(x + dx), round(y + dy)]
  const moving = new Set()
  const movedSegs = []
  const anchors = new Set()
  for (const part of design.parts) for (const pin of pinsOf(design, part)) (whole.has(part.id) ? moving : anchors).add(ptKey([pin.x, pin.y]))
  for (const item of [...(design.labels || []), ...(design.vias || [])]) if (!whole.has(item.id)) anchors.add(ptKey([item.x, item.y]))
  for (const key of LISTS) for (const item of design[key] || []) if (whole.has(item.id)) {
    if (key !== 'texts') moving.add(ptKey([item.x, item.y]))
    ;[item.x, item.y] = shift([item.x, item.y])
  }
  for (const zone of zonesIn(design, whole)) zone.points = zone.points.map(shift)
  if (whole.has(OUTLINE) && design.outline) design.outline = moveOutline(design.outline, dx, dy)
  const lines = linesOf(design)
  for (const line of lines) {
    if (whole.has(line.id)) {
      line.points.forEach(pt => moving.add(ptKey(pt)))
      movedSegs.push(...segsOf(line.points))
      line.points = line.points.map(shift)
      continue
    }
    const set = segs.get(line.id)
    if (!set) continue
    const touched = new Set([...set].flatMap(seg => [seg, seg + 1]))
    const orig = line.points
    for (const seg of set) if (orig[seg + 1]) movedSegs.push([orig[seg], orig[seg + 1]])
    const pts = orig.map((pt, index) => (touched.has(index) ? (moving.add(ptKey(pt)), shift(pt)) : pt))
    let offset = 0
    if (touched.has(0) && anchors.has(ptKey(orig[0]))) { pts.unshift(orig[0]); offset = 1 }
    if (touched.has(orig.length - 1) && anchors.has(ptKey(orig.at(-1)))) pts.push(orig.at(-1))
    line.points = pts
    if (offset) {
      for (const seg of set) out.delete(segKey(line.id, seg))
      for (const seg of set) out.add(segKey(line.id, seg + offset))
    }
  }
  if (!rubber) return out
  const follows = pt => moving.has(ptKey(pt)) || movedSegs.some(([a, b]) => segmentDistance(pt, a, b) < EPS)
  for (const label of design.labels || []) if (!whole.has(label.id) && moving.has(ptKey([label.x, label.y]))) [label.x, label.y] = shift([label.x, label.y])
  for (const line of lines) {
    if (whole.has(line.id) || segs.has(line.id) || line.points.length < 2) continue
    const orig = line.points
    const n = orig.length
    const ends = [0, n - 1].filter(index => follows(orig[index]))
    if (!ends.length) continue
    if (ends.length === 2) { line.points = orig.map(shift); continue }
    const atStart = ends[0] === 0
    let pts = [...orig]
    pts[ends[0]] = shift(orig[ends[0]])
    if (design.kind === 'sch') pts = orthoFix(pts, atStart, atStart ? [orig[0], orig[1], orig[2]] : [orig[n - 1], orig[n - 2], orig[n - 3]], grid)
    line.points = dedupe(pts)
  }
  for (const key of LINES) if (design[key]) design[key] = design[key].filter(line => line.points.length > 1 || whole.has(line.id))
  return out
}

export function rotateKeys(design, keys, grid) {
  const { whole, segs } = splitKeys(keys)
  for (const id of segs.keys()) whole.add(id)
  const items = LISTS.flatMap(key => (design[key] || []).filter(item => whole.has(item.id)))
  const lines = [...linesOf(design).filter(line => whole.has(line.id)), ...zonesIn(design, whole)]
  const hasOutline = whole.has(OUTLINE) && design.outline
  const pts = [...items.map(item => [item.x, item.y]), ...lines.flatMap(line => line.points), ...(hasOutline ? cornersOf(design.outline) : [])]
  if (!pts.length) return
  const xs = pts.map(p => p[0])
  const ys = pts.map(p => p[1])
  const cx = snap((Math.min(...xs) + Math.max(...xs)) / 2, grid)
  const cy = snap((Math.min(...ys) + Math.max(...ys)) / 2, grid)
  const turn = ([x, y]) => [round(cx - (y - cy)), round(cy + (x - cx))]
  for (const item of items) {
    [item.x, item.y] = turn([item.x, item.y])
    if (design.parts.includes(item)) item.rot = ((item.rot || 0) + 90) % 360
  }
  for (const line of lines) line.points = line.points.map(turn)
  if (hasOutline) design.outline = turnOutline(design.outline, turn)
}

function touching(a, b) {
  const hit = []
  for (const pt of a.points) if (segsOf(b.points).some(([p, q]) => segmentDistance(pt, p, q) < EPS)) hit.push(pt)
  for (const pt of b.points) if (segsOf(a.points).some(([p, q]) => segmentDistance(pt, p, q) < EPS)) hit.push(pt)
  return hit
}

export function connectedLines(design, startId, { throughPins = false } = {}) {
  const pcb = design.kind === 'pcb'
  const lines = pcb ? design.tracks || [] : design.wires || []
  const start = lines.find(line => line.id === startId)
  if (!start) return []
  const pads = design.parts.flatMap(part => pinsOf(design, part).map(pin => ({ pin, size: pcb ? padSize(part, pin) : [0, 0] })))
  const onPin = pt => pads.some(({ pin, size: [w, h] }) => Math.abs(pt[0] - pin.x) <= Math.max(EPS, w / 2) && Math.abs(pt[1] - pin.y) <= Math.max(EPS, h / 2))
  const vias = design.vias || []
  const viaAt = pt => vias.find(via => Math.hypot(via.x - pt[0], via.y - pt[1]) <= via.size / 2)
  const found = new Set([start.id])
  const viaIds = new Set()
  const queue = [start]
  while (queue.length) {
    const line = queue.shift()
    for (const other of lines) {
      if (found.has(other.id)) continue
      const shared = touching(line, other).filter(pt => throughPins || !onPin(pt))
      const ok = shared.some(pt => {
        if (!pcb || line.layer === other.layer) return true
        const via = viaAt(pt)
        if (via) viaIds.add(via.id)
        return Boolean(via)
      })
      if (ok) { found.add(other.id); queue.push(other) }
    }
    if (pcb) for (const pt of line.points) { const via = viaAt(pt); if (via) viaIds.add(via.id) }
    if (pcb && throughPins) {
      const padsHit = pads.filter(({ pin, size: [w, h] }) => line.points.some(pt => Math.abs(pt[0] - pin.x) <= w / 2 && Math.abs(pt[1] - pin.y) <= h / 2))
      for (const other of lines) if (!found.has(other.id) && padsHit.some(({ pin, size: [w, h] }) => other.points.some(pt => Math.abs(pt[0] - pin.x) <= w / 2 && Math.abs(pt[1] - pin.y) <= h / 2))) {
        found.add(other.id)
        queue.push(other)
      }
    }
  }
  return [...found, ...viaIds]
}

export function netLines(design, startId) {
  if (design.kind === 'pcb') {
    const start = design.tracks.find(t => t.id === startId)
    const ids = new Set(connectedLines(design, startId, { throughPins: true }))
    if (start?.net) for (const t of design.tracks) if (t.net === start.net) ids.add(t.id)
    return [...ids]
  }
  const ids = new Set(connectedLines(design, startId, { throughPins: true }))
  const names = new Set()
  let grew = true
  while (grew) {
    grew = false
    for (const label of design.labels || []) {
      if (ids.has(label.id)) continue
      const onWire = design.wires.some(w => ids.has(w.id) && segsOf(w.points).some(([a, b]) => segmentDistance([label.x, label.y], a, b) < EPS))
      if (onWire || names.has(label.name)) {
        ids.add(label.id)
        names.add(label.name)
        grew = true
        const seed = design.wires.find(w => !ids.has(w.id) && segsOf(w.points).some(([a, b]) => segmentDistance([label.x, label.y], a, b) < EPS))
        if (seed) for (const id of connectedLines(design, seed.id, { throughPins: true })) ids.add(id)
      }
    }
  }
  return [...ids]
}

export function constrainSegDrag(design, keys, dx, dy, grid) {
  if (keys.size !== 1) return [dx, dy]
  const { id, seg } = parseKey([...keys][0])
  if (seg === null) return [dx, dy]
  const line = linesOf(design).find(item => item.id === id)
  const a = line?.points[seg]
  const b = line?.points[seg + 1]
  if (!a || !b) return [dx, dy]
  const len = Math.hypot(b[0] - a[0], b[1] - a[1])
  if (!len) return [dx, dy]
  const nx = -(b[1] - a[1]) / len
  const ny = (b[0] - a[0]) / len
  const d = dx * nx + dy * ny
  return [snap(d * nx, grid / 4), snap(d * ny, grid / 4)]
}
