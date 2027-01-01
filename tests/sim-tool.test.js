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

function dividerBoard() {
  const pcb = { ...emptyDesign('pcb'), outline: { x: 0, y: 0, w: 50, h: 30 }, nets: { IN: ['J1.1', 'R1.1'], OUT: ['R1.2', 'R2.1'], GND: ['J1.2', 'R2.2'] } }
  const pad = (num, x) => ({ num, x, y: 0, w: 1, h: 1, shape: 'rect' })
  const pair = name => ({ kind: 'footprint', name, prefix: 'R', pads: [pad('1', -1), pad('2', 1)], draw: [] })
  pcb.defs = { 'test:R_0402': pair('R_0402'), 'test:PinHeader_1x02': pair('PinHeader_1x02') }
  pcb.parts = [['J1', 'test:PinHeader_1x02', 5, 20], ['R1', 'test:R_0402', 20, 10], ['R2', 'test:R_0402', 35, 10]].map(([ref, footprint, x, y], index) => ({ id: `p${index}`, ref, footprint, x, y, rot: 0, side: 'F', value: '' }))
  pcb.tracks = [['IN', [[4, 20], [4, 10], [19, 10]]], ['OUT', [[21, 10], [34, 10]]], ['GND', [[36, 10], [36, 20], [6, 20]]]].map(([net, points], index) => ({ id: `t${index}`, net, width: 0.5, layer: 'F.Cu', points, radius: 0 }))
  return pcb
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
  const boardFile = inHome('MyWork/divider/divider.ahpcb')
  fs.writeFileSync(boardFile, JSON.stringify(dividerBoard()))
  const boardBefore = fs.readFileSync(boardFile, 'utf8')
  const hot = (await ask({ feed: 'IN=20', span: '1m', board: 'divider.ahpcb', air: '40' })).body.board
  assert.equal(hot.ran, true)
  assert.equal(hot.air, 40)
  assert.ok(Math.abs(hot.parts.R2.watts - 0.075) < 0.002 && Math.abs(hot.parts.R1.watts - 0.025) < 0.001)
  assert.ok(hot.parts.R2.board > hot.parts.R1.board && hot.parts.R1.board > 40 && hot.board.max < 90)
  assert.ok(hot.findings.some(({ text }) => /R2 burns 75 mW, its size takes 63 mW/.test(text)))
  assert.equal((await ask({})).body.issues.some(({ text }) => /No source/.test(text)), true)

  const bad = [
    [{ file: '../../secret.ahsch' }, /Invalid design file/], [{ file: 'divider.ahpcb' }, /Pick a schematic/], [{ file: 'none.ahsch' }, /not found/], [{ project: '/etc' }, /Unknown project/],
    [{ span: '1000' }, /span must be/], [{ span: '0' }, /span must be/], [{ span: '<b>' }, /span must be/], [{ from: '-1' }, /from must be/], [{ span: '1m', from: '2m', feed: 'IN=5' }, /from must be before/],
    [{ points: '1e9' }, /points must be/], [{ points: '2.5' }, /points must be/], [{ feed: 'IN' }, /Cannot read/], [{ feed: 'IN=sin(1)' }, /Cannot read/], [{ set: 'SW9=1', feed: 'IN=5' }, /SW9 has no switch/],
    [{ board: '../../secret.ahpcb', feed: 'IN=5' }, /Invalid design file/], [{ board: 'divider.ahsch', feed: 'IN=5' }, /Pick a board/], [{ board: 'none.ahpcb', feed: 'IN=5' }, /not found/], [{ air: '151' }, /air must be/], [{ air: '-61' }, /air must be/], [{ air: 'hot' }, /air must be/], [{ air: 'NaN' }, /air must be/],
    [{ nets: 'NOPE', feed: 'IN=5' }, /No net NOPE/], [{ nets: 'A,'.repeat(61) }, /At most/], [{ leave: 'x'.repeat(2001) }, /Too much/]
  ]
  for (const [given, wanted] of bad) {
    const { status, body } = await ask(given)
    assert.ok(status >= 400 && status < 500, `${JSON.stringify(given)} gives ${status}`)
    assert.match(body.error, wanted)
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before)
  assert.equal(fs.readFileSync(boardFile, 'utf8'), boardBefore)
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
