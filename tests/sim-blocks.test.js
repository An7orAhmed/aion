import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import * as engine from '../apps/circuit/vendor/sim/engine.js'
import blocks from '../apps/circuit/library/symbols/blocks.js'
import kicadFootprints from '../apps/circuit/library/footprints/kitsim.js'
import basicFootprints from '../apps/circuit/library/footprints/basic.js'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import { readFormula } from '../apps/circuit/shared/sim/formula.js'
import { layoutOf } from '../apps/circuit/shared/sim/displays.js'
import { isChip } from '../apps/circuit/shared/sim/mcu.js'
import { buildNetlist } from '../apps/circuit/shared/sim/netlist.js'
import { resolvePart } from '../apps/circuit/shared/sim/resolve.js'
import { unwrap } from '../apps/circuit/shared/sim/runner.js'
import { KITSIM } from '../apps/circuit/shared/sim/models.js'
import { draw, symbols } from './sim-boards.js'

const read = file => fs.readFileSync(new URL(`../apps/circuit/${file}`, import.meta.url))
engine.initSync({ module: read('vendor/sim/engine_bg.wasm') })
const models = Object.fromEntries(unwrap(engine.libraryInfo()).map(model => [model.name, model]))
const presets = JSON.parse(read('library/sim/presets.json'))
const all = [...JSON.parse(read('library/symbols/kitsim.json')), ...blocks]
const known = { ...symbols, ...Object.fromEntries(all.map(item => [`kitsim:${item.name}`, item])) }
const NEEDS_VALUE = { Resistor: '1k', Capacitor: '1u', Inductor: '1m', Crystal: '16M', Fuse: '1', Potentiometer: '10k', Thermistor: '10k', Rheostat: '10k', Clock: '1k', VoltageSource: '5', CurrentSource: '1m', Battery: '9V', LinearRegulator: '7805', PowerRail: '5V' }

const solve = parts => {
  const built = buildNetlist(draw(parts, known), models, presets)
  assert.deepEqual(built.issues.filter(({ level }) => level !== 'info'), [])
  return unwrap(engine.runOp(JSON.stringify(built.netlist))).nodes
}
const rail = (name, volts, index = 0) => ['kitsim:VoltageSource', `V${name}`, String(volts), index * 50.8, 200, { P: name, N: 'GND' }]

test('every model of the engine has a part in the library', () => {
  const offered = new Set(all.flatMap(({ name }) => KITSIM[name]?.model || (isChip(name) ? name.toLowerCase() : [])))
  const missing = Object.keys(models).filter(name => !offered.has(name) && !['ground', 'power'].includes(name))
  assert.deepEqual(missing, [])
})

test('every part is drawn, has its own pins and footprint, and finds all pins of its model', () => {
  const footprints = new Set([...kicadFootprints.map(({ name }) => `kitsim:${name}`), ...basicFootprints.map(({ name }) => `basic:${name}`)])
  assert.equal(new Set(all.map(({ name }) => name)).size, all.length)
  for (const def of all) {
    assert.ok(def.draw.length, `${def.name} has no drawing`)
    assert.equal(new Set(def.pins.map(({ num }) => num)).size, def.pins.length, def.name)
    assert.equal(new Set(def.pins.map(({ x, y }) => `${x} ${y}`)).size, def.pins.length, def.name)
    if (blocks.includes(def)) {
      assert.ok(!def.footprint || footprints.has(def.footprint), `${def.name} ${def.footprint}`)
      for (const { x, y } of def.pins) assert.ok([x, y].every(value => Math.abs(value / 1.27 - Math.round(value / 1.27)) < 1e-6), `${def.name} is off the grid`)
    }
    const design = emptyDesign('sch')
    const part = addPart(design, def, `kitsim:${def.name}`, { x: 100, y: 100, value: NEEDS_VALUE[def.name] })
    const found = resolvePart(part, pinsOf(design, part), models, presets)
    if (['ground', 'supply'].includes(found.kind)) continue
    assert.equal(found.kind, 'model', `${def.name}: ${found.text || found.kind}`)
    for (const { model, map, loose = [] } of found.units) {
      const open = models[model].ports.filter(port => !map[port]?.length && !loose.includes(port) && !(['vcc', 'vee'].includes(port) && models[model].ports.includes('vee')) && !(model === 'mosfet' && port === 'b'))
      assert.deepEqual(open, [], def.name)
    }
  }
})

test('gates follow their truth tables', () => {
  const tables = { AndGate: '0001', NandGate: '1110', OrGate: '0111', NorGate: '1000', XorGate: '0110', XnorGate: '1001', LogicGate: '0001' }
  for (const [name, table] of Object.entries(tables)) for (const [index, wanted] of [...table].entries()) {
    const nodes = solve([rail('A', index & 2 ? 5 : 0), rail('B', index & 1 ? 5 : 0, 1), [`kitsim:${name}`, 'U1', '', 50, 50, { A: 'A', B: 'B', Y: 'Y' }]])
    assert.equal(nodes.Y > 2.5, wanted === '1', `${name} ${index}`)
  }
  for (const [name, flips] of [['Inverter', true], ['Buffer', false]]) assert.equal(solve([rail('A', 5), [`kitsim:${name}`, 'U1', '', 50, 50, { A: 'A', Y: 'Y' }]]).Y > 2.5, !flips, name)
})

