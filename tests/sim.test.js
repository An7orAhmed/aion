import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import * as engine from '../apps/circuit/vendor/sim/engine.js'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import { buildNetlist, spanFor } from '../apps/circuit/shared/sim/netlist.js'
import { createRunner, thinRows, unwrap } from '../apps/circuit/shared/sim/runner.js'
import { measureDesign } from '../apps/circuit/shared/sim/measure.js'
import { setSim } from '../apps/circuit/shared/sim/resolve.js'
import { formatValue, parseValue, parseWave, voltageOf } from '../apps/circuit/shared/sim/value.js'
import { ruleOf } from '../apps/circuit/shared/sim/models.js'
import { builtHash, sourceHash } from '../native/sim/build.mjs'
import basic from '../apps/circuit/library/symbols/basic.js'

const read = file => fs.readFileSync(new URL(`../apps/circuit/${file}`, import.meta.url))
engine.initSync({ module: read('vendor/sim/engine_bg.wasm') })
const models = Object.fromEntries(unwrap(engine.libraryInfo()).map(model => [model.name, model]))
const presets = JSON.parse(read('library/sim/presets.json'))
const kitsim = JSON.parse(read('library/symbols/kitsim.json'))
const symbolOf = id => id.startsWith('basic:') ? basic.find(({ name }) => `basic:${name}` === id) : kitsim.find(({ name }) => `kitsim:${name}` === id)

function circuit(parts) {
  const design = emptyDesign('sch')
  parts.forEach(([id, ref, value, nets, def = symbolOf(id)], index) => {
    const part = addPart(design, def, id, { x: index * 50.8, y: 25.4, ref, value })
    for (const pin of pinsOf(design, part)) if (nets[pin.name]) design.labels.push({ id: `l${design.labels.length}`, name: nets[pin.name], x: pin.x, y: pin.y })
  })
  return design
}
const build = parts => buildNetlist(circuit(parts), models, presets)
const levels = (built, level) => built.issues.filter(issue => issue.level === level).map(({ text }) => text)
const settle = parts => {
  const built = build(parts)
  assert.deepEqual(levels(built, 'error'), [])
  return unwrap(engine.runOp(JSON.stringify(built.netlist)))
}
const near = (value, wanted, off) => assert.ok(Math.abs(value - wanted) <= off, `${value} is not ${wanted} ± ${off}`)
const source = (value = '5', net = 'IN') => ['kitsim:VoltageSource', 'V1', value, { P: net, N: 'GND' }]

test('the shipped engine is built from the source in the repo', () => assert.equal(builtHash(), sourceHash()))

test('values are read the way people write them', () => {
  const cases = { '10k': 1e4, '4k7': 4700, '4R7': 4.7, '0R': 0, '100nF/50V': 1e-7, '100NF': 1e-7, '10uF 25V': 1e-5, '1F': 1, '1M': 1e6, '1m': 1e-3, '2.2meg': 2.2e6, '10k 1%': 1e4, '-5': -5, '3V3': 3.3 }
  for (const [text, wanted] of Object.entries(cases)) near(parseValue(text), wanted, Math.abs(wanted) * 1e-9)
  for (const text of ['', 'Resistor', 'k10', null, '1.2k3', '10banana']) assert.equal(parseValue(text), null, String(text))
  assert.deepEqual(parseWave('sin(0 5 1k)'), { wave: 1, dc: 0, ampl: 5, freq: 1000, delay: 0 })
  assert.deepEqual([parseWave('sin(0 5 0)'), parseWave('pulse(0 5)'), parseWave('sin(0 a 1k)')], [null, null, null])
  assert.deepEqual(['+5V', '3V3', '+3.3VA', '-12V', 'VDD1', 'VBUS', 'RAIL_24V'].map(voltageOf), [5, 3.3, 3.3, -12, null, null, 24])
  assert.deepEqual([formatValue(3.3, 'V'), formatValue(0.00047, 'A'), formatValue(0, 'V'), formatValue(-12.5, 'V')], ['3.3 V', '470 µA', '0 V', '-12.5 V'])
})

