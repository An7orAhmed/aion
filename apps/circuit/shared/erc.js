import { pinsOf, segmentDistance } from './core.js'
import { isGround, isPower } from './netclass.js'

const TOUCH = 0.02
const OUTPUTS = new Set(['output', 'power_out'])
const voltageOf = name => name.match(/(\d+)V(\d*)/i)?.slice(1).join('.') || ''
const isSupply = name => isPower(name) && !isGround(name)
const isShort = names => {
  const supplies = names.filter(isSupply)
  return names.some(isGround) && supplies.length > 0 || new Set(supplies.map(voltageOf).filter(Boolean)).size > 1
}
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < TOUCH
const onWire = (at, wire) => wire.points.slice(1).some((point, index) => segmentDistance(at, wire.points[index], point) < TOUCH)

function joinedNames(design) {
  const groups = design.wires.map((wire, index) => index)
  const find = index => groups[index] === index ? index : (groups[index] = find(groups[index]))
  design.wires.forEach((wire, index) => {
    for (const end of wire.points) design.wires.forEach((other, position) => {
      if (position !== index && onWire(end, other)) groups[find(index)] = find(position)
    })
  })
  const byGroup = new Map()
  const add = (key, label) => byGroup.set(key, [...(byGroup.get(key) || []), label])
  for (const label of design.labels) {
    const at = [label.x, label.y]
    const index = design.wires.findIndex(wire => onWire(at, wire))
    add(index < 0 ? at.map(value => value.toFixed(1)).join() : find(index), label)
  }
  return [...byGroup.values()].filter(labels => new Set(labels.map(label => label.name)).size > 1)
}

export function electricalIssues(design, nets) {
  const issues = []
  const report = (level, text, ids) => issues.push({ level, text, ids })
  for (const labels of joinedNames(design)) {
    const names = [...new Set(labels.map(label => label.name))].sort()
    const shorted = isShort(names)
    report(shorted ? 'error' : 'warn', `${shorted ? 'Short, supplies joined' : 'Net has two names'}: ${names.join(', ')}`, labels.map(label => label.id))
  }

  const pins = design.parts.flatMap(part => pinsOf(design, part).map(pin => ({ ...pin, part })))
  const byKey = new Map(pins.map(pin => [pin.key, pin]))
  for (const [net, keys] of Object.entries(nets)) {
    const outputs = keys.map(key => byKey.get(key)).filter(pin => pin && OUTPUTS.has(pin.type) && !/^#|^PWR/.test(pin.part.ref))
    const drivers = [...new Map(outputs.map(pin => [pin.part.ref, pin])).values()]
    if (drivers.length > 1) report('warn', `Outputs joined on ${net}: ${drivers.map(pin => pin.key).join(', ')}`, drivers.map(pin => pin.part.id))
  }

  const spots = [...pins.map(pin => [pin.x, pin.y]), ...design.labels.map(label => [label.x, label.y])]
  for (const wire of design.wires) {
    if (design.labels.some(label => onWire([label.x, label.y], wire))) continue
    const isLoose = end => !spots.some(spot => near(spot, end)) && !design.wires.some(other => other !== wire && onWire(end, other))
    const loose = [wire.points[0], wire.points.at(-1)].find(isLoose)
    if (loose) report('warn', `Wire ${wire.id} ends in the air at ${loose.map(value => value.toFixed(1)).join()}`, [wire.id])
  }
  for (const label of design.labels) {
    const at = [label.x, label.y]
    if (!pins.some(pin => near([pin.x, pin.y], at)) && !design.wires.some(wire => onWire(at, wire))) report('warn', `Label ${label.name} touches nothing`, [label.id])
  }
  return issues
}
