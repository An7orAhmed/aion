import { pinsOf, schematicNets } from '../core.js'
import { isGround } from '../netclass.js'
import { formulaModel } from './formula.js'
import { resolvePart } from './resolve.js'
import { parseValue, voltageOf } from './value.js'

export const GROUND = '0'

const LIVE = new Set(['slider', 'toggle', 'momentary'])
const CLOCKS = new Set(['clock', 'hse'])
const CLOCK_PIN = /osc_?1|osc_?in|clki|^ph0|\bpd0\b/i
const FIRMWARE_SPAN = 1
const NEEDS_ROM = new Set(['esp32', 'esp8266'])
const SOURCES = new Set(['vsource', 'battery', 'linear_regulator'])

const symbolOf = part => String(part.part ?? '').split(':').at(-1)
const liveParams = model => model.params.filter(({ attrs }) => LIVE.has(attrs.kit_live))

function supplyVolts(part, net) {
  const isBlank = !part.value || part.value === symbolOf(part)
  return (isBlank ? null : voltageOf(part.value) ?? parseValue(part.value)) ?? voltageOf(symbolOf(part)) ?? voltageOf(net)
}

export const firmwareChips = (design, models, presets) => design.parts
  .map(part => ({ id: part.id, ref: part.ref, ...resolvePart(part, pinsOf(design, part), models, presets) }))
  .filter(({ isMcu }) => isMcu)
  .map(({ id, ref, firmware, units }) => ({ id, ref, firmware, model: units[0].model }))