test('a divider, an LED, transistors, a regulator and an op amp give the values of a hand calculation', () => {
  near(settle([source('10'), ['basic:R', 'R1', '1k', { 1: 'IN', 2: 'OUT' }], ['basic:R', 'R2', '3k', { 1: 'OUT', 2: 'GND' }]]).nodes.OUT, 7.5, 1e-6)
  const led = settle([source('5'), ['basic:R', 'R1', '150R', { 1: 'IN', 2: 'A' }], ['basic:LED', 'D1', 'red', { A: 'A', K: 'GND' }]])
  near(led.nodes.A, 2, 0.05)
  near(led.currents.R1[0], 0.02, 0.001)
  const on = settle([source('5'), ['basic:R', 'R1', '1k', { 1: 'IN', 2: 'D' }], ['basic:NMOS', 'Q1', '2N7000', { G: 'IN', D: 'D', S: 'GND' }]])
  assert.ok(on.nodes.D < 0.1)
  const high = settle([source('5'), ['basic:R', 'R1', '1k', { 1: 'D', 2: 'GND' }], ['basic:PMOS', 'Q1', 'BSS84', { G: 'GND', D: 'D', S: 'IN' }]])
  assert.ok(high.nodes.D > 4.9)
  const pnp = settle([source('5'), ['basic:R', 'R1', '10k', { 1: 'B', 2: 'GND' }], ['basic:R', 'R2', '1k', { 1: 'C', 2: 'GND' }], ['basic:PNP', 'Q1', '2N3906', { B: 'B', C: 'C', E: 'IN' }]])
  assert.ok(pnp.nodes.C > 4.7)
  near(settle([source('9'), ['basic:REG', 'U1', 'AMS1117-3.3', { IN: 'IN', OUT: 'OUT', GND: 'GND' }], ['basic:R', 'R1', '1k', { 1: 'OUT', 2: 'GND' }]]).nodes.OUT, 3.3, 0.02)
  const follower = settle([source('2'), ['kitsim:PowerRail', 'PWR1', '12V', { P: 'RAIL' }], ['basic:OPAMP', 'U1', 'LM358', { 'IN+': 'IN', 'IN-': 'OUT', OUT: 'OUT' }], ['basic:R', 'R1', '10k', { 1: 'OUT', 2: 'GND' }]])
  near(follower.nodes.OUT, 2, 0.01)
})

test('a power symbol feeds its net once, next to a real source it stays quiet', () => {
  const rail = ref => ['basic:VCC', ref, '', { VCC: '+5V' }]
  const load = ['basic:R', 'R1', '1k', { 1: '+5V', 2: 'GND' }]
  near(settle([rail('PWR1'), rail('PWR2'), load]).nodes['+5V'], 5, 1e-6)
  const both = build([rail('PWR1'), source('4', '+5V'), load])
  assert.equal(both.netlist.instances.filter(({ model }) => model === 'vsource').length, 1)
  assert.match(levels(build([['basic:VCC', 'PWR1', '', { VCC: 'VCC' }], load]), 'warn').join(), /PWR1: needs its voltage/)
  assert.match(levels(build([['basic:VCC', 'PWR1', '5V', { VCC: 'X' }], ['basic:VCC', 'PWR2', '9V', { VCC: 'X' }], load]), 'error').join(), /two voltages/)
})

