import assert from 'node:assert/strict'
import test from 'node:test'
import { loadEngine } from '../apps/circuit/server/simulate.js'
import { addPart, emptyDesign, pinsOf, schematicNets } from '../apps/circuit/shared/core.js'
import { createFlow, stateOf } from '../apps/circuit/shared/sim/flow.js'
import { buildNetlist } from '../apps/circuit/shared/sim/netlist.js'
import { createProbe } from '../apps/circuit/shared/sim/probe.js'
import { MAX_SPEED, createRunner, unwrap } from '../apps/circuit/shared/sim/runner.js'
import { draw, symbols } from './sim-boards.js'

const { engine, models, presets } = loadEngine()
const near = (value, wanted, what) => assert.ok(Math.abs(value - wanted) < Math.max(1e-6, Math.abs(wanted) * 0.01), `${what}: ${value}, wanted ${wanted}`)

function runFor(design, span) {
  const built = buildNetlist(design, models, presets)
  const layout = unwrap(engine.tranStart(JSON.stringify(built.netlist), JSON.stringify({ tstop: 1, tstep: span / 100, tmax: span / 100, endless: true, uic: true })))
  const probe = createProbe(built, layout)
  const stride = engine.tranAdvance(0, 0, true).length
  let row = null
  for (let rows = engine.tranAdvance(span, 256, false); rows.length; rows = engine.tranAdvance(span, 256, false)) row = rows.slice(-stride)
  engine.tranStop()
  return { built, probe, row }
}

const branched = () => {
  const design = emptyDesign('sch')
  const put = (id, ref, value, x, y) => pinsOf(design, addPart(design, symbols[id], id, { x, y, ref, value }))
  const source = put('kitsim:VoltageSource', 'V1', '6', 25.4, 50.8)
  const [one, two] = [put('basic:R', 'R1', '1k', 76.2, 38.1), put('basic:R', 'R2', '2k', 76.2, 63.5)]
  const at = (pins, name) => { const pin = pins.find(item => item.name === name || item.num === name); return [pin.x, pin.y] }
  const [plus, minus] = [at(source, 'P'), at(source, 'N')]
  const [a1, a2, b1, b2] = [at(one, '1'), at(one, '2'), at(two, '1'), at(two, '2')]
  const bus = Math.min(a1[0], b1[0]) - 12.7
  design.wires = [
    { id: 'w1', points: [plus, [plus[0], 20.32], [bus, 20.32], [bus, b1[1]], b1] },
    { id: 'w2', points: [[bus, a1[1]], a1] }
  ]
  for (const [index, [x, y]] of [minus, a2, b2].entries()) design.labels.push({ id: `g${index}`, name: 'GND', x, y })
  return { design, a1, b1, bus }
}

test('the current in each wire piece is the sum of what hangs behind it, also at a T', () => {
  const { design, a1, b1, bus } = branched()
  const { probe, row } = runFor(design, 1e-3)
  const nets = schematicNets(design)
  const flow = createFlow(design, nets)
  const amps = flow.currents(probe.pinCurrents(row))
  const piece = (x, y, isUpright) => {
    const index = flow.edges.findIndex(({ from, to }) => isUpright ? from[0] === x && to[0] === x && (from[1] - y) * (to[1] - y) < 0 : from[1] === y && to[1] === y && (from[0] - x) * (to[0] - x) < 0)
    const { from, to } = flow.edges[index]
    return amps[index] * Math.sign(isUpright ? to[1] - from[1] : to[0] - from[0])
  }
  near(piece(bus - 1, 20.32), 9e-3, 'before the T')
  near(piece(bus, (a1[1] + b1[1]) / 2, true), 3e-3, 'after the T')
  near(piece(a1[0] - 1, a1[1]), 6e-3, 'branch of R1')
  near(piece(b1[0] - 1, b1[1]), 3e-3, 'branch of R2')
  const r1 = probe.devices.find(({ name }) => name === 'R1')
  near(probe.wattsOf(row, r1), 36e-3, 'heat of R1')
  near(probe.amps(row, r1), 6e-3, 'current of R1')
})

test('pins of one port share its current and the ground symbols have a voltage of 0', () => {
  const design = draw([['kitsim:VoltageSource', 'V1', '5', 25.4, 50.8, { P: 'VCC', N: 'GND' }], ['basic:R', 'R1', '1k', 88.9, 38.1, { 1: 'VCC', 2: 'GND' }]])
  const { built, probe, row } = runFor(design, 1e-3)
  assert.equal(probe.netVolts(row, 'GND'), 0)
  near(probe.netVolts(row, 'VCC'), 5, 'supply')
  assert.ok(built.rails.includes('VCC'))
  near([...probe.pinCurrents(row).values()].reduce((sum, value) => sum + value, 0), 0, 'all pins together')
  const twin = createProbe({ ...built, links: { ...built.links, R1: { p: ['R1.1', 'R1.3'], n: ['R1.2'] } } }, { names: ['VCC', 'I(V1)'], nodeCount: 1, devices: [{ name: 'V1', ports: ['p', 'n'], outputs: [] }, { name: 'R1', ports: ['p', 'n'], outputs: [] }] })
  near(twin.pinCurrents(row).get('R1.3'), 2.5e-3, 'half each')
})

test('a pin reads high, low or between by its own supply', () => {
  assert.deepEqual([3.3, 0.2, 1.6, NaN].map(volts => stateOf(volts, 3.3)), ['high', 'low', 'mid', 'open'])
  assert.equal(stateOf(3.3, 5), 'high')
  assert.equal(stateOf(0, 0), 'mid')
})

test('the runner goes as fast as it can, makes one step and tells its real speed', () => {
  let [clock, time, queued] = [0, 0, null]
  const events = []
  const fake = {
    tranStart: () => JSON.stringify({ ok: true, result: { names: [], nodeCount: 0, devices: [] } }),
    tranAdvance(until, steps, isFirst) {
      clock += 10
      if (isFirst) return Float64Array.of(time)
      if (time >= until) return new Float64Array(0)
      time = Math.min(until, time + 0.001)
      return Float64Array.of(time)
    },
    tranStatus: () => JSON.stringify({ ok: true, result: { time, warnings: [], serial: {}, bauds: {}, stopped: {} } }),
    tranNative: () => new Float64Array(0), tranScreens: () => new Uint32Array(0), tranStop() {}
  }
  const runner = createRunner(fake, { emit: event => events.push(event), now: () => clock, schedule: run => { queued = run }, cancel: () => { queued = null } })
  runner.start({ netlist: {}, options: {}, speed: MAX_SPEED, isPaused: true })
  assert.equal(queued, null)
  runner.step(0.002)
  assert.ok(Math.abs(time - 0.002) < 1e-12)
  assert.equal(queued, null)
  runner.resume()
  for (let turn = 0; turn < 60; turn++) queued()
  assert.ok(time > 0.1)
  near(events.at(-1).pace, 0.1, 'pace')
  runner.setSpeed(0.001)
  const before = time
  for (let turn = 0; turn < 3; turn++) queued()
  assert.ok(time - before < 0.002)
})
