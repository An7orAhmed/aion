import { trackCornerRadius, tessellateTrack } from './geometry.js'
import { runMultiAlgorithmDrc } from './drc.js'

export const GRID = { sch: 1.27, pcb: 0.25 }
export const LAYERS = ['F.Cu', 'B.Cu']
const EPS = 0.01
export const JLCPCB = {
  minTrackWidth: 0.127,
  recommendedTrackWidth: 0.2,
  minClearance: 0.127,
  clearance: 0.2,
  minViaDrill: 0.3,
  minViaSize: 0.6,
  minAnnularRing: 0.13,
  minHoleClearance: 0.5,
  minEdgeClearance: 0.3
}
const CLEARANCE = JLCPCB.clearance

export const round = value => Math.round(value * 1000) / 1000
export const snap = (value, grid) => round(Math.round(value / grid) * grid)

export const emptyDesign = kind => kind === 'sch'
  ? { version: 1, kind, parts: [], wires: [], labels: [], texts: [], highlights: [], defs: {} }
  : { version: 1, kind, outline: { x: 0, y: 0, w: 50, h: 40 }, parts: [], tracks: [], vias: [], texts: [], nets: {}, highlights: [], defs: {} }

export const normalize = design => ({ ...emptyDesign(design.kind), ...design })

export function newId(design, prefix) {
  const used = new Set(['parts', 'wires', 'labels', 'tracks', 'vias', 'texts', 'highlights'].flatMap(key => (design[key] || []).map(item => item.id)))
  let index = 1
  while (used.has(`${prefix}${index}`)) index++
  return `${prefix}${index}`
}

export function nextRef(design, prefix) {
  const used = new Set(design.parts.map(part => part.ref))
  let index = 1
  while (used.has(`${prefix}${index}`)) index++
  return `${prefix}${index}`
}

export function transform(part, x, y) {
  let px = part.mirror || part.side === 'B' ? -x : x
  let py = y
  for (let turn = 0; turn < ((part.rot || 0) / 90) % 4; turn++) [px, py] = [-py, px]
  return [round(part.x + px), round(part.y + py)]
}

export function addPart(design, def, partId, { x = 0, y = 0, ref, value, footprint, rot = 0 } = {}) {
  const prefix = def.prefix || 'U'
  const part = { id: newId(design, 'p'), ref: ref || nextRef(design, prefix), x: snap(x, GRID[design.kind]), y: snap(y, GRID[design.kind]), rot }
  if (design.kind === 'sch') Object.assign(part, { part: partId, value: value || def.name, footprint: footprint ?? def.footprint ?? '' })
  else Object.assign(part, { footprint: partId, value: value || '', side: 'F' })
  design.parts.push(part)
  design.defs[partId] = def
  return part
}

export const defOf = (design, part) => design.defs[design.kind === 'sch' ? part.part : part.footprint]

export const pinsOf = (design, part) => (defOf(design, part)?.[design.kind === 'sch' ? 'pins' : 'pads'] || []).map(pin => {
  const [x, y] = transform(part, pin.x, pin.y)
  return { ...pin, x, y, ref: part.ref, key: `${part.ref}.${pin.num}` }
})

export function findPin(design, text) {
  const dot = text.indexOf('.')
  const part = design.parts.find(item => item.ref === text.slice(0, dot))
  if (!part) throw new Error(`No part ${text.slice(0, dot)}`)
  const name = text.slice(dot + 1)
  const pins = pinsOf(design, part)
  const pin = pins.find(item => String(item.num) === name) || pins.find(item => item.name === name)
  if (!pin) throw new Error(`No pin ${text}. Pins: ${pins.map(item => `${item.num}(${item.name})`).join(' ')}`)
  return pin
}

export function segmentDistance([px, py], [ax, ay], [bx, by]) {
  const length = (bx - ax) ** 2 + (by - ay) ** 2
  const ratio = length ? Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length)) : 0
  return Math.hypot(px - ax - ratio * (bx - ax), py - ay - ratio * (by - ay))
}

const orient = ([ax, ay], [bx, by], [cx, cy]) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)

const onSegment = ([px, py], [ax, ay], [bx, by]) =>
  px >= Math.min(ax, bx) - 1e-9 && px <= Math.max(ax, bx) + 1e-9 &&
  py >= Math.min(ay, by) - 1e-9 && py <= Math.max(ay, by) + 1e-9

