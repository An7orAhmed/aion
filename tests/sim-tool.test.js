import { inHome } from './home.js'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { promisify } from 'node:util'
import { startAion } from './browser.js'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import { readOptions, simulateDesign } from '../apps/circuit/server/simulate.js'
import basic from '../apps/circuit/library/symbols/basic.js'

const run = promisify(execFile)
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))
const symbolOf = name => basic.find(item => item.name === name)

function divider() {
  const design = emptyDesign('sch')
  for (const [index, [name, ref, value, nets]] of [['Conn_1x2', 'J1', 'POWER', { 1: 'IN', 2: 'GND' }], ['R', 'R1', '1k', { 1: 'IN', 2: 'OUT' }], ['R', 'R2', '3k', { 1: 'OUT', 2: 'GND' }]].entries()) {
    const part = addPart(design, symbolOf(name), `basic:${name}`, { x: 25.4 + index * 50.8, y: 50.8, ref, value })
    for (const pin of pinsOf(design, part)) if (nets[pin.num]) design.labels.push({ id: `l${design.labels.length}`, name: nets[pin.num], x: pin.x, y: pin.y })
  }
  return design
}

test('the simulate tool measures a schematic, refuses bad input and never writes', { timeout: 90000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const hub = await startAion()
  open.push(hub)
  const headers = { 'x-aion': '1', 'content-type': 'application/json' }
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers, body: JSON.stringify({ name: 'divider', parent: '~/MyWork', kind: 'both' }) })
  const file = inHome('MyWork/divider/divider.ahsch')
  fs.writeFileSync(file, JSON.stringify(divider()))
  const before = fs.readFileSync(file, 'utf8')
  const ask = async (given, extra = {}) => {
    const answer = await fetch(`${hub.url}/api/circuit/simulate?${new URLSearchParams({ project: '~/MyWork/divider', file: 'divider.ahsch', ...given })}`, { headers, ...extra })
    return { status: answer.status, body: await answer.json() }
  }
  const good = await ask({ feed: 'IN=12', span: '1m', points: '3' })
  assert.equal(good.status, 200)
  assert.equal(good.body.nets.OUT.end, 9)
  assert.equal(good.body.supplyCurrents['feed IN'].end, 0.003)
  assert.equal(good.body.samples.OUT.length, 3)
  assert.equal((await ask({})).body.issues.some(({ text }) => /No source/.test(text)), true)

  const bad = [
    [{ file: '../../secret.ahsch' }, /Invalid design file/], [{ file: 'divider.ahpcb' }, /Pick a schematic/], [{ file: 'none.ahsch' }, /not found/], [{ project: '/etc' }, /Unknown project/],
    [{ span: '1000' }, /span must be/], [{ span: '0' }, /span must be/], [{ span: '<b>' }, /span must be/], [{ from: '-1' }, /from must be/], [{ span: '1m', from: '2m', feed: 'IN=5' }, /from must be before/],
    [{ points: '1e9' }, /points must be/], [{ points: '2.5' }, /points must be/], [{ feed: 'IN' }, /Cannot read/], [{ feed: 'IN=sin(1)' }, /Cannot read/], [{ set: 'SW9=1', feed: 'IN=5' }, /SW9 has no switch/],
    [{ nets: 'NOPE', feed: 'IN=5' }, /No net NOPE/], [{ nets: 'A,'.repeat(61) }, /At most/], [{ leave: 'x'.repeat(2001) }, /Too much/]
  ]
  for (const [given, wanted] of bad) {
    const { status, body } = await ask(given)
    assert.ok(status >= 400 && status < 500, `${JSON.stringify(given)} gives ${status}`)
    assert.match(body.error, wanted)
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  assert.equal((await ask({ feed: 'IN=5' }, { headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } })).status, 403)

  const cli = (...args) => run(process.execPath, [new URL('../bin/design.js', import.meta.url).pathname, ...args])
  await cli('set', file, 'J1', '--sim', 'vsource', '--sim-value', '8', '--sim-pins', 'p=1,n=2')
  assert.deepEqual(JSON.parse(fs.readFileSync(file)).parts[0].sim, { model: 'vsource', value: '8', pins: { p: '1', n: '2' } })
  assert.equal((await ask({ span: '1m' })).body.nets.OUT.end, 6)
  await assert.rejects(cli('set', file, 'J1', '--sim', 'nope'), /no model nope/)
  await assert.rejects(cli('set', file, 'J1', '--sim', 'vsource', '--sim-pins', 'p=9'), /no pin 9/)
  await cli('set', file, 'J1', '--sim', 'auto')
  assert.ok(!('sim' in JSON.parse(fs.readFileSync(file)).parts[0]))
})

test('a run that takes too long is stopped and the next one still works', async () => {
  const feeds = { IN: { wave: 1, dc: 0, ampl: 5, freq: 1e6, delay: 0 } }
  const started = Date.now()
  await assert.rejects(simulateDesign(divider(), { span: 100, points: 0, feeds }, 300), /use a shorter span/)
  assert.ok(Date.now() - started < 5000)
  assert.equal((await simulateDesign(divider(), readOptions({ feed: 'IN=4', span: '1m' }))).nets.OUT.end, 3)
})
