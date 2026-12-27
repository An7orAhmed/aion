import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
const { tools } = await import('../apps/safety/server/index.js')

const write = (project, files) => {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(`${project}/${name}`), { recursive: true })
    fs.writeFileSync(`${project}/${name}`, text)
  }
  return project
}
const read = file => fs.readFileSync(file, 'utf8')
const stateOf = ({ checks }, name) => checks.find(item => item.name === name)?.state

test('undo brings back changed, deleted and new files', async () => {
  const project = write(inHome('undo'), { 'a.txt': 'one\r\n', 'src/b.txt': 'two', 'ভাষা.txt': 'বাংলা', '.gitignore': 'out/\n', '.gitattributes': '* text=auto eol=lf\n', 'out/big.txt': 'made', '.env': 'KEY=1' })
  const { point, files } = await tools.save({ project, note: 'start' })
  assert.equal(files, 5)
  write(project, { 'a.txt': 'changed', 'src/new.txt': 'new', 'out/big.txt': 'made again', '.env': 'KEY=2' })
  fs.rmSync(`${project}/src/b.txt`)
  fs.rmSync(`${project}/ভাষা.txt`)
  const seen = await tools.changes({ project, point })
  assert.deepEqual([seen.changed, seen.deleted.sort(), seen.added], [['a.txt'], ['src/b.txt', 'ভাষা.txt'].sort(), ['src/new.txt']])
  assert.match((await tools.changes({ project, point, file: 'a.txt' })).diff, /\+changed/)
  const undone = await tools.undo({ project, point })
  assert.deepEqual([read(`${project}/a.txt`), read(`${project}/src/b.txt`), read(`${project}/ভাষা.txt`), fs.existsSync(`${project}/src/new.txt`)], ['one\r\n', 'two', 'বাংলা', false])
  assert.deepEqual([read(`${project}/out/big.txt`), read(`${project}/.env`)], ['made again', 'KEY=2'])
  await tools.undo({ project, point: undone['undo this with'] })
  assert.deepEqual([read(`${project}/a.txt`), read(`${project}/src/new.txt`), fs.existsSync(`${project}/src/b.txt`)], ['changed', 'new', false])
})
test('undo of one file leaves the rest', async () => {
  const project = write(inHome('single'), { 'a.txt': '1', 'b.txt': '1' })
  const { point } = await tools.save({ project })
  write(project, { 'a.txt': '2', 'b.txt': '2' })
  await tools.undo({ project, point, files: ['a.txt'] })
  assert.deepEqual([read(`${project}/a.txt`), read(`${project}/b.txt`)], ['1', '2'])
  await assert.rejects(tools.undo({ project, point, files: ['../a.txt'] }), /did not change/)
})
test('a file ignored at the point is not deleted, a large one is not overwritten', async () => {
  const project = write(inHome('edge'), { '.gitignore': 'data.txt\n', 'data.txt': 'mine', 'grow.bin': 'small' })
  const { point } = await tools.save({ project })
  write(project, { '.gitignore': '' })
  fs.writeFileSync(`${project}/grow.bin`, Buffer.alloc(26 * 1024 * 1024, 1))
  const out = await tools.undo({ project, point })
  assert.deepEqual([read(`${project}/data.txt`), fs.statSync(`${project}/grow.bin`).size], ['mine', 26 * 1024 * 1024])
  assert.deepEqual(out.kept.sort(), ['data.txt', 'grow.bin'])
})
test('the git repo of the user is never touched', async () => {
  const project = write(inHome('repo'), { 'a.txt': '1', 'inner/x.txt': '1' })
  const git = (...args) => execFileSync('git', ['-C', project, ...args], { encoding: 'utf8' })
  git('init', '-q')
  git('init', '-q', 'inner')
  git('add', 'a.txt')
  const before = [git('status', '--short'), read(`${project}/.git/config`), fs.readFileSync(`${project}/.git/index`, 'hex')]
  const out = await tools.save({ project })
  assert.deepEqual(out['not saved'], ['inner/ (its own git repo)'])
  assert.deepEqual([git('status', '--short'), read(`${project}/.git/config`), fs.readFileSync(`${project}/.git/index`, 'hex')], before)
})
test('check: pass, fail and not proven', async () => {
  const good = write(inHome('good'), { 'tests/a.test.js': "require('node:test')('ok', () => {})" })
  const bad = write(inHome('bad'), { 'package.json': '{"scripts":{"test":"node -e \\"console.log(42); process.exit(3)\\"","lint":"exit 0"}}' })
  const bare = write(inHome('bare'), { 'package.json': '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}' })
  const broken = write(inHome('broken'), { 'package.json': '{oops' })
  const [pass, fail, none, unreadable] = await Promise.all([good, bad, bare, broken].map(project => tools.check({ project })))
  assert.deepEqual([pass.result, stateOf(pass, 'node tests')], ['passed', 'passed'])
  assert.deepEqual([fail.result, stateOf(fail, 'test'), stateOf(fail, 'lint')], ['failed', 'failed', 'passed'])
  assert.match(fail.checks.find(item => item.name === 'test').detail, /42/)
  assert.equal(none.result, 'not proven')
  assert.equal(unreadable.result, 'failed')
})
test('check finds a leaked key in a git project', async () => {
  const project = write(inHome('leak'), { 'tests/a.test.js': "require('node:test')('ok', () => {})", 'a.js': `const key = '${['AKIA', 'ABCDEFGHIJKLMNOP'].join('')}'` })
  execFileSync('git', ['init', '-q', project])
  const out = await tools.check({ project })
  assert.deepEqual([out.result, stateOf(out, 'secrets')], ['failed', 'failed'])
})
test('design rules', async () => {
  const project = inHome('board')
  fs.mkdirSync(project)
  const cli = new URL('../bin/case.js', import.meta.url).pathname
  execFileSync(process.execPath, [cli, 'new', `${project}/box.ahcase`, '--size', '60,40,20'])
  assert.equal((await tools.design({ file: `${project}/box.ahcase` })).result, 'passed')
  write(project, { 'bad.ahpcb': '{oops' })
  assert.equal((await tools.design({ file: `${project}/bad.ahpcb` })).result, 'failed')
  await assert.rejects(tools.design({ file: `${project}/none.ahpcb` }), /No file/)
  await assert.rejects(tools.design({ file: inHome('good/tests/a.test.js') }), /ahsch/)
})
test('a board passes only when the real world limits are known and met', async () => {
  const project = inHome('board')
  const pad = { name: 'pad', pads: [{ num: '1', x: 0, y: 0, w: 1, h: 1, shape: 'rect' }] }
  const board = extra => ({
    version: 1, kind: 'pcb', layers: 2, outline: { x: 0, y: 0, w: 40, h: 20 }, defs: { pad }, vias: [], texts: [], highlights: [], nets: { A: ['J1.1', 'J2.1'] },
    parts: [['J1', 10], ['J2', 30]].map(([ref, x]) => ({ id: ref, ref, x, y: 10, side: 'F', rot: 0, value: '', footprint: 'pad' })),
    tracks: [{ id: 't1', net: 'A', layer: 'F.Cu', width: 0.3, points: [[10, 10], [30, 10]] }], ...extra
  })
  const environment = { temps: [0, 50], air: 'open', altitude: 0, wind: 1, humidity: 50, coated: true, psd: 0 }
  write(project, { 'open.ahpcb': JSON.stringify(board()), 'good.ahpcb': JSON.stringify(board({ environment })), 'hot.ahpcb': JSON.stringify(board({ environment, classes: { load: { nets: ['A'], current: 8 } } })) })
  const results = await Promise.all(['open', 'good', 'hot'].map(name => tools.design({ file: `${project}/${name}.ahpcb` })))
  assert.deepEqual(results.map(({ result }) => result), ['not checked', 'passed', 'failed'])
  assert.ok(results[2].errors > 0)
})
