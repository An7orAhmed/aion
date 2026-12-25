import { connect, findPin, newId, pinsOf, round, schematicNets, segmentDistance } from './core.js'
import { partBox } from './edit.js'
import { isPower } from './netclass.js'
import { nearestSheet, sheetBox } from './sheets.js'

const STEP = 1.27
const REACH = 90
const MARGIN = 12
const TURN_COST = 4
const CROSS_COST = 6
const NEAR_COST = 2
const TOUCH = 0.02
const NAME_SIZE = 1.75
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]]

const SUPPLY = /^[+-]?\d+v\d*/i

const isSupply = net => isPower(net) || SUPPLY.test(net)
const isAuto = net => /^(N|NET)\d+$/.test(net || '')
const samePoint = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < TOUCH
const inside = ([x, y], box) => x > box[0] + 0.05 && x < box[2] - 0.05 && y > box[1] + 0.05 && y < box[3] - 0.05
const segmentsOf = wire => wire.points.slice(1).map((point, index) => [wire.points[index], point])
const netsKey = nets => Object.values(nets).map(pins => pins.join(' ')).sort().join('|')

export function localNets(sch) {
  const nets = schematicNets(sch)
  const spots = new Map(sch.parts.flatMap(part => pinsOf(sch, part)).map(pin => [pin.key, pin]))
  const bare = schematicNets({ ...sch, labels: [] })
  const groupOf = new Map(Object.entries(bare).flatMap(([name, pins]) => pins.map(pin => [pin, name])))
  return Object.entries(nets).filter(([name, pins]) => !isSupply(name) && pins.length > 1).map(([name, pins]) => {
    const known = pins.map(key => spots.get(key))
    const near = known.some((pin, index) => known.slice(index + 1).some(other => pin.ref !== other.ref
      && nearestSheet(sch.sheets, pin.x, pin.y) === nearestSheet(sch.sheets, other.x, other.y)
      && Math.abs(pin.x - other.x) + Math.abs(pin.y - other.y) <= REACH))
    const wired = pins.some((key, index) => groupOf.has(key) && pins.slice(index + 1).some(other => groupOf.get(other) === groupOf.get(key)))
    return { name, near, wired }
  }).filter(net => net.near)
}

function cellsOn(wires) {
  const cells = []
  for (const [a, b] of wires.flatMap(segmentsOf)) {
    const count = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / STEP))
    for (let index = 0; index <= count; index++) cells.push([round(a[0] + (b[0] - a[0]) * index / count), round(a[1] + (b[1] - a[1]) * index / count)])
  }
  return cells
}

function touching(sch, pin) {
  const wires = new Set()
  const spots = [[pin.x, pin.y]]
  for (let index = 0; index < spots.length; index++) for (const wire of sch.wires) {
    if (wires.has(wire) || !segmentsOf(wire).some(([a, b]) => segmentDistance(spots[index], a, b) < TOUCH)) continue
    wires.add(wire)
    spots.push(...wire.points)
  }
  return [...wires]
}

