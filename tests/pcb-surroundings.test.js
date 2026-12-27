import assert from 'node:assert/strict'
import test from 'node:test'
import { near } from './home.js'
import { emptyDesign } from '../apps/circuit/shared/core.js'
import { emission, limitAt, loopField } from '../apps/circuit/shared/emc.js'
import { coupling, solveLine } from '../apps/circuit/shared/fieldsolver.js'
import { dewPoint, spacingFor, wetSpacing } from '../apps/circuit/shared/humidity.js'
import { stackupOf } from '../apps/circuit/shared/stackup.js'
import { CHECK_IDS, validateBoard } from '../apps/circuit/shared/validate.js'
import { allowedMotion, boardMotion, plateMode } from '../apps/circuit/shared/vibration.js'

const PAD = { name: 'pad', pads: [{ num: '1', x: 0, y: 0, w: 1, h: 1, shape: 'rect' }] }
const CHIP = { name: 'chip', pads: [{ num: '1', x: 0, y: 0, w: 20, h: 20, shape: 'rect' }] }
const HOLE = { name: 'hole', pads: [{ num: '', x: 0, y: 0, w: 3.2, h: 3.2, shape: 'circle', drill: 3.2 }] }
const ENV = { temps: [-20, 25, 60], air: 'open', humidity: 50, coated: true, psd: 0 }

function boardWith(nets, { layers = 4, w = 100, h = 60, pours = ['In1.Cu', 'In2.Cu'], classes = {}, environment = ENV } = {}) {
  const pcb = { ...emptyDesign('pcb'), layers, classes, environment, outline: { x: 0, y: 0, w, h }, defs: { pad: PAD, chip: CHIP, MountingHole: HOLE }, nets: { GND: [] } }
  nets.forEach(({ net, y, width = 0.2, length = 60, layer = 'F.Cu' }, index) => {
    const [a, b] = [`J${index * 2 + 1}`, `J${index * 2 + 2}`]
    for (const [ref, x] of [[a, 10], [b, 10 + length]]) pcb.parts.push({ id: `p${ref}`, ref, footprint: 'pad', x, y, rot: 0, side: layer === 'B.Cu' ? 'B' : 'F', value: '' })
    pcb.nets[net] = [`${a}.1`, `${b}.1`]
    pcb.tracks.push({ id: `t${index + 1}`, net, layer, width, points: [[10, y], [10 + length, y]], radius: 0 })
  })
  pcb.pours = pours.map(layer => ({ id: `pour_${layer}`, layer, net: 'GND', clearance: 0.2, thermalRelief: true, removeIslands: false }))
  return pcb
}
const run = (pcb, ...checks) => validateBoard(pcb, { checks })
const texts = ({ issues }) => issues.map(({ level, text }) => `${level} ${text}`).join('\n')

const elliptic = k => {
  let [a, b] = [1, Math.sqrt(1 - k * k)]
  while (Math.abs(a - b) > 1e-14) [a, b] = [(a + b) / 2, Math.sqrt(a * b)]
  return Math.PI / 2 / a
}
const cohn = (width, gap, height, er) => {
  const [one, both] = [width, width + gap].map(size => Math.tanh(Math.PI * size / 2 / height))
  const ohms = k => 30 * Math.PI / Math.sqrt(er) * elliptic(Math.sqrt(1 - k * k)) / elliptic(k)
  return { even: ohms(one * both), odd: ohms(one / both) }
}

