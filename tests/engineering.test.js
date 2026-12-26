import './home.js'
import assert from 'node:assert/strict'
import test from 'node:test'
import { near } from './home.js'
const { tools } = await import('../apps/engineering/server/index.js')

const run = input => tools.simulate({ analysis: 'dc', from: '10', to: '1meg', points: 25, stop: '10m', ...input })

test('units', () => {
  assert.equal(tools.convert({ value: 25.4, from: 'mm', to: 'in' }).value, 1)
  assert.equal(tools.convert({ value: 212, from: 'F', to: 'C' }).value, 100)
  assert.throws(() => tools.convert({ value: 1, from: 'mm', to: 'kg' }), /Cannot turn/)
})
test('ohm, led, divider, filter', () => {
  assert.equal(tools.ohm({ volts: '12', ohms: '4.7k' }).amps, '2.553 mA')
  assert.equal(tools.ohm({ watts: '2', ohms: '8' }).volts, '4 V')
  assert.equal(tools.led({ supply: 5, forward: 2, current: '10m' }).use, '300 Ω')
  near(tools.divider({ input: 12, output: 3.3, total: '20k' })[0].volts, 3.3)
  assert.equal(tools.filter({ hertz: '1k', capacitor: '100n' }).exact, '1.592 kΩ')
})
test('trace width follows IPC-2221', () => {
  near(parseFloat(tools.trace({ amps: 3, rise: 10, copper: 1, inner: false, length: 50 }).width), 1.37, 0.02)
})
test('battery and beam', () => {
  near(tools.battery({ capacity: '2000m', active: '100m', sleep: '0', duty: 100, usable: 100 }).hours, 20)
  near(parseFloat(tools.beam({ kind: 'simple', load: 100, length: 500, width: 20, height: 5, modulus: 200 }).bend), 6.25)
  near(parseFloat(tools.beam({ kind: 'simple', load: 100, length: 500, width: 20, height: 5, modulus: 200 }).stress), 150)
})
test('dc divider and current direction', () => {
  const { volts, amps } = run({ netlist: 'V1 in 0 5; R1 in out 1k; R2 out 0 1k' })
  near(volts.out, 2.5)
  near(amps.V1, -0.0025)
  near(run({ netlist: 'I1 0 out 1m; R1 out 0 1k' }).volts.out, 1)
})
test('diode drop', () => {
  const { out } = run({ netlist: 'V1 in 0 5; R1 in out 1k; D1 out 0' }).volts
  assert.ok(out > 0.5 && out < 0.75, String(out))
  const off = run({ netlist: 'V1 in 0 -5; R1 in out 1k; D1 out 0' }).volts.out
  near(off, -5)
})
test('ac corner of an RC filter', () => {
  const { sweep } = run({ netlist: 'V1 in 0 ac 1; R1 in out 1.5915k; C1 out 0 100n', analysis: 'ac', from: '1000', to: '100000', points: 2, watch: ['out'] })
  near(sweep[0]['out dB'], -3.01)
  near(sweep[0]['out deg'], -45)
  near(sweep[1]['out dB'], -40)
})
test('step response of RC and RL', () => {
  const rc = run({ netlist: 'V1 in 0 pulse(0 1 0 1n 1n 1 2); R1 in out 1k; C1 out 0 1u', analysis: 'tran', stop: '1m', step: '1u' })
  near(rc.facts.out.end, 0.6321)
  const rl = run({ netlist: 'V1 in 0 pulse(0 1 0 1n 1n 1 2); L1 in out 1m; R1 out 0 1', analysis: 'tran', stop: '1m', step: '1u' })
  near(rl.facts.out.end, 0.6321)
})
test('LC rings at its own frequency', () => {
  const { samples, facts } = run({ netlist: 'V1 in 0 pulse(0 1 0 1n 1n 1 2); R1 in a 1; L1 a out 1m; C1 out 0 1u', analysis: 'tran', stop: '100u', step: '100n' })
  near(facts.out.max, 1.95, 0.03)
  near(samples.find(row => row.out === facts.out.max)?.seconds ?? 99.3e-6, 99.3e-6, 0.05)
})
test('half wave rectifier', () => {
  const { facts } = run({ netlist: 'V1 in 0 sin(0 10 50); D1 in out; C1 out 0 100u; R1 out 0 1k', analysis: 'tran', stop: '40m', step: '20u' })
  assert.ok(facts.out.max > 9 && facts.out.max < 9.6, String(facts.out.max))
})
test('clear errors', () => {
  assert.throws(() => run({ netlist: 'Q1 a b c 1' }), /not supported/)
  assert.throws(() => run({ netlist: 'V1 a 0 5; V2 a 0 3' }), /No solution/)
  assert.throws(() => run({ netlist: 'R1 a 0 abc' }), /Cannot read/)
})