function findRoute(sch, from, to) {
  const own = touching(sch, from)
  const goalWires = touching(sch, to)
  const page = sheetBox(nearestSheet(sch.sheets, from.x, from.y))
  const area = [
    Math.max(page[0], Math.min(from.x, to.x) - MARGIN * 2), Math.max(page[1], Math.min(from.y, to.y) - MARGIN * 2),
    Math.min(page[2], Math.max(from.x, to.x) + MARGIN * 2), Math.min(page[3], Math.max(from.y, to.y) + MARGIN * 2)
  ]
  const parts = sch.parts.map(part => partBox(sch, part))
  const boxes = parts.filter(box => box[0] < area[2] && box[2] > area[0] && box[1] < area[3] && box[3] > area[1])
  const pins = sch.parts.flatMap(part => pinsOf(sch, part)).filter(pin => pin.key !== from.key && pin.key !== to.key)
  const inArea = ([a, b]) => Math.max(a[0], b[0]) > area[0] - STEP && Math.min(a[0], b[0]) < area[2] + STEP && Math.max(a[1], b[1]) > area[1] - STEP && Math.min(a[1], b[1]) < area[3] + STEP
  const others = sch.wires.filter(wire => !own.includes(wire) && !goalWires.includes(wire)).flatMap(segmentsOf).filter(inArea)
  const mine = [...own, ...goalWires].flatMap(segmentsOf)
  const cellOf = ([x, y]) => `${Math.round((x - from.x) / STEP)},${Math.round((y - from.y) / STEP)}`
  const goals = new Map([[to.x, to.y], ...cellsOn(goalWires)].map(point => [cellOf(point), point]))
  const isOnGrid = point => samePoint(point, [from.x + Math.round((point[0] - from.x) / STEP) * STEP, from.y + Math.round((point[1] - from.y) / STEP) * STEP])
  if (![...goals.values()].every(isOnGrid)) return null
  const stops = new Set([...pins, ...sch.labels].map(item => [item.x, item.y]).filter(isOnGrid).map(cellOf))
  const starts = [[from.x, from.y], ...cellsOn(own)].filter(isOnGrid)
  const best = new Map()
  const waiting = []
  const enqueue = node => (waiting[node.cost] ||= []).push(node)
  starts.forEach(point => enqueue({ point, dir: -1, cost: 0, before: null }))
  for (let level = 0; level < waiting.length;) {
    const node = waiting[level]?.pop()
    if (!node) {
      level++
      continue
    }
    const cell = cellOf(node.point)
    const key = `${cell},${node.dir}`
    if (best.get(key) < node.cost) continue
    if (goals.has(cell) && node.before) {
      const path = []
      for (let step = node; step; step = step.before) path.unshift(step.point)
      return path.filter((point, index) => {
        const [before, after] = [path[index - 1], path[index + 1]]
        return !before || !after || Math.abs((point[0] - before[0]) * (after[1] - point[1]) - (point[1] - before[1]) * (after[0] - point[0])) > 1e-3
      })
    }
    const crossed = others.filter(([a, b]) => segmentDistance(node.point, a, b) < TOUCH)
    DIRS.forEach(([dx, dy], dir) => {
      if (node.dir >= 0 && dir === (node.dir ^ 1)) return
      if (crossed.length && node.before && dir !== node.dir) return
      const point = [round(node.point[0] + dx * STEP), round(node.point[1] + dy * STEP)]
      if (point[0] < area[0] || point[1] < area[1] || point[0] > area[2] || point[1] > area[3]) return
      const middle = [(node.point[0] + point[0]) / 2, (node.point[1] + point[1]) / 2]
      if (boxes.some(box => inside(point, box) || inside(middle, box))) return
      if (stops.has(cellOf(point)) && !goals.has(cellOf(point))) return
      if (mine.some(([a, b]) => segmentDistance(middle, a, b) < TOUCH)) return
      const met = others.filter(([a, b]) => segmentDistance(point, a, b) < TOUCH)
      if (met.some(([a, b]) => samePoint(a, point) || samePoint(b, point) || Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) < 1e-3)) return
      const isNear = boxes.some(box => inside(point, [box[0] - STEP, box[1] - STEP, box[2] + STEP, box[3] + STEP]))
      const cost = node.cost + 1 + (node.dir >= 0 && dir !== node.dir ? TURN_COST : 0) + met.length * CROSS_COST + (isNear ? NEAR_COST : 0)
      const next = `${cellOf(point)},${dir}`
      if (best.get(next) <= cost) return
      best.set(next, cost)
      enqueue({ point, dir, cost, before: node })
    })
  }
  return null
}

function nameSpot(points) {
  const [a, b] = points.slice(1).map((point, index) => [points[index], point])
    .sort((one, other) => Math.abs(other[1][0] - other[0][0]) - Math.abs(one[1][0] - one[0][0]))[0]
  const half = Math.round((b[0] - a[0]) / STEP / 2) * STEP
  return half ? [round(a[0] + half), a[1]] : a
}

function clearNames(sch, ref) {
  const part = sch.parts.find(item => item.ref === ref)
  const pins = pinsOf(sch, part)
  if (part.refPos || part.valPos || pins.length !== 2 || Math.abs(pins[0].x - pins[1].x) > TOUCH) return
  const right = partBox(sch, part)[2] - part.x
  const beside = text => right + 0.8 + String(text || '').length * NAME_SIZE * 0.305
  part.refPos = [round(beside(part.ref)), -0.6]
  part.valPos = [round(beside(part.value)), 1.6]
}

