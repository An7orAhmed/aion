import assert from 'node:assert/strict'
import test from 'node:test'
import { near } from './home.js'
import { check, emptyDesign } from '../apps/circuit/shared/core.js'
import { boardHeat, copperOhms, surfaceLoss, trackRise } from '../apps/circuit/shared/heat.js'
import { stackupOf } from '../apps/circuit/shared/stackup.js'
import { solveLine, widthFor } from '../apps/circuit/shared/fieldsolver.js'
import { tuneClass } from '../apps/circuit/shared/tune.js'
import { validateBoard } from '../apps/circuit/shared/validate.js'
import { netLengths } from '../apps/circuit/shared/lengths.js'
import { tools } from '../apps/engineering/server/index.js'

const PAD = { name: 'pad', pads: [{ num: '1', x: 0, y: 0, w: 1, h: 1, shape: 'rect' }] }
const CHIP = { name: 'chip', pads: [{ num: '1', x: 0, y: 0, w: 5, h: 5, shape: 'rect' }] }
const ENV = { temps: [-20, 25, 60], air: 'open', humidity: 50, coated: true, psd: 0 }

function boardWith(nets, { layers = 4, w = 80, h = 40, pours = ['In1.Cu', 'In2.Cu'], classes = {}, environment = ENV } = {}) {
  const pcb = { ...emptyDesign('pcb'), layers, classes, environment, outline: { x: 0, y: 0, w, h }, defs: { pad: PAD, chip: CHIP }, nets: { GND: [] } }
  nets.forEach(({ net, width, points, layer = 'F.Cu' }, index) => {
    const [a, b] = [`J${index * 2 + 1}`, `J${index * 2 + 2}`]
    for (const [ref, [x, y]] of [[a, points[0]], [b, points.at(-1)]]) pcb.parts.push({ id: `p${ref}`, ref, footprint: 'pad', x, y, rot: 0, side: 'F', value: '' })
    pcb.nets[net] = [`${a}.1`, `${b}.1`]
    pcb.tracks.push({ id: `t${index + 1}`, net, layer, width, points, radius: 0 })
  })
  pcb.pours = pours.map(layer => ({ id: `pour_${layer}`, layer, net: 'GND', clearance: 0.2, thermalRelief: true, removeIslands: false }))
  return pcb
}
const straight = (net, width, y, length = 40) => ({ net, width, points: [[10, y], [10 + length, y]] })
const only = (out, word) => out.issues.filter(({ text }) => text.includes(word))

const outer = (() => {
  const { gaps: [{ h, er }], layers: [{ t }], mask } = stackupOf({ layers: 4 })
  return { copper: t, below: { h, er, plane: true }, mask }
})()
const right = widthFor(50, outer)

test('impedance passes with the right width and names the width when it is wrong', () => {
  const classes = { fast: { nets: ['RF_*'], impedance: 50, rise: 0.2 } }
  const good = validateBoard(boardWith([straight('RF_A', right, 20)], { classes }))
  assert.deepEqual([good.result, good.issues], ['passed', []])
  assert.ok(good.impedance[0].setups.every(({ ohms }) => Math.abs(ohms - 50) < 1.5))
  assert.equal(good.impedance[0].setups.length, 3)
  const bad = validateBoard(boardWith([straight('RF_A', 0.12, 20)], { classes }))
  assert.equal(bad.result, 'failed')
  near(Number(/use width ([\d.]+)mm/.exec(bad.issues[0].text)[1]), right, 0.03)
})
test('a track without ground under it fails', () => {
  const out = validateBoard(boardWith([straight('RF_A', right, 20)], { pours: [], classes: { fast: { nets: ['RF_*'], impedance: 50 } } }))
  assert.match(only(out, 'Impedance')[0].text, /open return path.*no ground plane/)
})
test('a differential pair is solved together', () => {
  const pair = [0.15, 0.2]
  const { ohms } = solveLine({ ...outer, width: pair[0], pair: pair[1] })
  const nets = [straight('USB_DP', pair[0], 20), straight('USB_DM', pair[0], 20 + pair[0] + pair[1])]
  const run = diff => validateBoard(boardWith(nets.map(item => ({ ...item, points: item.points })), { classes: { usb: { nets: ['USB_*'], diff, skew: 5 } } }))
  const out = run(ohms)
  assert.equal(only(out, 'Impedance').length, 0)
  near(out.impedance[0].setups[1].ohms, ohms, 0.02)
  assert.ok(only(run(ohms * 1.3), 'Impedance').length)
})
test('delay follows length and material, hot is slower, skew is found and tune repairs it', () => {
  const pcb = boardWith([straight('D0', right, 10, 60), straight('D1', right, 28, 40)], { classes: { bus: { nets: ['D*'], skew: 10, match: 0.1 } } })
  const out = validateBoard(pcb)
  const [long, short] = out.timing.map(({ ps }) => ps)
  near(long['25°C'], 60 * solveLine({ ...outer, width: right }).psPerMm, 0.01)
  assert.ok(long['60°C'] > long['25°C'] && long['25°C'] > long['-20°C'])
  near(long['25°C'] - short['25°C'], 20 * solveLine({ ...outer, width: right }).psPerMm, 0.02)
  assert.match(only(out, 'Skew')[0].text, /D0 .*D1/)
  const errors = check(pcb).filter(({ level }) => level === 'error').length
  assert.ok(tuneClass(pcb, 'bus').every(({ ok }) => ok))
  near(netLengths(pcb).get('D1'), netLengths(pcb).get('D0'), 0.002)
  assert.equal(only(validateBoard(pcb), 'Skew').length, 0)
  assert.equal(check(pcb).filter(({ level }) => level === 'error').length, errors)
})
test('clock budget', () => {
  const run = clock => validateBoard(boardWith([straight('SPI_CLK', right, 20)], { classes: { spi: { nets: ['SPI_*'], clock, output: 6, setup: 3 } } }))
  assert.equal(only(run(20), 'Timing').length, 0)
  assert.equal(only(run(120), 'Timing')[0].level, 'error')
})
test('track heating agrees with the engineering tool, copper resistance with the table', () => {
  const width = Number.parseFloat(tools.trace({ amps: 2, rise: 10, copper: 1, inner: false, length: 10 }).width)
  near(trackRise(2, width, 0.035, false), 10, 0.03)
  near(copperOhms(10, 10, 0.035), 0.000493, 0.01)
  near(copperOhms(10, 1, 0.035, 120) / copperOhms(10, 1, 0.035, 20), 1.393, 0.001)
})

