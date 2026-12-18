export const GRID = { sch: 1.27, pcb: 0.25 }
export const LAYERS = ['F.Cu', 'B.Cu']
const EPS = 0.01
const CLEARANCE = 0.2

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

const padRadius = pad => Math.min(pad.w, pad.h) / 2

export function boardState(pcb) {
  const netByPin = new Map(Object.entries(pcb.nets).flatMap(([net, pins]) => pins.map(pin => [pin, net])))
  const pads = pcb.parts.flatMap(part => pinsOf(pcb, part).map(pad => ({ ...pad, net: netByPin.get(pad.key) || '', layers: pad.drill ? LAYERS : [part.side === 'B' ? 'B.Cu' : 'F.Cu'] })))
  const groups = unionFind()
  const points = [
    ...pads.map(pad => ({ key: `pad:${pad.key}`, at: [pad.x, pad.y], layers: pad.layers, reach: padRadius(pad) })),
    ...pcb.vias.map(via => ({ key: via.id, at: [via.x, via.y], layers: LAYERS, reach: via.size / 2 })),
    ...pcb.tracks.flatMap(track => track.points.map(at => ({ key: track.id, at, layers: [track.layer], reach: track.width / 2 })))
  ]
  for (const point of points) {
    for (const track of pcb.tracks) if (point.layers.includes(track.layer) && segmentsOf(track.points).some(([a, b]) => segmentDistance(point.at, a, b) <= point.reach)) groups.join(point.key, track.id)
    for (const other of points) if (point !== other && point.layers.some(layer => other.layers.includes(layer)) && Math.hypot(point.at[0] - other.at[0], point.at[1] - other.at[1]) <= Math.max(point.reach, other.reach)) groups.join(point.key, other.key)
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

export function check(design) {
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
    return issues
  }
  const { pads, ratsnest, groups } = boardState(design)
  for (const line of ratsnest) report('warn', `Unrouted ${line.net}: ${line.from.key} to ${line.to.key}`)
  const netOfGroup = new Map()
  for (const pad of pads.filter(item => item.net)) {
    const root = groups.find(`pad:${pad.key}`)
    const other = netOfGroup.get(root)
    if (other && other !== pad.net) report('error', `Short between ${other} and ${pad.net}`, [pad.ref])
    netOfGroup.set(root, pad.net)
  }
  for (const track of design.tracks) for (const pad of pads) {
    if (!pad.layers.includes(track.layer) || groups.find(track.id) === groups.find(`pad:${pad.key}`)) continue
    if (segmentsOf(track.points).some(([a, b]) => segmentDistance([pad.x, pad.y], a, b) < padRadius(pad) + track.width / 2 + CLEARANCE)) report('error', `Track ${track.id} too close to ${pad.key}`, [track.id])
  }
  return issues
}