test('coupled lines agree with the exact stripline formula of Cohn, no far end noise inside one material', () => {
  for (const [width, pair] of [[0.2, 0.1], [0.2, 0.2], [0.2, 0.4], [0.3, 0.3]]) {
    const exact = cohn(width, pair, 0.6, 4.4)
    const half = { h: 0.299, er: 4.4, plane: true }
    for (const isRough of [false, true]) {
      const found = coupling({ width, pair, copper: 0.002, below: half, above: half, isRough })
      near(found.even, exact.even, 0.025)
      near(found.odd, exact.odd, 0.03)
      near(found.near, (exact.even - exact.odd) / (exact.even + exact.odd) / 2, 0.04)
      assert.ok(Math.abs(found.farPs) < 0.01)
    }
  }
})
test('ground between two tracks lowers the coupling', () => {
  const line = { width: 0.3, copper: 0.035, below: { h: 1.53, er: 4.5, plane: true }, mask: { t: 0.015, er: 3.8 }, pair: 1 }
  assert.ok(coupling({ ...line, guard: 0.2 }).near < coupling(line).near / 2)
})
test('crosstalk grows when tracks come closer and edges get faster, unknown edges are never a pass', () => {
  const noise = (gap, rise) => {
    const out = run(boardWith([{ net: 'A1', y: 20 }, { net: 'B1', y: 20.2 + gap }], { classes: { sig: { nets: ['A1', 'B1'], noise: 8, ...(rise && { rise }) } } }), 'crosstalk')
    return { ...out, percent: out.crosstalk[0].percent }
  }
  const [tight, wide, slow, unknown] = [noise(0.12, 0.3), noise(1, 0.3), noise(0.12, 20), noise(0.12)]
  assert.ok(tight.percent > wide.percent * 5 && tight.percent > slow.percent * 5)
  assert.deepEqual([tight.result, wide.result, slow.result, unknown.result], ['failed', 'passed', 'passed', 'not checked'])
  assert.match(texts(tight), /error Crosstalk A1: .* from B1, limit 8%/)
  assert.match(unknown.missing.join(), /--rise/)
})
test('a pair is not its own noise, tracks right over each other are named', () => {
  const pair = run(boardWith([{ net: 'USB_DP', y: 20 }, { net: 'USB_DM', y: 20.35 }], { classes: { usb: { nets: ['USB_*'], diff: 90, rise: 0.5 } } }), 'crosstalk')
  assert.deepEqual([pair.crosstalk, pair.issues], [[], []])
  const over = run(boardWith([{ net: 'A1', y: 20 }, { net: 'B1', y: 20, layer: 'B.Cu' }], { layers: 2, pours: [] }), 'crosstalk')
  assert.match(texts(over), /right over/)
})
test('hold margin is worst cold, early data fails, missing numbers are not a pass', () => {
  const board = (length, rule) => boardWith([{ net: 'SPI_CLK', y: 10, length: 80 }, { net: 'SPI_D', y: 30, length }], { classes: { spi: { nets: ['SPI_*'], clock: 50, output: 5, setup: 2, ...rule } } })
  const good = run(board(80, { hold: 1, 'output-min': 2 }), 'hold')
  assert.equal(good.result, 'passed')
  near(good.hold[0]['margin ps']['25°C'], 1000, 0.01)
  const bad = run(board(20, { hold: 1, 'output-min': 1.1 }), 'hold')
  const { psPerMm } = solveLine({ width: 0.2, copper: 0.035, below: { ...stackupOf({ layers: 4 }).gaps[0], plane: true }, mask: { t: 0.015, er: 3.8 } })
  near(bad.hold[0]['margin ps']['25°C'], 100 - 60 * psPerMm, 0.02)
  assert.equal(bad.result, 'failed')
  assert.equal(run(board(80, {}), 'hold').result, 'not checked')
})
test('the loop formula and the class B limits agree with the published numbers', () => {
  near(loopField({ hertz: 100e6, amps: 0.01, area: 1e-4, range: 3 }), 2 * 1.316e-14 * 1e16 * 0.01 * 1e-4 / 3 * 1e6, 1e-9)
  assert.deepEqual([50e6, 100e6, 500e6, 2e9].map(limitAt), [100, 150, 200, 500])
  const at = change => emission({ clock: 50, rise: 1, swing: 3.3, ohms: 50, psPerMm: 6, parts: [{ length: 60, height: 0.2 }], ...change }).field
  near(at({ swing: 6.6 }), 2 * at({}), 1e-9)
  near(at({ parts: [{ length: 60, height: 1 }] }), 5 * at({}), 1e-9)
  assert.ok(at({ rise: 5 }) < at({}))
})
test('EMC: a clock over a plane passes, high above it fails, edge and missing ground are named', () => {
  const classes = { clk: { nets: ['CLK'], clock: 100, rise: 0.5, swing: 3.3 } }
  const good = run(boardWith([{ net: 'CLK', y: 30, length: 30 }], { classes }), 'emc')
  assert.equal(good.result, 'passed', texts(good))
  const loud = run(boardWith([{ net: 'CLK', y: 30, length: 80 }], { classes: { clk: { ...classes.clk, swing: 5 } }, layers: 2, pours: ['B.Cu'] }), 'emc')
  assert.ok(loud.emc[0]['margin dB'] < good.emc[0]['margin dB'] - 10)
  assert.match(texts(run(boardWith([{ net: 'CLK', y: 0.6 }], { classes }), 'emc')), /from the board edge/)
  const bare = run(boardWith([{ net: 'CLK', y: 30 }], { classes, pours: [] }), 'emc')
  assert.match(texts(bare), /no ground under it/)
  assert.equal(bare.result, 'not checked')
  assert.match(run(boardWith([{ net: 'CLK', y: 30 }]), 'emc').missing.join(), /--clock/)
})

const plate = (w, h, supports, extra = {}) => plateMode({ outline: { x: 0, y: 0, w, h, radius: 0 }, rigidity: 10, poisson: 0.3, areaMass: 3, supports, ...extra })
const factor = ({ hertz }, side) => 2 * Math.PI * hertz * (side / 1000) ** 2 * Math.sqrt(3 / 10)
const rim = (w, h) => Array.from({ length: 24 }, (_, index) => index / 24).flatMap(share => [[w * share, 0], [w, h * share], [w * (1 - share), h], [0, h * (1 - share)]])