test('nothing is guessed in silence: bad values, unknown parts, double refs and a missing ground are named', () => {
  const r = (value, ref = 'R1') => ['basic:R', ref, value, { 1: 'IN', 2: 'GND' }]
  assert.match(levels(build([source(), r('abc')]), 'error').join(), /R1: cannot read "abc"/)
  assert.match(levels(build([source(), r('-5')]), 'error').join(), /below 0/)
  assert.match(levels(build([source('hello'), r('1k')]), 'error').join(), /V1: cannot read "hello"/)
  assert.match(levels(build([source(), r('1k'), r('2k')]), 'error').join(), /R1 is used twice/)
  assert.match(levels(build([source(), r('1k'), ['custom:BOX', 'U9', 'X', { 1: 'IN' }, symbolOf('basic:R')]]), 'warn').join(), /no model: U9/)
  assert.match(levels(build([source(), r('1k'), ['basic:NMOS', 'Q1', 'AO9999', { G: 'IN', D: 'IN', S: 'GND' }]]), 'info').join(), /Q1: AO9999, uses 2N7000/)
  assert.match(levels(build([['kitsim:VoltageSource', 'V1', '5', { P: 'IN', N: 'B' }], ['basic:R', 'R1', '1k', { 1: 'IN', 2: 'B' }]]), 'error').join(), /No ground/)
  assert.match(levels(build([['kitsim:VoltageSource', 'V1', '5', { P: 'GND', N: 'GND' }], r('1k')]), 'error').join(), /shorted/)
  assert.deepEqual(levels(build([]), 'error'), ['Nothing to simulate'])
  const named = (id, value, pins) => build([source(), r('1k'), [id, 'U1', value, pins, symbolOf(id)]])
  const reg = value => named('basic:REG', value, { IN: 'IN', OUT: 'OUT', GND: 'GND' }).netlist.instances.find(({ name }) => name === 'U1')?.params.vout
  assert.deepEqual(['ME6211C33M5', 'XC6206P332MR', 'AMS1117-3.3', 'HT7350', 'LM1117-1.8V'].map(value => Number(reg(value))), [3.3, 3.3, 3.3, 5, 1.8])
  assert.match(levels(named('basic:REG', 'MYSTERY', { IN: 'IN', OUT: 'OUT', GND: 'GND' }), 'warn').join(), /U1: left out, output voltage of MYSTERY/)
  assert.equal(named('basic:LED', 'BLUE STATUS', { A: 'IN', K: 'GND' }).netlist.instances.at(-1).params.vf, '3.2')
  assert.deepEqual(named('basic:L', '0R tune', { 1: 'IN', 2: 'B' }).netlist.instances.at(-1), { name: 'U1', model: 'resistor', nodes: ['IN', 'B'], params: { r: 1e-3 } })
  const odd = build([source(), ['basic:R', '<img src=x>', '1k', { 1: 'IN', 2: 'GND' }], ['basic:C', 'C1', 'DNP', { 1: 'IN', 2: 'GND' }]])
  assert.deepEqual(odd.netlist.instances.map(({ name }) => name), ['V1', '<img src=x>'])
})

test('every KitSim and basic symbol has a model or a known reason', () => {
  const open = [...kitsim.map(({ name }) => `kitsim:${name}`), ...basic.map(({ name }) => `basic:${name}`)].filter(id => !ruleOf(id, models))
  assert.deepEqual(open.sort(), ['basic:Conn_1x2', 'basic:Conn_1x3', 'basic:Conn_1x4', 'basic:Conn_1x6', 'basic:Conn_1x8', 'kitsim:BSource'])
  for (const symbol of [...kitsim.map(item => [`kitsim:${item.name}`, item]), ...basic.map(item => [`basic:${item.name}`, item])]) {
    const rule = ruleOf(symbol[0], models)
    if (!rule?.model) continue
    const value = { vsource: '5', isource: '1m', battery: '3.7V', linear_regulator: '5V' }[rule.model] ?? '10'
    const nets = Object.fromEntries(symbol[1].pins.map(({ name }, index) => [name, `N${index}`]))
    const built = build([source(), [symbol[0], 'X1', value, nets, symbol[1]], ['kitsim:PowerRail', 'PWR9', '12V', { P: 'RAIL' }]])
    assert.ok(built.netlist.instances.some(({ name }) => name === 'X1'), `${symbol[0]}: ${JSON.stringify(built.issues)}`)
  }
  assert.ok(ruleOf('kicad:MCU_Microchip_DSPIC:dsPIC30F4013', models).isMcu)
  assert.equal(ruleOf('kicad:74xx:74HC595', models).model, 'ic74595')
  assert.equal(ruleOf('kicad:Transistor_FET:AO3401A', models).fixed.type, 1)
})

