import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { randomFrom } from '../apps/engineering/server/matrix.js'
const { tools: lab } = await import('../apps/lab/server/index.js')
const series = (count, work) => Array.from({ length: count }, (_, i) => work(i))
const first = input => lab.law(input).found[0].formula

test('law finds known formulas', () => {
  const planets = { a: [0.387, 0.723, 1, 1.524, 5.203, 9.537, 19.19, 30.07] }
  assert.match(first({ inputs: planets, result: [0.2408, 0.6152, 1, 1.881, 11.86, 29.45, 84.02, 164.8] }), /a\^1\.(5|49\d*|50\d*)$|a\*sqrt/)
  const d = series(8, i => i + 1)
  assert.equal(first({ inputs: { d }, result: d.map(x => 10 / x ** 2) }), '10*d^(-2)')
  const random = randomFrom(3)
  const [m, v, r] = [0, 1, 2].map(() => series(30, () => 1 + 9 * random()))
  assert.equal(first({ inputs: { m, v, r }, result: m.map((x, i) => x * v[i] ** 2 / r[i]) }), '1*m*v^2*r^(-1)')
  const t = series(20, i => i / 4)
  assert.match(first({ inputs: { t }, result: t.map(x => 5 * Math.exp(-0.7 * x) + 2) }), /^5\*exp\(-0\.7\*t\) \+ 2$/)
  const noisy = lab.law({ inputs: { t }, result: t.map(x => 3 + 2 * x + 0.05 * (random() - 0.5)) })
  assert.match(noisy.found[0].formula, /\*t \+ (3|2\.9|3\.0)/)
  assert.equal(noisy.trust, 'good inside the measured range')
  assert.ok(noisy['measure next'].at.t >= 0)
})
test('law does not trust noise', () => {
  const trusted = series(20, seed => {
    const random = randomFrom(seed + 50)
    return lab.law({ inputs: { x: series(15, i => i + 1) }, result: series(15, () => random()) }).trust
  })
  assert.ok(trusted.every(text => !text.startsWith('good')), trusted.join())
  assert.throws(() => lab.law({ inputs: { x: [1, 2] }, result: [1, 2] }), /5 to/)
})
test('plan', () => {
  const corners = lab.plan({ factors: { a: [0, 1], b: [10, 20], c: [5, 6] }, kind: 'corners', repeat: 2, middle: 3, seed: 1 })
  assert.equal(corners.runs, 19)
  assert.equal(new Set(corners.order.map(([, ...point]) => point.join())).size, 9)
  assert.deepEqual(corners, lab.plan({ factors: { a: [0, 1], b: [10, 20], c: [5, 6] }, kind: 'corners', repeat: 2, middle: 3, seed: 1 }))
  const { order } = lab.plan({ factors: { a: [0, 10], b: [0, 1] }, kind: 'spread', runs: 10, repeat: 1, middle: 0, seed: 1 })
  assert.equal(new Set(order.map(([, a]) => Math.floor(a))).size, 10)
  assert.throws(() => lab.plan({ factors: { a: Array(600).fill(1) }, kind: 'grid', repeat: 1, middle: 0, seed: 1 }), /most/)
})
test('next beats random tries', () => {
  const branin = ({ x, y }) => (y - 5.1 / (4 * Math.PI ** 2) * x * x + 5 / Math.PI * x - 6) ** 2 + 10 * (1 - 1 / (8 * Math.PI)) * Math.cos(x) + 10
  const factors = { x: [-5, 10], y: [0, 15] }
  const smart = series(4, seed => {
    const done = []
    for (let i = 0; i < 22; i++) {
      const { try: point } = lab.next({ factors, done, goal: 'low', seed: seed + 1 })
      done.push({ ...point, result: branin(point) })
    }
    return Math.min(...done.map(({ result }) => result))
  })
  const random = randomFrom(9)
  const blind = series(200, () => Math.min(...series(22, () => branin({ x: -5 + 15 * random(), y: 15 * random() })))).sort((a, b) => a - b)[100]
  assert.ok(smart.every(best => best < 1), `${smart} against ${blind}`)
  assert.ok(blind > 1.5)
  assert.throws(() => lab.next({ factors, done: [{ x: 1, result: 2 }], goal: 'low', seed: 1 }), /"y"/)
})
test('size, pool and effects', async () => {
  assert.equal(lab.size({ difference: 5, deviation: 10, power: 80, error: 5 })['in each group'], 64)
  assert.equal(lab.size({ difference: 10, deviation: 10, power: 80, error: 5 })['in each group'], 17)
  const same = lab.pool({ studies: series(3, () => ({ effect: 1, error: 0.3 })) })
  assert.deepEqual([same.effect, same['studies differ']], [1, '0 %'])
  near(same['95 % range'][0], 1 - 1.96 * 0.3 / Math.sqrt(3), 0.001)
  const file = inHome('runs.csv')
  const random = randomFrom(4)
  const runs = lab.plan({ factors: { heat: [100, 200], speed: [1, 3], color: [0, 1] }, kind: 'corners', repeat: 3, middle: 0, seed: 1 }).order
  fs.writeFileSync(file, `heat,speed,color,force\n${runs.map(([, heat, speed, color]) => `${heat},${speed},${color},${0.1 * heat + 5 * speed + 0.05 * heat * speed + random()}`).join('\n')}`)
  const { effects } = await lab.effects({ file, inputs: ['heat', 'speed', 'color'], result: 'force' })
  const by = Object.fromEntries(effects.map(item => [item.name, item]))
  near(by.heat.change, 20, 0.03)
  near(by.speed.change, 25, 0.03)
  near(by['heat with speed'].change, 5, 0.1)
  assert.ok(by.heat.real && by.speed.real && !by.color.real)
  await assert.rejects(lab.effects({ file, inputs: ['nope'], result: 'force' }), /No column/)
})
test('an experiment keeps its check', async () => {
  const [{ id }, other] = await Promise.all([lab.start({ question: 'Loss of the coil', guess: 'below 2 W', check: '<2' }), lab.start({ question: 'Other', guess: 'x', check: '>=1' })])
  assert.notEqual(id, other.id)
  assert.equal((await lab.record({ id, values: [1.8, 1.7] })).verdict, 'open')
  assert.equal((await lab.record({ id, values: [1.75, 1.8] })).verdict, 'holds')
  assert.equal((await lab.record({ id: other.id, values: [0.5, 1.6, 1.1] })).verdict, 'not clear')
  assert.equal((await lab.list({ find: 'coil' })).length, 1)
  await assert.rejects(lab.record({ id: 99, values: [1] }), /No experiment/)
  await assert.rejects(lab.start({ question: 'a', guess: 'b', check: 'good' }), /check/)
})
