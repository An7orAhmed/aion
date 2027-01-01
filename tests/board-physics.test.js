import assert from 'node:assert/strict'
import test from 'node:test'
import { copperNet } from '../apps/circuit/shared/physics/copper.js'
import { fieldAt } from '../apps/circuit/shared/physics/magnet.js'
import { createBoardModel } from '../apps/circuit/shared/physics/board.js'
import { boardPads, emptyDesign, normalize } from '../apps/circuit/shared/core.js'
import { copperOhms, viaOhms } from '../apps/circuit/shared/heat.js'
import { computeAllPours } from '../apps/circuit/shared/pour.js'
import { stackupOf } from '../apps/circuit/shared/stackup.js'
import { harmonicsOf } from '../apps/circuit/shared/sim/harmonics.js'

const near = (value, wanted, share, what) => assert.ok(Math.abs(value - wanted) <= Math.abs(wanted) * share, `${what}: ${value}, wanted ${wanted}`)
const pad = num => ({ num, x: 0, y: 0, w: 1, h: 1, shape: 'rect' })
const SMD = { kind: 'footprint', name: 'PAD', prefix: 'TP', pads: [pad('1')], draw: [] }
const PAIR = { kind: 'footprint', name: 'R_2512', prefix: 'R', pads: [{ ...pad('1'), x: -3 }, { ...pad('2'), x: 3 }], draw: [] }

function board({ w = 80, h = 40, parts, tracks = [], nets, pours = [], vias = [] }) {
  const pcb = normalize({ ...emptyDesign('pcb'), outline: { x: 0, y: 0, w, h }, nets, pours })
  pcb.defs = { SMD, R_2512: PAIR }
  pcb.parts = parts.map(([ref, footprint, x, y], index) => ({ id: `p${index}`, ref, footprint, x, y, rot: 0, side: 'F', value: '' }))
  pcb.tracks = tracks.map(([net, width, points, layer = 'F.Cu'], index) => ({ id: `t${index}`, net, width, layer, points, radius: 0 }))
  pcb.vias = vias
  return pcb
}
const copperOf = (pcb, net) => {
  const pads = boardPads(pcb)
  return copperNet({ pcb, net, pads, pours: computeAllPours(pcb, pads, { step: 0.25 }), stackup: stackupOf(pcb) })
}
const between = (copper, from, to) => {
  const [a, b] = [from, to].map(key => copper.taps.find(tap => tap.key === key).node)
  const [one, other] = [a, b].map(node => copper.solve(node))
  return one[a] - one[b] - other[a] + other[b]
}

test('a track, two tracks side by side and a via have the resistance of a hand calculation', () => {
  const ends = [['J1', 'SMD', 10, 20], ['J2', 'SMD', 60, 20]]
  const nets = { A: ['J1.1', 'J2.1'] }
  const line = copperOhms(50, 1, 0.035)
  near(line, 1.724e-5 * 50 / 0.035, 1e-9, 'the formula')
  near(between(copperOf(board({ parts: ends, nets, tracks: [['A', 1, [[10, 20], [60, 20]]]] }), 'A'), 'J1.1', 'J2.1'), line, 1e-6, 'one track')
  const loop = [['A', 1, [[10, 20], [60, 20]]], ['A', 1, [[10, 20], [10, 10], [60, 10], [60, 20]]]]
  near(between(copperOf(board({ parts: ends, nets, tracks: loop }), 'A'), 'J1.1', 'J2.1'), 1 / (1 / line + 1 / copperOhms(70, 1, 0.035)), 1e-4, 'two ways')
  const through = board({ parts: ends, nets, tracks: [['A', 1, [[10, 20], [35, 20]]], ['A', 1, [[35, 20], [60, 20]], 'B.Cu']], vias: [{ id: 'v1', net: 'A', x: 35, y: 20, size: 0.8, drill: 0.4 }, { id: 'v2', net: 'A', x: 60, y: 20, size: 0.8, drill: 0.4 }] })
  near(between(copperOf(through, 'A'), 'J1.1', 'J2.1'), line + 2 * viaOhms(1.53, 0.4), 1e-4, 'through two vias')
})