export function buildNetlist(design, models, presets, { feeds = {}, skip = [], firmware = {} } = {}) {
  const issues = []
  const note = (level, text, parts = []) => issues.push({ level, text, ids: parts.map(({ id }) => id) })
  const reports = new Map()
  const report = (level, text, part) => {
    const key = `${level} ${text}`
    if (!reports.has(key)) reports.set(key, { level, text, parts: [] })
    reports.get(key).parts.push(part)
  }
  const leftOut = (label, parts, level) => parts.length && note(level, `${label}: ${parts.map(({ ref }) => ref).join(', ')}`, parts)
  const refs = Map.groupBy(design.parts, ({ ref }) => ref)
  for (const parts of refs.values()) if (parts.length > 1) note('error', `${parts[0].ref} is used twice`, parts)
  for (const ref of skip) if (!refs.has(ref)) note('error', `No part ${ref} to leave out`)

  const rows = design.parts.map(part => {
    const pins = pinsOf(design, part)
    return { part, pins, ...(skip.includes(part.ref) ? { kind: 'off' } : resolvePart(part, pins, models, presets)) }
  })
  const nets = schematicNets(design)
  const groundPins = new Set(rows.filter(({ kind }) => kind === 'ground').flatMap(({ pins }) => pins.map(({ key }) => key)))
  const nodeOf = new Map()
  const nodes = {}
  for (const [name, keys] of Object.entries(nets)) {
    const node = name === GROUND || isGround(name) || keys.some(key => groundPins.has(key)) ? GROUND : name
    nodes[name] = node
    for (const key of keys) nodeOf.set(key, node)
  }
  const nodeAt = pins => nodeOf.get(pins.find(({ key }) => nodeOf.has(key))?.key)

  const supplies = new Map()
  for (const { part, kind, pins } of rows) {
    if (kind !== 'supply') continue
    const net = nodeAt(pins)
    if (!net || net === GROUND || Object.hasOwn(feeds, net)) continue
    const volts = supplyVolts(part, net)
    if (volts === null) report('warn', 'needs its voltage as value, like 5V', part)
    else if (supplies.has(net) && supplies.get(net).volts !== volts) report('error', `${net} has two voltages, ${supplies.get(net).volts} V and ${volts} V`, part)
    else supplies.set(net, { volts, part })
  }
  const fixed = [...supplies].map(([net, { volts }]) => [net, volts]).concat(Object.entries(feeds).filter(([, { wave }]) => wave === 0).map(([net, { dc }]) => [net, dc]))
  const levels = fixed.sort(([, a], [, b]) => a - b)
  const rails = { vcc: levels.at(-1)?.[1] > 0 ? levels.at(-1)[0] : undefined, vee: levels[0]?.[1] < 0 ? levels[0][0] : GROUND }

  const instances = []
  const live = []
  const sources = []
  const owners = {}
  const links = {}
  const driven = new Set()
  for (const [net, params] of Object.entries(feeds)) {
    if (!Object.hasOwn(nodes, net)) note('error', `No net ${net} to feed`)
    else if (nodes[net] === GROUND) note('error', `${net} is ground, it cannot be fed`)
    else {
      instances.push({ name: `feed ${net}`, model: 'vsource', nodes: [net, GROUND], params })
      driven.add(net)
    }
  }
  const addUnit = ({ part, isFeed, isMcu, notes }, { name, model: id, map, params, formula, loose = [] }) => {
    const model = models[id]
    if (id === 'mosfet' && !map.b.length) map.b = map.s
    const isSupplied = model.ports.includes('vcc') && model.ports.includes('vee')
    const missing = model.ports.filter(port => !map[port].length && !loose.includes(port) && !(isSupplied && rails[port]))
    if (missing.length) return report('warn', `left out, no pin for ${missing.join(', ')}`, part)
    const spots = model.ports.map(port => map[port].length ? nodeAt(map[port]) ?? `${part.ref}.${map[port][0].num}` : loose.includes(port) ? `${part.ref}.${port}` : rails[port])
    const fed = SOURCES.has(id) ? spots[model.ports.indexOf(id === 'linear_regulator' ? 'out' : 'p')] : null
    if (id === 'vsource') {
      if (spots[0] === spots[1]) return isFeed || report('error', 'source is shorted', part)
      if (isFeed ? driven.has(fed) : Object.hasOwn(feeds, fed)) return report('info', `${fed} already has a source`, part)
    }
    if (isSupplied && !map.vcc.length) notes.push(`supply from ${rails.vcc}`)
    if (fed) driven.add(fed)
    const own = formula && `formula_${sources.length + 1}`
    if (own) sources.push(formulaModel(own, formula))
    instances.push({ name, model: own || id, nodes: spots, params, ...(isMcu && firmware[part.ref] && { firmware: firmware[part.ref] }) })
    if (isMcu && !firmware[part.ref]) report('warn', 'no firmware, its pins stay open', part)
    else if (isMcu && NEEDS_ROM.has(id)) report('info', 'only bare firmware runs, Arduino and ESP-IDF need the chip ROM', part)
    owners[name] = part.id
    links[name] = Object.fromEntries(model.ports.map(port => [port, [...new Set(map[port].map(({ key }) => key))].filter(key => nodeOf.has(key))]))
    const pinSpots = Object.fromEntries(model.ports.filter(port => map[port].length).map(port => [port, [map[port][0].x, map[port][0].y]]))
    for (const param of liveParams(model)) {
      live.push({ ref: name, id: part.id, model: id, pins: pinSpots, param: param.name, kind: param.attrs.kit_live, label: String(param.attrs.desc || param.name), value: Number(params[param.name] ?? param.default ?? 0) })
    }
  }
  const isPlaced = ({ part, pins }) => refs.get(part.ref).length === 1 && pins.some(({ key }) => nodeOf.has(key))
  const placed = rows.filter(isPlaced)
  for (const row of placed) {
    if (row.kind === 'error') report('error', row.text, row.part)
    if (row.kind === 'missing') report('warn', `left out, ${row.text}`, row.part)
  }
  const modelled = placed.filter(({ kind }) => kind === 'model')
  for (const row of [...modelled.filter(({ isFeed }) => !isFeed), ...modelled.filter(({ isFeed }) => isFeed)]) {
    const before = instances.length
    row.notes = [...new Set(row.notes)]
    for (const unit of row.units) addUnit(row, unit)
    if (instances.length > before) for (const text of new Set(row.notes)) report('info', text, row.part)
  }
  for (const { part, pins, units } of modelled.filter(({ isMcu }) => isMcu)) {
    const clock = models[units[0].model].params.find(({ name, kind }) => CLOCKS.has(name) && kind === 'real')
    const chip = clock && instances.find(({ name }) => name === part.ref)
    const inputs = pins.filter(({ name }) => CLOCK_PIN.test(name || '')).map(pin => nodeAt([pin])).filter(Boolean)
    const crystal = chip && instances.find(({ model, nodes: at }) => model === 'crystal' && at.some(node => node !== GROUND && inputs.includes(node)))
    if (!crystal || Object.hasOwn(part.sim?.params || {}, clock.name)) continue
    chip.params = { ...chip.params, [clock.name]: crystal.params.freq }
    report('info', `clock from ${crystal.name}`, part)
  }
  for (const [net, { volts, part }] of supplies) {
    if (!driven.has(net)) instances.push({ name: `supply ${net}`, model: 'vsource', nodes: [net, GROUND], params: { wave: 0, dc: volts } })
    else report('info', `${net} already has a source`, part)
  }
  const ofKind = wanted => placed.filter(({ kind }) => kind === wanted).map(({ part }) => part)
  const alike = parts => Map.groupBy(parts, ({ part, value }) => `${part}\n${value}`).values()
  for (const parts of alike(ofKind('unknown'))) leftOut('Left out, no model', parts, 'warn')
  leftOut('Left out, no model of this chip', ofKind('mcu'), 'warn')
  for (const parts of alike(ofKind('open'))) leftOut('Nothing plugged in', parts, 'info')
  if (!instances.length) note('error', 'Nothing to simulate')
  else if (!instances.some(({ nodes: list }) => list.includes(GROUND))) note('error', 'No ground, add a GND symbol or label')
  else if (!instances.some(({ model }) => /source|battery|clock|solar_cell/.test(model))) note('warn', 'No source, add a VoltageSource or make a plug one')
  for (const { level, text, parts } of reports.values()) note(level, `${parts.map(({ ref }) => ref).join(', ')}: ${text}`, parts)
  const rank = { error: 0, warn: 1, info: 2 }
  issues.sort((a, b) => rank[a.level] - rank[b.level])
  return { netlist: { instances, ...(sources.length && { models: sources }) }, nets: nodes, live, owners, links, rails: [...new Set([...driven, ...supplies.keys()])], issues }
}

export function spanFor({ instances }) {
  if (instances.some(({ firmware }) => firmware)) return FIRMWARE_SPAN
  const periods = instances.flatMap(({ model, params }) => {
    if (model === 'clock') return [1 / (params.freq || 1000)]
    if (params.wave === 1) return [1 / params.freq]
    if (params.wave === 2 && params.period > 0) return [params.period]
    return []
  })
  if (!periods.length) return 0.01
  const wanted = Math.max(...periods) * 4
  return SPANS.find(span => span >= wanted * 0.999) || SPANS.at(-1)
}

export const SPANS = [1e-6, 1e-5, 1e-4, 1e-3, 1e-2, 1e-1, 1, 10].flatMap(decade => [decade, 2 * decade, 5 * decade]).map(span => Number(span.toPrecision(1)))