export function segmentsIntersect(a, b, c, d) {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) return true
  if (Math.abs(o1) < 1e-9 && onSegment(c, a, b)) return true
  if (Math.abs(o2) < 1e-9 && onSegment(d, a, b)) return true
  if (Math.abs(o3) < 1e-9 && onSegment(a, c, d)) return true
  if (Math.abs(o4) < 1e-9 && onSegment(b, c, d)) return true
  return false
}

export function segSegDistance(a, b, c, d) {
  if (segmentsIntersect(a, b, c, d)) return 0
  return Math.min(
    segmentDistance(a, c, d),
    segmentDistance(b, c, d),
    segmentDistance(c, a, b),
    segmentDistance(d, a, b)
  )
}

export function padDimensions(part, pad) {
  const rot = (((part?.rot || 0) % 180) + 180) % 180
  return rot === 90 ? [pad.h, pad.w] : [pad.w, pad.h]
}

export function pointToPadDistance([px, py], pad) {
  const rw = pad.rw ?? pad.w
  const rh = pad.rh ?? pad.h
  const shape = pad.shape || (rw === rh ? 'circle' : 'oval')
  if (shape === 'circle') return Math.max(0, Math.hypot(px - pad.x, py - pad.y) - Math.min(rw, rh) / 2)
  if (shape === 'rect') {
    const dx = Math.max(0, Math.abs(px - pad.x) - rw / 2)
    const dy = Math.max(0, Math.abs(py - pad.y) - rh / 2)
    return Math.hypot(dx, dy)
  }
  const r = Math.min(rw, rh) / 2
  const dx = Math.max(0, Math.abs(px - pad.x) - (rw / 2 - r))
  const dy = Math.max(0, Math.abs(py - pad.y) - (rh / 2 - r))
  return Math.max(0, Math.hypot(dx, dy) - r)
}

export function segmentToPadDistance(a, b, pad) {
  const rw = pad.rw ?? pad.w
  const rh = pad.rh ?? pad.h
  const shape = pad.shape || (rw === rh ? 'circle' : 'oval')
  if (shape === 'circle') return Math.max(0, segmentDistance([pad.x, pad.y], a, b) - Math.min(rw, rh) / 2)
  if (shape === 'rect') {
    const x0 = pad.x - rw / 2, x1 = pad.x + rw / 2
    const y0 = pad.y - rh / 2, y1 = pad.y + rh / 2
    if (a[0] >= x0 && a[0] <= x1 && a[1] >= y0 && a[1] <= y1) return 0
    if (b[0] >= x0 && b[0] <= x1 && b[1] >= y0 && b[1] <= y1) return 0
    const tl = [x0, y0], tr = [x1, y0], br = [x1, y1], bl = [x0, y1]
    return Math.min(
      segSegDistance(a, b, tl, tr),
      segSegDistance(a, b, tr, br),
      segSegDistance(a, b, br, bl),
      segSegDistance(a, b, bl, tl)
    )
  }
  const r = Math.min(rw, rh) / 2
  const hx = Math.max(0, rw / 2 - r)
  const hy = Math.max(0, rh / 2 - r)
  const s1 = [pad.x - hx, pad.y - hy]
  const s2 = [pad.x + hx, pad.y + hy]
  return Math.max(0, segSegDistance(a, b, s1, s2) - r)
}

const segmentsOf = points => points.slice(1).map((point, index) => [points[index], point])

function unionFind() {
  const parent = new Map()
  const find = key => {
    if (!parent.has(key)) parent.set(key, key)
    while (parent.get(key) !== key) {
      parent.set(key, parent.get(parent.get(key)))
      key = parent.get(key)
    }
    return key
  }
  return { find, join: (a, b) => parent.set(find(a), find(b)) }
}

export function schematicNets(design) {
  const groups = unionFind()
  const nodes = []
  const node = (key, x, y, extra = {}) => nodes.push({ key, x, y, ...extra })
  for (const part of design.parts) for (const pin of pinsOf(design, part)) node(`pin:${pin.key}`, pin.x, pin.y, { pin: pin.key, type: pin.type })
  for (const label of design.labels) {
    node(`label:${label.id}`, label.x, label.y, { label: label.name })
    groups.join(`label:${label.id}`, `name:${label.name}`)
  }
  for (const wire of design.wires) wire.points.forEach(([x, y], index) => {
    node(`${wire.id}:${index}`, x, y)
    if (index) groups.join(`${wire.id}:${index}`, `${wire.id}:${index - 1}`)
  })
  for (const item of nodes) {
    for (const other of nodes) if (item !== other && Math.abs(item.x - other.x) < EPS && Math.abs(item.y - other.y) < EPS) groups.join(item.key, other.key)
    for (const wire of design.wires) for (const [index, [a, b]] of segmentsOf(wire.points).entries()) if (segmentDistance([item.x, item.y], a, b) < EPS) groups.join(item.key, `${wire.id}:${index}`)
  }
  const found = new Map()
  for (const item of nodes) {
    const root = groups.find(item.key)
    if (!found.has(root)) found.set(root, { pins: [], labels: [] })
    if (item.pin) found.get(root).pins.push(item.pin)
    if (item.label) found.get(root).labels.push(item.label)
  }
  const nets = {}
  let index = 1
  for (const net of found.values()) {
    if (!net.pins.length || (net.pins.length < 2 && !net.labels.length)) continue
    const name = [...new Set(net.labels)].sort()[0] || `N${index++}`
    nets[name] = [...new Set([...(nets[name] || []), ...net.pins])].sort()
  }
  return nets
}