test('a 74HC138 and a CD4011 work pin by pin', () => {
  const pinsFor = (names, nets) => Object.fromEntries(names.split(' ').map(name => [name, nets[name] || name]))
  const decoder = solve([rail('VCC', 5), ['kitsim:74HC138', 'U1', '', 80, 80, pinsFor('A B C G2A G2B G1 Y0 Y1 Y2 Y3 Y4 Y5 Y6 Y7 GND VCC', { A: 'VCC', B: 'GND', C: 'VCC', G2A: 'GND', G2B: 'GND', G1: 'VCC' })]])
  assert.deepEqual(['Y0', 'Y1', 'Y2', 'Y3', 'Y4', 'Y5', 'Y6', 'Y7'].filter(name => decoder[name] < 2.5), ['Y5'])
  const nand = solve([rail('VCC', 5), ['kitsim:CD4011', 'U1', '', 80, 80, { A1: 'VCC', B1: 'VCC', Y1: 'Y1', A3: 'GND', B3: 'VCC', Y3: 'Y3', A2: 'GND', B2: 'GND', A4: 'GND', B4: 'GND', VCC: 'VCC', GND: 'GND' }]])
  assert.ok(nand.Y1 < 0.5 && nand.Y3 > 4)
})

test('a formula source follows its text, in volts and amps', () => {
  const run = value => solve([rail('A', 3), rail('B', 1, 1), ['kitsim:BSource', 'B1', value, 80, 80, { P: 'OUT', N: 'GND', A: 'A', B: 'B' }], ['basic:R', 'R1', '1k', 130, 80, { 1: 'OUT', 2: 'GND' }]]).OUT
  for (const [value, wanted] of [['', 2], ['V(a)^2 + 1', 10], ['V=max(V(a), 4)*2', 8], ['V(a) > 2 ? 5 : 0', 5], ['I=V(a,b)/1k', 2]]) assert.ok(Math.abs(run(value) - wanted) < 1e-3, `${value} gives ${run(value)}`)
})

test('a formula cannot carry code into the simulator', () => {
  for (const text of ['1; end endmodule module x', '$finish', '`include "a"', 'V(a) <+ 3;', 'V(x)', 'foo(1)', 'sin(1,2)', '1 +', '(1', 'V(a', 'constructor', `${'('.repeat(100)}1${')'.repeat(100)}`, `1${'+1'.repeat(400)}`]) assert.ok(readFormula(text).error, text)
  const built = buildNetlist(draw([rail('A', 3), ['kitsim:BSource', 'B1', '$finish', 80, 80, { P: 'O', N: 'GND', A: 'A', B: 'GND' }]], known), models, presets)
  assert.match(built.issues[0].text, /^B1: "\$finish": cannot read/)
})

test('a 4 digit display is four digits that share their segments', () => {
  const built = buildNetlist(draw([rail('ON', 5), ['kitsim:SevenSegment4', 'DS1', '', 80, 80, { B: 'ON', COM2: 'GND' }]], known), models, presets)
  const shown = built.netlist.instances.filter(({ model }) => model === 'seven_segment')
  assert.equal(shown.length, 4)
  assert.equal(new Set(shown.map(({ nodes }) => nodes[1])).size, 1)
  assert.equal(new Set(shown.map(({ nodes }) => nodes[8])).size, 4)
  assert.equal(new Set(shown.map(({ name }) => built.owners[name])).size, 1)
})

const lit = (name, nets) => {
  const built = buildNetlist(draw([rail('ON', 5), [`kitsim:${name}`, 'DS1', '', 150, 100, nets], ['basic:R', 'R1', '220', 20, 20, { 1: 'ON', 2: 'ROW' }]], known), models, presets)
  assert.deepEqual(built.issues, [])
  const wide = Number(/Matrix(\d+)x/.exec(name)[1]) / 8
  const { instances } = built.netlist
  const layout = unwrap(engine.tranStart(JSON.stringify(built.netlist), JSON.stringify({ tstop: 1e-3, tstep: 1e-4, uic: false })))
  const devices = layoutOf(layout, instances, models).filter(({ model }) => model === 'led_matrix')
  const row = engine.tranAdvance(0, 0, true)
  engine.tranStop()
  return { count: devices.length, spots: devices.flatMap(({ outputs }, tile) => Object.entries(outputs).filter(([output, column]) => output.startsWith('glow_') && row[column] > 0.2).map(([output]) => [tile % wide * 8 + Number(output[6]), Math.floor(tile / wide) * 8 + Number(output[5])])) }
}

test('a big LED matrix lights the crossing of its row and column, up to the last corner', () => {
  assert.deepEqual(lit('LEDMatrix16x8', { R3: 'ROW', C12: 'GND' }), { count: 2, spots: [[11, 2]] })
  assert.deepEqual(lit('LEDMatrix32x16', { R16: 'ROW', C1: 'GND' }), { count: 8, spots: [[0, 15]] })
  assert.deepEqual(lit('LEDMatrix80x40', { R40: 'ROW', C80: 'GND' }), { count: 50, spots: [[79, 39]] })
})