test('the runner follows the clock, pauses, takes a switch and stops on an error', () => {
  const parts = [source('5'), ['kitsim:SwitchSPST', 'SW1', '', { P: 'IN', N: 'A' }], ['basic:R', 'R1', '1k', { 1: 'A', 2: 'OUT' }], ['basic:C', 'C1', '1u', { 1: 'OUT', 2: 'GND' }]]
  const built = build(parts)
  assert.deepEqual(built.live.map(({ ref, param, kind }) => [ref, param, kind]), [['SW1', 'on', 'toggle']])
  let clock = 0
  let next = null
  const events = []
  const runner = createRunner(engine, { emit: event => events.push(event), now: () => clock, schedule: run => (next = run), cancel: () => (next = null) })
  const wait = ms => {
    for (const end = clock + ms; clock < end && next;) {
      clock += 16
      next()
    }
  }
  const layout = runner.start({ netlist: built.netlist, options: { tstop: 1, endless: true, uic: true, tmax: 2e-5 }, speed: 0.01 })
  const column = 1 + layout.names.indexOf('OUT')
  assert.equal(layout.stride, events[0].rows.length)
  const last = () => events.findLast(({ rows }) => rows?.length).rows
  const stride = events[0].rows.length
  const volts = () => last().at(column - stride)
  wait(400)
  near(volts(), 0, 0.01)
  runner.setParam('SW1', 'on', 1)
  const from = events.at(-1).time
  wait(100)
  near(volts(), 5 * (1 - Math.exp(-(events.at(-1).time - from) / 1e-3)), 0.02)
  near(events.at(-1).time, 0.005, 0.0005)
  runner.pause()
  const count = events.length
  wait(200)
  assert.equal(events.length, count)
  runner.stop()
  assert.throws(() => runner.start({ netlist: { instances: [{ name: 'X', model: 'nope', nodes: ['a'] }] }, options: { tstop: 1 }, speed: 1 }), /nope/)
})

test('long frames are thinned with both ends kept, the span follows the source', () => {
  const rows = Float64Array.from({ length: 2000 }, (_, index) => index)
  const thin = thinRows(rows, 2, 10)
  assert.deepEqual([thin.length, thin[0], thin.at(-1)], [20, 0, 1999])
  assert.equal(spanFor({ instances: [{ model: 'vsource', params: { wave: 1, freq: 1000 } }] }), 0.005)
  assert.equal(spanFor({ instances: [] }), 0.01)
})

const symbol = names => ({ kind: 'symbol', name: 'X', prefix: 'U', pins: names.map((name, index) => ({ num: String(index + 1), name, x: index * 2.54, y: 0 })), draw: [] })
const instanceOf = (built, name) => built.netlist.instances.find(item => item.name === name)
const load = (net, value = '1k', ref = 'RL') => ['basic:R', ref, value, { 1: net, 2: 'GND' }]
const own = (id, ref, value, names) => [id, ref, value, Object.fromEntries(names.filter(Boolean).map(name => [name, name.replace(/[^A-Z0-9]/gi, '') === 'GND' ? 'GND' : `${ref}_${name}`])), symbol(names)]
const modelOf = part => instanceOf(build([source('5'), load('IN'), part]), part[1])

test('own symbols find their model and pins by name', () => {
  const pnp = modelOf(own('custom:PB_PNP_EBC', 'Q4', 'S8550', ['E', 'B', 'C']))
  assert.deepEqual([pnp.model, pnp.params.type, pnp.nodes], ['bjt', 1, ['Q4_C', 'Q4_B', 'Q4_E']])
  assert.equal(modelOf(own('custom:PB_NPN_ECB', 'Q5', 'S8050', ['E', 'C', 'B'])).params.type, 0)
  const fet = own('custom:PB_NMOS_GDS', 'Q9', 'N-MOSFET', ['G', 'D', 'S'])
  assert.equal(modelOf(fet).params.idmax, '0.2')
  const big = circuit([source('5'), load('IN'), fet])
  big.parts.at(-1).footprint = 'custom:TO-220-3'
  assert.equal(instanceOf(buildNetlist(big, models, presets), 'Q9').params.idmax, '110')
  assert.equal(modelOf(own('custom:PB_D', 'D1', 'BA159', ['K', 'A'])).params.n, '2')
  assert.equal(modelOf(own('custom:PB_RELAY', 'K1', '12V 30A', ['A', 'B', 'COM', 'NC', 'NO'])).params.vcoil, '12')
  assert.equal(modelOf(own('custom:PB_NTC', 'RT1', 'NTC 10K', ['1', '2'])).params.r25, 1e4)
  assert.equal(modelOf(own('custom:CELL', 'BT1', '803040 1000MAH', ['+', '-'])).params.dc, 3.7)
  assert.equal(modelOf(own('custom:BATTERY_PADS', 'BT1', 'LiPo 3.8V', ['+', '-'])).params.dc, 3.8)
  assert.equal(modelOf(own('custom:LDO', 'U4', 'ME6217C33M5G', ['V_{IN}', 'V_{SS}', 'CE', 'NC', 'V_{OUT}'])).params.vout, 3.3)
  assert.equal(modelOf(own('custom:BOOST', 'U3', 'TPS61023 5V', ['VIN', 'GND', 'SW', 'FB', 'VOUT'])), undefined)
  for (const part of [own('custom:PB_HOLE', 'H1', 'M3', ['H']), own('custom:PB_HEATSINK_3', 'HS3', 'HEATSINK', ['TAB', 'SCREW'])]) assert.doesNotMatch(build([source(), load('IN'), part]).issues.map(({ text }) => text).join(), /H1|HS3/)
  assert.equal(modelOf(own('basic:R', 'R9', '1K DNP', ['1', '2'])), undefined)
})

