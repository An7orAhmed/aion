import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import kicadFootprints from '../apps/circuit/library/footprints/kitsim.js'
import basicFootprints from '../apps/circuit/library/footprints/basic.js'
import blocks from '../apps/circuit/library/symbols/blocks.js'
import { loadEngine } from '../apps/circuit/server/simulate.js'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import { partShapes } from '../apps/circuit/shared/parts3d.js'
import { controlOf } from '../apps/circuit/shared/sim/sheet.js'
import { buildNetlist } from '../apps/circuit/shared/sim/netlist.js'
import { SOURCES, STORES, createProbe } from '../apps/circuit/shared/sim/probe.js'
import { unwrap } from '../apps/circuit/shared/sim/runner.js'
import { draw, symbols } from './sim-boards.js'

const { engine, models, presets } = loadEngine()
const all = [...JSON.parse(fs.readFileSync(new URL('../apps/circuit/library/symbols/kitsim.json', import.meta.url))), ...blocks]
const known = { ...symbols, ...Object.fromEntries(all.map(item => [`kitsim:${item.name}`, item])) }
const footprints = new Map([...kicadFootprints.map(item => [`kitsim:${item.name}`, item]), ...basicFootprints.map(item => [`basic:${item.name}`, item])])
const VALUES = { Resistor: '1k', Capacitor: '1u', Inductor: '1m', Crystal: '16M', Fuse: '1', Potentiometer: '10k', Thermistor: '10k', Rheostat: '10k', Clock: '1k', VoltageSource: '5', CurrentSource: '1m', Battery: '9V', LinearRegulator: '7805', PowerRail: '5V' }
const GUIDE = fs.readFileSync(new URL('../apps/circuit/agents/new-parts.md', import.meta.url), 'utf8')

test('a model that gives or stores energy is named so, every other model makes heat on the board', () => {
  const wrong = Object.keys(models).filter(name => /source|battery|solar|^clock$|^[cv]c[cv]s$|^power$/.test(name) !== SOURCES.has(name) || /capacitor|inductor|crystal/.test(name) !== STORES.has(name))
  assert.deepEqual(wrong, [], 'add it to SOURCES or STORES in shared/sim/probe.js')
  for (const name of [...SOURCES, ...STORES]) assert.ok(models[name], `${name} is no model`)
})

test('a live value has a kind the sheet and the 3D board can work, with a name and a start', () => {
  for (const { name, params } of Object.values(models)) for (const { name: param, attrs, default: start } of params) {
    if (!attrs.kit_live) continue
    assert.ok(['momentary', 'toggle', 'slider'].includes(attrs.kit_live), `${name}.${param}: ${attrs.kit_live}`)
    assert.ok(attrs.desc, `${name}.${param} has no desc`)
    assert.ok(start >= 0 && start <= (attrs.kit_live === 'slider' ? 100 : 1), `${name}.${param} starts at ${start}`)
    assert.match(GUIDE, new RegExp(attrs.kit_live))
  }
})

test('every library part joins the run pin by pin, its currents reach the pads and its controls stand on the symbol', () => {
  for (const def of all) {
    const nets = Object.fromEntries(def.pins.map(({ num, name }, index) => [name || num, `NET${index}`]))
    const design = draw([[`kitsim:${def.name}`, 'X1', VALUES[def.name] || '', 100, 100, nets]], known)
    const built = buildNetlist(design, models, presets)
    const own = built.netlist.instances.filter(({ name }) => built.owners[name])
    if (!own.length) continue
    const joined = own.flatMap(({ name }) => Object.values(built.links[name]).flat())
    for (const key of joined) assert.ok(pinsOf(design, design.parts[0]).some(pin => pin.key === key), `${def.name} ${key}`)
    assert.ok(joined.length, `${def.name} joins no pin`)
    for (const live of built.live) assert.ok(controlOf(design, live, built.live), `${def.name}.${live.param} has no control`)
  }
})

test('the pads of a footprint carry the numbers of the pins, and its name gives a 3D shape', () => {
  const problems = []
  for (const def of all) {
    const footprint = footprints.get(def.footprint)
    if (!def.footprint || !footprint) continue
    const pads = new Set(footprint.pads.map(({ num }) => String(num)))
    const missing = def.pins.filter(({ num }) => !pads.has(String(num))).map(({ num }) => num)
    if (missing.length) problems.push(`${def.name} on ${def.footprint}: no pad ${missing.join(', ')}`)
    const board = emptyDesign('pcb')
    addPart(board, footprint, def.footprint, { x: 10, y: 10, ref: 'X1' })
    const [{ isPlain }] = partShapes(board)
    if (isPlain) problems.push(`${def.footprint} is a plain box`)
  }
  assert.deepEqual(problems, [])
})

test('the currents of every simulated pin add up to zero inside a part', () => {
  const built = buildNetlist(draw([
    ['kitsim:VoltageSource', 'V1', '5', 20, 40, { P: 'VCC', N: 'GND' }],
    ['basic:R', 'R1', '220', 80, 40, { 1: 'VCC', 2: 'A' }],
    ['basic:LED', 'D1', 'red', 120, 40, { A: 'A', K: 'GND' }]
  ], known), models, presets)
  const layout = unwrap(engine.tranStart(JSON.stringify(built.netlist), JSON.stringify({ tstop: 1e-3, tstep: 1e-6, tmax: 1e-6, uic: true })))
  const row = engine.tranAdvance(1e-3, 100000, true).slice(-(1 + layout.names.length + layout.devices.reduce((sum, { ports, outputs }) => sum + ports.length + outputs.length, 0)))
  engine.tranStop()
  const probe = createProbe(built, layout)
  for (const device of probe.devices) {
    assert.ok(Math.abs(device.ends.reduce((sum, { current }) => sum + row[current], 0)) < 1e-9, device.name)
    assert.equal(probe.wattsOf(row, device) < 0, device.isSource, device.name)
  }
})