const heatOf = (pcb, sources, loss, celsius = 25) => boardHeat({ pcb, pads: [], pours: [], stackup: stackupOf(pcb), sources, celsius, environment: { air: 'open', altitude: 0, wind: 1 }, loss })
const fixed = h => () => ({ top: h, bottom: h })

test('an evenly heated board agrees with the hand calculation and loses all its heat', () => {
  const pcb = boardWith([], { layers: 2, w: 100, h: 50 })
  const out = heatOf(pcb, [{ power: 2, areas: [{ x: 50, y: 25, rw: 100, rh: 50, layer: 'F.Cu' }] }], fixed(10))
  const across = 1.53e-3 / (0.3 * 0.1 * 0.05)
  const [mean, half] = [2 / (2 * 10 * 0.1 * 0.05), 10 * 0.1 * 0.05]
  near(out.max - 25, mean + mean * half * across / (2 + half * across), 0.01)
  near(out.out, out.power, 0.001)
})
test('heat along a copper strip agrees with the fin formula', () => {
  const pcb = boardWith([], { layers: 2, w: 100, h: 10, pours: [] })
  pcb.tracks = ['F.Cu', 'B.Cu'].map((layer, index) => ({ id: `t${index}`, net: 'GND', layer, width: 10, points: [[0, 5], [100, 5]] }))
  const out = heatOf(pcb, ['F.Cu', 'B.Cu'].map(layer => ({ power: 0.25, areas: [{ x: 0.4, y: 5, rw: 0.8, rh: 10, layer }] })), fixed(10))
  const conduct = (390 * 0.07 + 0.8 * 1.53) / 1000 * 0.01
  const m = Math.sqrt(2 * 10 * 0.01 / conduct)
  near(out.max - 25, 0.5 / (conduct * m * Math.tanh(m * 0.1)), 0.04)
})
test('real air: a small board with 1 W gets warm as in practice, height and a closed box make it hotter', () => {
  const pcb = boardWith([], { layers: 2, w: 100, h: 100 })
  const run = environment => boardHeat({ pcb, pads: [], pours: [], stackup: stackupOf(pcb), celsius: 25, environment, sources: [{ power: 1, areas: [{ x: 50, y: 50, rw: 100, rh: 100, layer: 'F.Cu' }] }] }).max
  const open = run({ air: 'open', altitude: 0, wind: 1 })
  assert.ok(open > 30 && open < 35, String(open))
  assert.ok(run({ air: 'open', altitude: 4000, wind: 1 }) > open)
  assert.ok(run({ air: 'sealed', altitude: 0, wind: 1 }) > open + 3)
  assert.ok(run({ air: 'fan', altitude: 0, wind: 3 }) < open)
  assert.ok(surfaceLoss(20, 25, { air: 'open', altitude: 0, wind: 1 }, 100).top > 10)
})
test('chip limits are checked in every temperature, missing numbers are never a pass', () => {
  const pcb = boardWith([straight('A', 0.3, 20)])
  const chip = { id: 'u1', ref: 'U1', footprint: 'chip', x: 30, y: 30, rot: 0, side: 'F', value: '' }
  pcb.parts.push(chip)
  assert.equal(validateBoard(pcb).result, 'not checked')
  chip.heat = { watts: 0.3, rth: 30, max: 150, min: -40 }
  assert.equal(validateBoard(pcb).result, 'passed')
  chip.heat = { watts: 0.3, rth: 30, max: 80, min: 0 }
  const out = validateBoard(pcb)
  assert.deepEqual([out.result, out.issues.map(({ text }) => text.slice(0, 7)).sort()], ['failed', ['Cold U1', 'Heat U1']])
  assert.equal(out.heat.length, 3)
  pcb.environment = undefined
  assert.match(validateBoard(pcb).missing.join(), /No environment/)
})
test('a thin supply track fails on heat and on voltage drop', () => {
  const out = validateBoard(boardWith([straight('5V', 0.2, 20, 60)], { classes: { power: { nets: ['5V'], current: 3, drop: 0.1 } } }))
  assert.ok(only(out, 'Current 5V').length && only(out, 'Drop 5V').length)
  const drop = out.heat[1].rails['5V'].mV
  near(drop, 3 * copperOhms(60, 0.2, 0.035, 45) * 1000, 0.02)
})
test('a bad setup is refused', () => {
  assert.throws(() => validateBoard(boardWith([], { environment: { temps: ['hot'] } })), /temperatures/)
  assert.throws(() => validateBoard({ ...boardWith([]), stackup: { heights: [1] } }), /heights/)
})