test('plate frequency agrees with the exact and the published values', () => {
  near(factor(plate(100, 100, rim(100, 100)), 100), 2 * Math.PI ** 2, 0.03)
  near(factor(plate(150, 100, rim(150, 100)), 100), Math.PI ** 2 * (1 + 1 / 2.25), 0.03)
  near(factor(plate(100, 100, [[0, 0], [100, 0], [100, 100], [0, 100]]), 100), 7.11, 0.03)
})
test('weight in the middle makes a plate slower as the one mass formula says', () => {
  const [bare, heavy] = [plate(100, 100, rim(100, 100)), plate(100, 100, rim(100, 100), { masses: [{ at: [50, 50], kg: 0.02 }] })]
  near(heavy.hertz / bare.hertz, Math.sqrt(1 / (1 + 4 * 0.02 / 0.03)), 0.06)
  near(bare.share(50, 50), 1, 0.001)
})
test('board motion and its limit agree with the hand calculation of Steinberg', () => {
  const { g, mm } = boardMotion(100, { psd: 0.1 })
  near(g, 3 * Math.sqrt(Math.PI / 2 * 100 * 10 * 0.1), 1e-9)
  near(mm / 25.4, 9.8 * g / 100 ** 2, 0.01)
  near(allowedMotion({ board: 203.2, thickness: 1.5748, length: 25.4, kind: 1, share: 1 }) / 25.4, 0.00022 * 8 / 0.062, 1e-6)
})
test('vibration: holes, a missing level and a heavy load', () => {
  const board = (environment, holes = [[4, 4], [96, 4], [96, 56], [4, 56]]) => {
    const pcb = boardWith([{ net: 'A1', y: 20 }], { environment: { ...ENV, ...environment } })
    pcb.parts.push({ id: 'u1', ref: 'U1', footprint: 'chip', x: 50, y: 30, rot: 0, side: 'F', value: '', grams: 3 })
    holes.forEach(([x, y], index) => pcb.parts.push({ id: `h${index}`, ref: `H${index + 1}`, footprint: 'MountingHole', x, y, rot: 0, side: 'F', value: '' }))
    return run(pcb, 'vibration')
  }
  assert.equal(board({ psd: undefined }).result, 'not checked')
  assert.equal(board({ psd: 0.001 }).result, 'passed')
  const rough = board({ psd: 0.5 })
  assert.match(texts(rough), /error Vibration U1/)
  assert.ok(rough.vibration.Hz['60°C'] < rough.vibration.Hz['-20°C'])
  assert.ok(board({ psd: 0.5 }, [[4, 4], [96, 4], [96, 56], [4, 56], [50, 15], [50, 45]]).vibration.mm < rough.vibration.mm / 2)
  assert.equal(board({ psd: 0.01 }, [[4, 4], [50, 4], [96, 4]]).result, 'not checked')
  assert.ok(board({ psd: 0.01, mount: 'edges' }, []).vibration.Hz['25°C'] > 0)
})
test('dew point and spacing agree with the published tables', () => {
  near(dewPoint(25, 60), 16.7, 0.01)
  near(dewPoint(20, 100), 20, 1e-9)
  assert.deepEqual([spacingFor(15, 'bare'), spacingFor(100, 'bare'), spacingFor(230, 'bare'), spacingFor(325, 'bare'), spacingFor(600, 'bare')], [0.1, 0.64, 1.25, 2.5, 3])
  assert.deepEqual([wetSpacing(24), wetSpacing(50), wetSpacing(250), wetSpacing(400)], [0, 1.9, 4, 6.3])
  near(wetSpacing(325), 5.08, 0.01)
})
test('humidity: spacing by voltage, wet boards need more, coating helps', () => {
  const board = (gap, environment = {}) => boardWith([{ net: 'HV', y: 20, width: 1 }, { net: 'A1', y: 21 + gap, width: 1 }], { layers: 2, pours: [], classes: { hv: { nets: ['HV'], voltage: 325 } }, environment: { ...ENV, ...environment } })
  const state = (...args) => run(board(...args), 'humidity').result
  assert.equal(state(3), 'passed')
  assert.equal(state(0.5, { coated: true }), 'failed')
  const wet = run(board(3, { coated: false, humidity: 90 }), 'humidity')
  assert.match(texts(wet), /warn Humidity[\s\S]*error Spacing HV to A1: .*for 325V, needs 5\.0\dmm when it gets wet/)
  assert.equal(state(1.2, { coated: true }), 'passed')
  assert.equal(state(2, { coated: false, altitude: 4000, humidity: 0 }), 'failed')
  assert.equal(state(3, { humidity: undefined }), 'not checked')
  assert.match(run(boardWith([{ net: 'AC_L', y: 20 }]), 'humidity').missing.join(), /--voltage/)
})
test('only the picked checks run, a skipped one is never called passed', () => {
  const out = run(boardWith([{ net: 'A1', y: 20 }]), 'heat', 'humidity')
  assert.deepEqual(Object.entries(out.checks).filter(([, state]) => state !== 'skipped').map(([name]) => name), ['heat', 'humidity'])
  assert.deepEqual(Object.keys(out.checks), CHECK_IDS)
  assert.throws(() => run(boardWith([]), 'magic'), /Checks are/)
  assert.throws(() => run(boardWith([], { environment: { ...ENV, humidity: 400 } }), 'heat'), /Humidity/)
})