test('a copper area spreads the current like the exact solution of a strip and of two points', () => {
  const strip = board({ w: 82, h: 12, parts: [['J1', 'SMD', 3, 6], ['J2', 'SMD', 79, 6]], nets: { A: ['J1.1', 'J2.1'] }, pours: [{ id: 'z', net: 'A', layer: 'F.Cu', clearance: 0.2, edgeClearance: 1, minWidth: 0.25, thermalRelief: false, cornerRadius: 0 }] })
  const copper = copperOf(strip, 'A')
  const found = between(copper, 'J1.1', 'J2.1')
  const sheet = copperOhms(1, 1, 0.035)
  const ends = 2 * sheet / Math.PI * Math.log(10 / (2 * Math.PI * 0.9) * 1)
  near(found, sheet * 76 / 10 + ends, 0.08, 'strip')
  const plain = board({ w: 200, h: 200, parts: [['J1', 'SMD', 90, 100], ['J2', 'SMD', 110, 100]], nets: { A: ['J1.1', 'J2.1'] }, pours: [{ id: 'z', net: 'A', layer: 'F.Cu', clearance: 0.2, edgeClearance: 1, minWidth: 0.25, thermalRelief: false, cornerRadius: 0 }] })
  near(between(copperOf(plain, 'A'), 'J1.1', 'J2.1'), sheet / Math.PI * Math.log(20 / 0.6), 0.15, 'two points')
})

test('the field of a wire, of a ring and far from a loop follows the textbook', () => {
  const wire = Float64Array.from([-1000, 0, 0, 1000, 0, 0])
  near(Math.hypot(...fieldAt([0, 10, 0], wire, [1])), 20e-6, 1e-3, '1 A at 10 mm')
  const steps = 360
  const ring = Float64Array.from(Array.from({ length: steps }, (_, index) => [index, index + 1].flatMap(at => [10 * Math.cos(at * 2 * Math.PI / steps), 10 * Math.sin(at * 2 * Math.PI / steps), 0])).flat())
  near(Math.hypot(...fieldAt([0, 0, 0], ring, Array(steps).fill(2))), 4e-7 * Math.PI * 2 / 0.02, 1e-3, 'ring')
  assert.ok(Math.hypot(...fieldAt([0, 1000, 0], ring, Array(steps).fill(2))) < 1e-10)
})

const series = (wave, span, count = 20000) => ({ count, timeAt: index => index * span / (count - 1), at: index => wave(index * span / (count - 1)) })

test('harmonics of a square, a sine on top of DC and a flat line', () => {
  const square = harmonicsOf(series(time => time * 50 % 1 < 0.5 ? 5 : 0, 0.1))
  near(square.frequency, 50, 1e-3, 'frequency')
  near(square.peaks[0], 10 / Math.PI, 2e-3, 'first')
  near(square.peaks[2], 10 / Math.PI / 3, 5e-3, 'third')
  assert.ok(square.peaks[1] < 0.01)
  near(square.thd, 0.4834, 0.01, 'distortion')
  const sine = harmonicsOf(series(time => 2 + 3 * Math.sin(2 * Math.PI * 1000 * time), 0.0047))
  near(sine.dc, 2, 1e-3, 'dc')
  near(sine.peaks[0], 3, 1e-3, 'sine')
  assert.ok(sine.thd < 0.01)
  assert.equal(harmonicsOf(series(() => 3.3, 1)).frequency, 0)
  assert.equal(harmonicsOf({ count: 1, at: () => 0, timeAt: () => 0 }), null)
})

const loop = (width, amps = 1) => {
  const pcb = board({ parts: [['J1', 'SMD', 10, 10], ['J2', 'SMD', 10, 30], ['R1', 'R_2512', 63, 10]], nets: { VCC: ['J1.1', 'R1.1'], GND: ['J2.1', 'R1.2'] }, tracks: [['VCC', width, [[10, 10], [60, 10]]], ['GND', width, [[66, 10], [66, 30], [10, 30]]]] })
  const model = createBoardModel({
    pcb,
    terminals: [{ key: 'R1.1', column: 2, share: 1 }, { key: 'R1.2', column: 3, share: 1 }],
    devices: [{ name: 'R1', ref: 'R1', isSource: false, hasHeat: true, ends: [{ current: 2, volts: 1 }, { current: 3, volts: -1 }] }],
    nets: { VCC: 1, GND: -1 }
  })
  const rows = Float64Array.from([0, 5, amps, -amps, 1, 5, amps, -amps])
  return { pcb, model, step: (tau = 1, values = rows) => model.update({ rows: values, weights: Float64Array.from([0.5, 0.5]), stride: 4, tau }) }
}

