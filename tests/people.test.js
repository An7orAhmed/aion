import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
const factory = (await import('../apps/factory/server/index.js')).tools
const medical = (await import('../apps/medical/server/index.js')).tools
const teaching = (await import('../apps/teaching/server/index.js')).tools

test('oee and stock', () => {
  const out = factory.oee({ planned: 420, stopped: 47, cycle: 1, made: 19271, bad: 423 })
  assert.deepEqual([out.availability, out.performance, out.quality, out.oee], ['88.81 %', '86.11 %', '97.8 %', '74.79 %'])
  assert.equal(factory.reorder({ yearly: 1000, order: 10, holding: 0.5, lead: 7, deviation: 0, service: '95' }).buy, 200)
  assert.equal(factory.reorder({ yearly: 3650, order: 10, holding: 1, lead: 4, deviation: 5, service: '95' })['buy again at'], 57)
})
test('quality', () => {
  const values = [10, 10.1, 9.9, 10, 10.1, 9.9, 10]
  near(factory.capability({ values, low: 9.5, high: 10.5 }).cpk, 1.41, 0.01)
  assert.deepEqual(factory.control({ values: [10, 10.1, 9.9, 10, 10.1, 9.9, 10, 10.1, 9.9, 10, 12, 10, 10.1, 9.9, 10] }).outside, [{ point: 11, value: 12 }])
  assert.deepEqual(factory.pareto({ counts: { a: 10, b: 80, c: 10 } }).causes.map(({ key }) => key), [true, false, false])
  const line = factory.line({ minutes: 480, demand: 400, steps: { solder: 60, test: 45, pack: 20 } })
  assert.deepEqual([line['takt seconds'], line.people, line.stations.length], [72, 2, 2])
})
test('bom cost', async () => {
  const file = inHome('bom.csv')
  fs.writeFileSync(file, 'Part,Qty,Unit Price\nR1,2,$0.01\nU1,1,1.5\nX,1,\n')
  const out = await factory.bom({ file, build: 100, spare: 10 })
  assert.deepEqual([out.total, out['no price or quantity']], [167.2, ['X']])
})
test('records keep every write', async () => {
  await Promise.all([1, 2, 3].map(n => factory.add({ type: 'defect', title: `Bad ${n}`, note: 'why' })))
  await factory.update({ id: 'd-2', state: 'done', note: 'fixed' })
  const { count, open, records } = await factory.records({ type: 'defect' })
  assert.deepEqual([count, open, records.map(({ id }) => id).sort()], [3, 2, ['D-1', 'D-2', 'D-3']])
})
test('medical formulas', () => {
  assert.equal(medical.body({ kg: 70, cm: 175, sex: 'male' }).bmi, 22.9)
  const kidney = medical.kidney({ creatinine: 1, age: 50, sex: 'male', kg: 72 })
  assert.deepEqual([kidney['eGFR mL/min/1.73m² (CKD-EPI 2021)'], kidney['clearance mL/min (Cockcroft Gault)']], [92, 90])
  assert.equal(medical.kidney({ creatinine: 1, age: 50, sex: 'female' })['eGFR mL/min/1.73m² (CKD-EPI 2021)'], 69)
  assert.equal(medical.heart({ qt: 400, rate: 60 })['QTc ms (Bazett)'], 400)
  assert.equal(medical.heart({ systolic: 120, diastolic: 80 })['mean pressure mmHg'], 93)
  const labs = medical.labs({ sodium: 140, chloride: 104, bicarbonate: 24, calcium: 8, albumin: 2, cholesterol: 200, hdl: 50, triglycerides: 150 })
  assert.deepEqual(Object.values(labs).slice(0, 4), [12, 17, 9.6, 120])
  assert.throws(() => medical.kidney({ creatinine: 88, age: 50, sex: 'male' }), /check the unit/)
})
test('grades, cards and quiz', async () => {
  assert.equal(teaching.grade({ parts: [{ name: 'Exam', score: 72, max: 100, weight: 60 }, { name: 'Lab', score: 45, max: 50, weight: 40 }] }).final, 79.2)
  await teaching.cards({ deck: 'x', cards: [{ front: 'a', back: 'b' }, { front: 'c', back: 'd' }] })
  assert.equal((await teaching.cards({ deck: 'x', cards: [{ front: 'a', back: 'b' }] })).added, 0)
  const [{ id }] = (await teaching.due({ deck: 'x', limit: 5 })).cards
  assert.equal((await teaching.review({ id, score: 4 })).again, 'in 1 days')
  assert.equal((await teaching.due({ limit: 5 })).due, 1)
  const out = inHome('quiz.html')
  await teaching.quiz({ title: 'Ohm', questions: [{ question: '1 < 2?', options: ['Yes', 'No'], answer: 'Yes', points: 2 }, { question: 'Why?', answer: 'Because' }], out })
  assert.match(fs.readFileSync(out, 'utf8'), /1 &lt; 2\?[\s\S]*A\. Yes/)
  await assert.rejects(teaching.quiz({ title: 'x', questions: [{ question: 'q', options: ['a'], answer: 'b' }], out }), /not one of the options/)
})