test('a USB socket powers its net, never next to another source', () => {
  const socket = ref => ['kicad:Connector:USB_C', ref, 'USB-C', { VBUS: 'VBUS', GND: 'GND' }, symbol(['VBUS', 'CC1', 'GND', 'SHIELD'])]
  near(settle([socket('J1'), socket('J2'), load('VBUS')]).nodes.VBUS, 5, 1e-6)
  const both = build([socket('J1'), source('4', 'VBUS'), load('VBUS')])
  assert.deepEqual(both.netlist.instances.filter(({ model }) => model === 'vsource').map(({ name }) => name), ['V1'])
})

test('a part with several units gives each unit, with the supply pins shared', () => {
  const names = ['OUT', '-', '+', 'GND', '+', '-', 'OUT', 'VCC']
  const nets = ['O1', 'REF', 'IN', 'GND', 'REF', 'IN', 'O2', '+5V']
  const design = circuit([['basic:VCC', 'PWR1', '', { VCC: '+5V' }], source('3'), ['kitsim:VoltageSource', 'V2', '2', { P: 'REF', N: 'GND' }], ['basic:R', 'R1', '10k', { 1: '+5V', 2: 'O1' }], ['basic:R', 'R2', '10k', { 1: '+5V', 2: 'O2' }], ['custom:PB_LM393', 'U5', 'LM393', {}, symbol(names)]])
  for (const [index, pin] of pinsOf(design, design.parts.at(-1)).entries()) design.labels.push({ id: `u${index}`, name: nets[index], x: pin.x, y: pin.y })
  const built = buildNetlist(design, models, presets)
  const { nodes } = unwrap(engine.runOp(JSON.stringify(built.netlist)))
  near(nodes.O1, 5, 0.05)
  assert.ok(nodes.O2 < 0.4, `O2 ${nodes.O2}`)
  const twin = modelOf(['custom:X', 'D5', 'BAT54C', { A1: 'IN', A2: 'GND', K: 'OUT' }, symbol(['A1', 'A2', 'K'])])
  assert.equal(twin, undefined)
  const diodes = build([source('5'), load('OUT'), ['custom:X', 'D5', 'BAT54C', { A1: 'IN', A2: 'GND', K: 'OUT' }, symbol(['A1', 'A2', 'K'])]])
  assert.deepEqual(diodes.netlist.instances.filter(({ model }) => model === 'diode').map(({ name, nodes: at }) => [name, at]), [['D5 A', ['IN', 'OUT']], ['D5 B', ['0', 'OUT']]])
})

test('the settings of a part win over the guess: source, pins, values, wire, left out', () => {
  const run = (part, sim) => {
    const design = circuit([load('IN', '1k', 'R1'), part])
    setSim(design.parts.at(-1), pinsOf(design, design.parts.at(-1)), models, sim)
    return buildNetlist(design, models, presets)
  }
  const plug = ['custom:PB_CONN_BAT', 'J1', 'BAT IN', { MINUS: 'GND', PLUS: 'IN' }, symbol(['MINUS', 'PLUS'])]
  near(unwrap(engine.runOp(JSON.stringify(run(plug, { model: 'vsource', value: '12', pins: { p: '2', n: '1' } }).netlist))).nodes.IN, 12, 1e-6)
  assert.deepEqual(instanceOf(run(plug, { model: 'resistor', params: { r: 47 }, pins: { p: '1', n: '2' } }), 'J1'), { name: 'J1', model: 'resistor', nodes: ['0', 'IN'], params: { r: 47 } })
  assert.equal(instanceOf(run(plug, { model: 'wire' }), 'J1').params.r, 1e-3)
  assert.equal(instanceOf(run(plug, { model: 'none' }), 'J1'), undefined)
  const npn = own('custom:PB_NPN', 'Q1', 'MYSTERY', ['E', 'B', 'C'])
  assert.equal(instanceOf(run(npn, { value: 'BD139' }), 'Q1').params.icmax, '1.5')
  const turned = instanceOf(run(npn, { model: 'bjt', params: { type: 1 } }), 'Q1')
  assert.deepEqual([turned.params.type, turned.params.icmax], [1, presets.find(({ name }) => name === '2N3906').params.icmax])
  const plain = circuit([plug])
  setSim(plain.parts[0], [], models, { model: undefined, value: '', params: {}, pins: {} })
  assert.ok(!('sim' in plain.parts[0]))
})