test('a loaded board: current from the plug, drop, loss, heat balance and field', () => {
  const { model, step } = loop(1)
  step()
  const { tracks, pads } = model.layout()
  const out = model.layers()
  assert.equal(tracks.length, 3)
  for (const value of out.rms) near(value, 1, 1e-6, 'track current')
  const at = key => pads.find(pad => pad.key === key).node
  near(out.potential[at('R1.1')], 5 - copperOhms(50, 1, 0.035), 1e-6, 'volts at the load')
  near(out.potential[at('R1.2')], copperOhms(76, 1, 0.035), 1e-4, 'lifted ground')
  assert.equal(out.taps.find(([key]) => key === 'J1.1')[1] > 0.999, true)
  const warm = model.warmUp({ celsius: 25 })
  near(warm.watts.get('R1'), 5, 1e-9, 'load')
  near(warm.copperWatts, copperOhms(126, 1, 0.035), 0.03, 'copper loss')
  near(warm.heat.out, warm.heat.power, 0.01, 'heat in and out')
  assert.ok(warm.heat.max > warm.heat.under('R1') - 1 && warm.heat.under('R1') > 100, String(warm.heat.max))
  const ohms = model.resistance()
  near(ohms[at('R1.1')], copperOhms(50, 1, 0.035), 1e-4, 'resistance')
  const { cols, rows, values } = model.magnetic(1)
  const cell = (x, y) => values[Math.floor(y / 40 * rows) * cols + Math.floor(x / 80 * cols)]
  near(cell(35, 10), 2e-7 / 1e-3, 0.35, 'field over the track')
  assert.ok(cell(35, 20) < cell(35, 10) / 3)
})

test('a thin track and a small resistor are named, a good board stays quiet', () => {
  const thin = loop(0.15, 2)
  thin.step()
  const texts = thin.model.findings(thin.model.warmUp({ celsius: 25 })).found
  assert.ok(texts.some(({ level, text }) => level === 'error' && /VCC: 0.15 mm track with 2 A/.test(text)), JSON.stringify(texts))
  assert.ok(texts.some(({ text }) => /R1 burns 10 W, its size takes 1 W/.test(text)))
  assert.ok(texts.some(({ text }) => /VCC loses .* on the way to R1.1/.test(text)))
  const calm = loop(1, 0.05)
  calm.step()
  assert.deepEqual(calm.model.findings(calm.model.warmUp({ celsius: 25 })).found, [])
})

test('alternating current heats by its rms, not by its mean, and old load fades', () => {
  const { model, step } = loop(1)
  step(0.5, Float64Array.from([0, 5, 2, -2, 1, -5, -2, 2]))
  const out = model.layers()
  near(out.rms[0], 2, 1e-6, 'rms')
  assert.ok(Math.abs(out.now[0]) < 1e-9)
  near(model.warmUp({ celsius: 25 }).watts.get('R1'), 10, 1e-9, 'power')
  for (let index = 0; index < 3; index++) step(0.5, Float64Array.from([0, 0, 0, 0, 1, 0, 0, 0]))
  assert.ok(model.warmUp({ celsius: 25 }).watts.get('R1') < 1e-6)
})

test('an open net is an error, not a quiet wrong number', () => {
  const pcb = board({ parts: [['J1', 'SMD', 10, 10], ['R1', 'R_2512', 63, 10], ['R2', 'R_2512', 63, 30]], nets: { VCC: ['J1.1', 'R1.1', 'R2.1'] }, tracks: [['VCC', 1, [[10, 10], [60, 10]]]] })
  const ends = [{ current: 2, volts: 1 }]
  const model = createBoardModel({ pcb, terminals: [{ key: 'R1.1', column: 2, share: 1 }, { key: 'R2.1', column: 2, share: 1 }], devices: ['R1', 'R2'].map(ref => ({ name: ref, ref, isSource: false, hasHeat: true, ends })), nets: { VCC: 1 } })
  model.update({ rows: Float64Array.from([0, 5, 0.01]), weights: Float64Array.from([1]), stride: 3, tau: 1 })
  assert.ok(model.findings(model.warmUp()).found.some(({ level, text }) => level === 'error' && /VCC is not fully routed/.test(text)))
})
