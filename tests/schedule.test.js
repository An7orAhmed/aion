import { inHome } from './home.js'
import assert from 'node:assert/strict'
import test from 'node:test'
const { nextRun, readEvery, readWhen, timeIn } = await import('../apps/schedule/server/when.js')
const { createSchedule } = await import('../apps/schedule/server/schedule.js')

const day = (...parts) => new Date(...parts).getTime()
const now = day(2026, 11, 26, 14, 30)
const MIN = 60000

test('reads a time', () => {
  const cases = { 'in 20 minutes': now + 20 * MIN, 'in 2h': now + 120 * MIN, '15:00': day(2026, 11, 26, 15), '9:00': day(2026, 11, 27, 9), '3pm': day(2026, 11, 26, 15), 'tomorrow': day(2026, 11, 27, 9), 'tomorrow 8:15': day(2026, 11, 27, 8, 15), 'monday 10:00': day(2026, 11, 28, 10), 'Saturday 9:00': day(2027, 0, 2, 9), '2027-01-05 07:30': day(2027, 0, 5, 7, 30), '2027-01-05T07:30': day(2027, 0, 5, 7, 30) }
  for (const [text, wanted] of Object.entries(cases)) assert.equal(readWhen(text, now), wanted, text)
  for (const bad of ['', 'soon', '25:00', '9:75', '13pm', '2026-02-30 10:00', '2020-01-01 10:00', 'today 9:00', 'in 0 minutes', 'in 9000 days']) assert.throws(() => readWhen(bad, now), Error, bad)
})
test('repeats', () => {
  const next = (every, from, at) => nextRun(readEvery(every), from, at)
  assert.equal(next('15 minutes', now, now + 100 * MIN), now + 105 * MIN)
  assert.equal(next('day', day(2026, 11, 1, 9), now), day(2026, 11, 27, 9))
  assert.equal(next('weekday', day(2026, 11, 25, 9), now), day(2026, 11, 28, 9))
  assert.equal(next('week', day(2026, 11, 25, 9), now), day(2027, 0, 1, 9))
  assert.deepEqual([day(2027, 0, 31, 10), day(2027, 1, 28, 10)].map(at => next('month', day(2027, 0, 31, 9), at)), [day(2027, 1, 28, 9), day(2027, 2, 31, 9)])
  assert.throws(() => readEvery('10 seconds'))
  assert.throws(() => readEvery('0 minutes'))
})
test('clock of a place', () => {
  assert.equal(timeIn('Tokyo', Date.UTC(2026, 0, 1, 0, 0)).time, '2026-01-01 09:00')
  assert.equal(timeIn('dhaka', Date.UTC(2026, 0, 1, 0, 0)).time, '2026-01-01 06:00')
  assert.equal(timeIn('New York', Date.UTC(2026, 6, 1, 12, 0)).time, '2026-07-01 08:00')
  assert.throws(() => timeIn('Atlantis', now), /No place/)
})

function setup(name, answers = []) {
  const clock = { now }
  const [told, ran] = [[], []]
  const make = () => createSchedule({
    file: inHome(`${name}.json`), now: () => clock.now, tell: item => told.push(item),
    checkTool: async (tool, input) => tool === 'network.site' ? input : Promise.reject(new Error(`No tool ${tool}`)),
    runTool: async (tool, input) => {
      ran.push(input)
      const answer = answers.shift() ?? { result: { up: true } }
      if (answer instanceof Error) throw answer
      return answer
    }
  })
  return { clock, told, ran, make, schedule: make() }
}

test('a reminder fires once, also after a restart', async () => {
  const { clock, told, make, schedule } = setup('once')
  await schedule.remind({ text: 'Call the shop', at: 'in 10 minutes' })
  await schedule.tick()
  assert.equal(told.length, 0)
  clock.now += 3 * 60 * MIN
  const again = make()
  await Promise.all([again.tick(), again.tick()])
  await again.tick()
  assert.deepEqual(told.map(({ title, body }) => [title, /Call the shop/.test(body)]), [['Reminder', true]])
  assert.equal((await again.list()).length, 0)
})
test('a repeating tool runs once per slot and tells only when the state changes', async () => {
  const { clock, told, ran, schedule } = setup('site', [{ result: { up: true } }, { result: { up: false } }, new Error('No answer'), { result: { up: true } }, { approval: 'x1' }])
  const { id } = await schedule.tool({ tool: 'network.site', input: { url: 'example.com' }, every: '5 minutes', expect: { up: true } })
  for (let i = 0; i < 5; i++) {
    clock.now += 5 * MIN
    await schedule.tick()
  }
  assert.equal(ran.length, 5)
  assert.deepEqual(told.map(({ kind }) => kind), ['bad', 'ok'])
  const { good, runs } = await schedule.results({ id })
  assert.deepEqual([good, runs.map(run => run.ok)], ['50 %', [null, true, false, false, true]])
  clock.now += 60 * MIN
  await schedule.tick()
  assert.equal(ran.length, 6)
  await schedule.remove({ id })
  await assert.rejects(schedule.results({ id }), /No schedule/)
})
test('limits compare numbers, bad input is refused', async () => {
  const { clock, told, schedule } = setup('limits', [{ result: { certificate: { 'days left': 9 } } }])
  await schedule.tool({ tool: 'network.site', input: {}, at: 'in 1 minute', expect: { 'certificate.days left': '>14' } })
  clock.now += 2 * MIN
  await schedule.tick()
  assert.match(told[0].body, /days left/)
  await assert.rejects(schedule.tool({ tool: 'no.tool', input: {}, every: 'day' }), /No tool/)
  await assert.rejects(schedule.tool({ tool: 'schedule.tool', input: {}, every: 'day' }), /itself/)
  await assert.rejects(schedule.tool({ tool: 'network.site', input: {} }), /"at" or "every"/)
  await assert.rejects(schedule.remind({ text: ' ', at: '9:00' }), /text/)
})
test('the brief names plans for the bubble with their time and state', async () => {
  const { clock, schedule } = setup('brief', [{ result: { up: false } }])
  await schedule.remind({ text: 'Call the shop', at: 'in 40 minutes' })
  await schedule.tool({ tool: 'network.site', input: { url: 'example.com' }, every: '10 minutes', expect: { up: true } })
  await schedule.tool({ tool: 'network.site', input: { url: 'once.com' }, at: 'in 5 minutes' })
  clock.now += 11 * MIN
  await schedule.tick()
  assert.deepEqual((await schedule.brief()).map(({ id, ...item }) => item), [
    { kind: 'reminder', title: 'Call the shop', next: now + 40 * MIN, state: null },
    { kind: 'tool', title: 'network.site example.com', next: now + 20 * MIN, state: false }
  ])
})