export function wirePins(sch, fromKey, toKey, name) {
  const [from, to] = [findPin(sch, fromKey), findPin(sch, toKey)]
  const before = schematicNets(sch)
  const netOf = pin => Object.keys(before).find(net => before[net].includes(pin.key))
  const [fromNet, toNet] = [netOf(from), netOf(to)]
  const net = name || [fromNet, toNet].find(item => item && !isAuto(item)) || ''
  const byLabel = () => ({ net: connect(sch, fromKey, toKey, name), wired: false })
  const isFar = Math.abs(from.x - to.x) + Math.abs(from.y - to.y) > REACH
  if (isSupply(net) || isFar || nearestSheet(sch.sheets, from.x, from.y) !== nearestSheet(sch.sheets, to.x, to.y)) return byLabel()
  if (touching(sch, from).some(wire => touching(sch, to).includes(wire))) return name ? byLabel() : { net: fromNet, wired: true }
  const points = findRoute(sch, from, to)
  if (!points) return byLabel()

  const trial = { ...sch, wires: [...sch.wires, { id: newId(sch, 'w'), points }], labels: sch.labels.map(label => ({ ...label })) }
  if (net) for (const label of trial.labels) if ([fromNet, toNet].includes(label.name)) label.name = net
  const merged = [...new Set([from.key, to.key, ...(before[fromNet] || []), ...(before[toNet] || []), ...(net ? before[net] || [] : [])])].sort()
  const wanted = Object.fromEntries(Object.entries(before).filter(([key]) => ![fromNet, toNet, net].includes(key)))
  if (name && !trial.labels.some(label => label.name === name)) {
    const [x, y] = nameSpot(points)
    trial.labels.push({ id: newId(sch, 'l'), name, x, y })
  }
  const after = schematicNets(trial)
  if (netsKey(after) !== netsKey({ ...wanted, merged })) return byLabel()
  sch.wires = trial.wires
  sch.labels = trial.labels
  for (const pin of [from, to]) clearNames(sch, pin.ref)
  return { net: Object.keys(after).find(key => after[key].includes(from.key)), wired: true }
}

export function wireLabels(sch) {
  const start = netsKey(schematicNets(sch))
  const wired = []
  const left = []
  const groupsByWire = () => new Map(Object.entries(schematicNets({ ...sch, labels: [] })).flatMap(([group, pins]) => pins.map(pin => [pin, group])))
  let groupOf = groupsByWire()
  for (const { name } of localNets(sch).filter(net => !net.wired)) {
    const spots = new Map(sch.parts.flatMap(part => pinsOf(sch, part)).map(pin => [pin.key, pin]))
    const pins = (schematicNets(sch)[name] || []).map(key => spots.get(key))
    const pairs = pins.flatMap((pin, index) => pins.slice(index + 1).filter(other => other.ref !== pin.ref).map(other => ({ pin, other, away: Math.abs(pin.x - other.x) + Math.abs(pin.y - other.y) })))
      .filter(({ away }) => away <= REACH).sort((one, other) => one.away - other.away)
    let joined = 0
    for (const { pin, other } of pairs) {
      if (groupOf.has(pin.key) && groupOf.get(pin.key) === groupOf.get(other.key)) continue
      const { wires, labels, parts } = sch
      const trial = { ...sch, wires: [...wires], labels: labels.map(label => ({ ...label })), parts: parts.map(part => ({ ...part })) }
      const count = trial.wires.length
      const done = wirePins(trial, pin.key, other.key)
      if (!done.wired || trial.wires.length === count || netsKey(schematicNets(trial)) !== start) continue
      Object.assign(sch, { wires: trial.wires, labels: trial.labels, parts: trial.parts })
      groupOf = groupsByWire()
      joined++
    }
    ;(joined ? wired : left).push(name)
  }
  dropSpareLabels(sch, wired, start)
  return { wired, left }
}

function dropSpareLabels(sch, nets, wanted) {
  for (const net of nets) {
    const [, ...spare] = sch.labels.filter(label => label.name === net)
    for (const label of spare) {
      const labels = sch.labels.filter(item => item !== label)
      if (netsKey(schematicNets({ ...sch, labels })) === wanted) sch.labels = labels
    }
  }
}