test('broken or hostile settings in a file are named, never run', () => {
  const cases = [
    ['x', /cannot be read/], [[], /cannot be read/], [{ model: '__proto__' }, /no model/], [{ model: 'constructor' }, /no model/], [{ model: 'ground' }, /no model/], [{ firmware: '/etc/passwd' }, /must be a .hex/], [{ firmware: 7 }, /must be a .hex/], [{ firmware: `${'x'.repeat(500)}.hex` }, /must be a .hex/], [{ model: 7 }, /no model/],
    [{ model: 'resistor', params: { r: 'x' } }, /not a number/], [{ model: 'resistor', params: { r: Infinity } }, /not a number/], [{ model: 'resistor', params: { constructor: 1 } }, /has no value/],
    [{ model: 'vsource', params: { points: 1 } }, /has no value/], [{ model: 'resistor', pins: { p: '99' } }, /no pin 99/], [{ model: 'resistor', pins: { toString: '1' } }, /has no pin/],
    [{ value: 'x'.repeat(200) }, /value cannot be read/], [{ params: { r: 1 } }, /pick a model/]
  ]
  for (const [sim, wanted] of cases) {
    const design = circuit([source(), load('IN')])
    design.parts.at(-1).sim = sim
    assert.match(levels(buildNetlist(design, models, presets), 'error').join(), wanted, JSON.stringify(sim))
    assert.throws(() => setSim(design.parts.at(-1), pinsOf(design, design.parts.at(-1)), models, typeof sim === 'object' && !Array.isArray(sim) ? sim : { model: sim }))
  }
})

test('measuring gives the numbers of a hand calculation', () => {
  const design = circuit([source('sin(0 5 1k)'), load('IN', '100R'), ['kitsim:SwitchSPST', 'SW1', '', { P: 'IN', N: 'SW' }], load('SW', '1k', 'R2')])
  const ask = options => measureDesign(engine, design, models, presets, options)
  const wave = ask({ span: 0.004, from: 0.001, points: 9, settings: { SW1: 1 } })
  near(wave.nets.IN.max, 5, 0.01)
  near(wave.nets.IN.min, -5, 0.01)
  near(wave.nets.IN.average, 0, 0.01)
  near(wave.nets.SW.max, 5, 0.01)
  near(wave.supplyCurrents.V1.max, 0.055, 0.001)
  assert.equal(wave.samples.time.length, 9)
  near(wave.samples.time.at(-1), 0.004, 1e-5)
  const fed = ask({ span: 0.01, nets: ['SW'], feeds: { SW: { wave: 0, dc: 3 } } })
  assert.deepEqual(Object.keys(fed.nets), ['SW'])
  near(fed.nets.SW.end, 3, 1e-6)
  assert.throws(() => ask({ nets: ['NOPE'] }), /No net NOPE, there are: IN, SW/)
  assert.throws(() => ask({ settings: { R2: 1 } }), /R2 has no switch or slider, there are: SW1/)
  assert.match(ask({ feeds: { NOPE: { wave: 0, dc: 3 } } }).issues[0].text, /No net NOPE to feed/)
  assert.match(ask({ feeds: { GND: { wave: 0, dc: 3 } } }).issues[0].text, /is ground/)
  assert.match(ask({ skip: ['R77'] }).issues[0].text, /No part R77/)
  const surge = measureDesign(engine, circuit([source('5'), ['basic:D', 'D1', 'SS34', { A: 'IN', K: 'OUT' }], ['basic:C', 'C1', '100u', { 1: 'OUT', 2: 'GND' }], load('OUT')]), models, presets, { span: 0.01 })
  assert.ok(surge.nets.OUT.max <= 5 && surge.nets.OUT.end > 4.7, JSON.stringify(surge.nets.OUT))
})