export function connect(design, from, to, name) {
  const pins = [findPin(design, from), findPin(design, to)]
  const nets = schematicNets(design)
  const netOf = pin => Object.keys(nets).find(net => nets[net].includes(pin.key))
  const named = pins.map(netOf).find(net => net && !/^N\d+$/.test(net))
  let taken = 1
  while (nets[`NET${taken}`] || design.labels.some(label => label.name === `NET${taken}`)) taken++
  const net = name || named || `NET${taken}`
  for (const pin of pins) {
    if (design.labels.some(label => label.name === net && Math.abs(label.x - pin.x) < EPS && Math.abs(label.y - pin.y) < EPS)) continue
    const previous = netOf(pin)
    for (const label of design.labels) if (previous && label.name === previous) label.name = net
    design.labels.push({ id: newId(design, 'l'), name: net, x: pin.x, y: pin.y })
  }
  return net
}

export function removeItems(design, ids) {
  const drop = new Set(ids)
  for (const key of ['parts', 'wires', 'labels', 'tracks', 'vias', 'texts', 'highlights']) if (design[key]) design[key] = design[key].filter(item => !drop.has(item.id) && !drop.has(item.ref))
}

export function syncBoard(sch, pcb, footprintDef) {
  const wanted = sch.parts.filter(part => part.footprint)
  const refs = new Set(wanted.map(part => part.ref))
  pcb.parts = pcb.parts.filter(part => !part.synced || refs.has(part.ref))
  let added = 0
  for (const part of wanted) {
    const def = footprintDef(part.footprint)
    if (!def) continue
    const existing = pcb.parts.find(item => item.ref === part.ref)
    if (existing) Object.assign(existing, { footprint: part.footprint, value: part.value, synced: true })
    else {
      const slot = pcb.parts.length
      addPart(pcb, def, part.footprint, { ref: part.ref, value: part.value, x: pcb.outline.x + 8 + (slot % 4) * 12, y: pcb.outline.y + 8 + Math.floor(slot / 4) * 12 }).synced = true
      added++
    }
    pcb.defs[part.footprint] = def
  }
  pcb.nets = schematicNets(sch)
  return { added, missing: sch.parts.filter(part => !part.footprint || !footprintDef(part.footprint)).map(part => part.ref) }
}

function padToPadDistance(a, b) {
  const dx = Math.max(0, Math.abs(a.x - b.x) - ((a.rw ?? a.w) + (b.rw ?? b.w)) / 2)
  const dy = Math.max(0, Math.abs(a.y - b.y) - ((a.rh ?? a.h) + (b.rh ?? b.h)) / 2)
  return Math.hypot(dx, dy)
}

