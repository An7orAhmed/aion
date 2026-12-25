import { pinsOf, schematicNets } from './core.js'
import { createIsolation, isGround } from './netclass.js'

const FEEDER = /^(J|P|CN|CON|X|XT|TB|USB|BT|BAT|PS|T|TR|L|FB|F|NT|Q|SW|K|RY)$/i
const DIODE = /^(D|DB|BD|BR|CR)$/i
const CHIP = /^(U|IC|M|MOD)$/i
const BRIDGE = /^(L|FB|R|NT|JP|F)$/i
const CHIP_OUTPUT = /^([+-]|v|.*out|.*gnd|com)/i

const prefixOf = part => /^[a-z]*/i.exec(part.ref)[0]

function feeds(net, { part, pin }) {
  const prefix = prefixOf(part)
  if (pin.type === 'power_in') return false
  if (FEEDER.test(prefix)) return true
  if (DIODE.test(prefix)) return (isGround(net) ? /^(a|-)/i : /^(k|c|\+)/i).test(pin.name || '')
  return CHIP.test(prefix) && pin.type !== 'input' && CHIP_OUTPUT.test(pin.name || '')
}

export function supplyNets(sch, nets = schematicNets(sch)) {
  const pins = new Map(sch.parts.flatMap(part => pinsOf(sch, part).map(pin => [pin.key, { part, pin }])))
  return Object.entries(nets).flatMap(([name, keys]) => {
    const members = keys.map(key => pins.get(key)).filter(Boolean)
    if (!members.some(({ pin }) => pin.type === 'power_in')) return []
    return [{ name, driven: members.some(({ pin }) => pin.type === 'power_out'), feeder: members.find(member => feeds(name, member)) || null }]
  })
}

export function groundGroups(sch, nets = schematicNets(sch)) {
  const groups = Object.keys(nets).filter(isGround).map(name => new Set([name]))
  const netsOf = new Map()
  for (const { 0: name } of groups.map(group => [...group])) for (const key of nets[name]) {
    const ref = key.slice(0, key.indexOf('.'))
    netsOf.set(ref, new Set([...(netsOf.get(ref) || []), name]))
  }
  for (const part of sch.parts) {
    if (!BRIDGE.test(prefixOf(part)) || !(netsOf.get(part.ref)?.size > 1)) continue
    const [first, ...others] = [...new Set([...netsOf.get(part.ref)].map(name => groups.find(group => group.has(name))))]
    for (const other of others) {
      for (const name of other) first.add(name)
      groups.splice(groups.indexOf(other), 1)
    }
  }
  return groups.map(group => [...group]).sort((one, other) => size(nets, other) - size(nets, one))
}

const size = (nets, names) => names.reduce((sum, name) => sum + nets[name].length, 0)

export function supplyHints(sch, nets = schematicNets(sch)) {
  const hints = supplyNets(sch, nets).filter(({ driven, feeder }) => !driven && !feeder).map(({ name }) => `${name} has no source: no connector, regulator or isolated converter feeds it`)
  const isolationOf = createIsolation(sch)
  const groups = groundGroups(sch, nets)
  groups.forEach((group, index) => {
    const near = groups.slice(0, index).find(other => !isolationOf(group[0], other[0]))
    if (near) hints.push(`${group[0]} and ${near[0]} are separate grounds with no isolation gap, use class --isolation and give each side its own --side`)
  })
  return hints
}