export function boardState(pcb) {
  const netByPin = new Map(Object.entries(pcb.nets).flatMap(([net, pins]) => pins.map(pin => [pin, net])))
  const pads = pcb.parts.flatMap(part => pinsOf(pcb, part).map(pad => {
    const [rw, rh] = padDimensions(part, pad)
    return { ...pad, rw, rh, net: netByPin.get(pad.key) || '', layers: pad.drill ? LAYERS : [part.side === 'B' ? 'B.Cu' : 'F.Cu'] }
  }))
  const groups = unionFind()
  const tracks = pcb.tracks || []
  const vias = pcb.vias || []
  const trackSegs = tracks.map(track => segmentsOf(tessellateTrack(track.points || [], trackCornerRadius(track), 0.025)))

  for (let i = 0; i < tracks.length; i++) {
    const t1 = tracks[i], segs1 = trackSegs[i]
    for (let j = i + 1; j < tracks.length; j++) {
      const t2 = tracks[j]
      if (t1.layer !== t2.layer) continue
      const reach = (t1.width + t2.width) / 2 + EPS
      const segs2 = trackSegs[j]
      let hit = false
      for (const [a, b] of segs1) {
        for (const [c, d] of segs2) {
          if (segSegDistance(a, b, c, d) <= reach) { hit = true; break }
        }
        if (hit) break
      }
      if (hit) groups.join(t1.id, t2.id)
    }
    for (const pad of pads) {
      if (!pad.layers.includes(t1.layer)) continue
      const reach = t1.width / 2 + EPS
      if (segs1.some(([a, b]) => segmentToPadDistance(a, b, pad) <= reach)) groups.join(`pad:${pad.key}`, t1.id)
    }
    for (const via of vias) {
      const reach = via.size / 2 + t1.width / 2 + EPS
      if (segs1.some(([a, b]) => segmentDistance([via.x, via.y], a, b) <= reach)) groups.join(via.id, t1.id)
    }
  }
  for (let i = 0; i < vias.length; i++) {
    const v1 = vias[i]
    for (let j = i + 1; j < vias.length; j++) {
      const v2 = vias[j]
      if (Math.hypot(v1.x - v2.x, v1.y - v2.y) <= (v1.size + v2.size) / 2 + EPS) groups.join(v1.id, v2.id)
    }
    for (const pad of pads) {
      if (pointToPadDistance([v1.x, v1.y], pad) <= v1.size / 2 + EPS) groups.join(v1.id, `pad:${pad.key}`)
    }
  }
  for (let i = 0; i < pads.length; i++) {
    const p1 = pads[i]
    for (let j = i + 1; j < pads.length; j++) {
      const p2 = pads[j]
      if (p1.ref === p2.ref || !p1.layers.some(layer => p2.layers.includes(layer))) continue
      if (padToPadDistance(p1, p2) <= EPS) groups.join(`pad:${p1.key}`, `pad:${p2.key}`)
    }
  }

  const ratsnest = []
  for (const [net, keys] of Object.entries(pcb.nets)) {
    const members = pads.filter(pad => keys.includes(pad.key))
    const joined = members.slice(0, 1)
    for (const pad of members.slice(1)) {
      if (!joined.some(other => groups.find(`pad:${other.key}`) === groups.find(`pad:${pad.key}`))) {
        const near = joined.reduce((best, other) => Math.hypot(other.x - pad.x, other.y - pad.y) < Math.hypot(best.x - pad.x, best.y - pad.y) ? other : best)
        ratsnest.push({ net, from: near, to: pad })
      }
      joined.push(pad)
    }
  }
  return { pads, ratsnest, groups }
}

export function verifyBoard(design, options = {}) {
  const issues = []
  const report = (level, text, ids = []) => issues.push({ level, text, ids })
  const refs = design.parts.map(part => part.ref)
  for (const ref of new Set(refs.filter((ref, index) => refs.indexOf(ref) !== index))) report('error', `Duplicate ${ref}`, [ref])
  for (const part of design.parts) if (!defOf(design, part)) report('error', `${part.ref} has no part data`, [part.id])
  if (design.kind === 'sch') {
    const connected = new Set(Object.values(schematicNets(design)).flat())
    for (const part of design.parts) {
      if (!part.footprint) report('warn', `${part.ref} has no footprint`, [part.id])
      const open = pinsOf(design, part).filter(pin => !connected.has(pin.key) && pin.type !== 'no_connect')
      if (open.length) report('warn', `${part.ref} open pins: ${open.map(pin => pin.num).join(', ')}`, [part.id])
    }
    return { issues, summary: { passes: 1, algorithms: ['schematic-erc'], shorts: 0, errors: issues.filter(i => i.level === 'error').length, warnings: issues.filter(i => i.level === 'warn').length, clean: issues.length === 0 } }
  }
  const state = boardState(design)
  const drc = runMultiAlgorithmDrc(design, {
    ...state,
    JLCPCB,
    round,
    segmentDistance,
    segSegDistance,
    pointToPadDistance,
    segmentToPadDistance
  }, options)
  return {
    issues: [...issues, ...drc.issues],
    summary: {
      ...drc.summary,
      errors: issues.filter(i => i.level === 'error').length + drc.summary.errors,
      warnings: issues.filter(i => i.level === 'warn').length + drc.summary.warnings,
      clean: issues.length === 0 && drc.summary.clean
    }
  }
}

export function check(design, options = {}) {
  return verifyBoard(design, options).issues
}
