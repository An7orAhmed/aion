import { inHome } from './home.js'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import test from 'node:test'
const { badFiles, dropBadFiles } = await import('../apps/studio/server/files.js')
const { turnOn } = await import('../apps/system/server/turnon.js')
const { getSettings, setSettings, setStudio } = await import('../core/settings.js')
const { allTools, findTools, runTool } = await import('../core/tools.js')
const { runPersona } = await import('../apps/ai-agents/server/identity.js')

test('missing, cut and damaged files are found and only those are removed', async () => {
  const dir = inHome('model')
  fs.mkdirSync(`${dir}/sub`, { recursive: true })
  const put = (name, text) => fs.writeFileSync(`${dir}/${name}`, text)
  const spec = text => [text.length, crypto.createHash('sha256').update(text).digest('hex')]
  const files = { 'good.bin': spec('good'), 'cut.bin': spec('complete'), 'sub/damaged.bin': spec('right'), 'gone.bin': spec('gone'), 'plain.json': [2] }
  put('good.bin', 'good')
  put('cut.bin', 'comp')
  put('sub/damaged.bin', 'wrong')
  put('plain.json', '{}')
  assert.deepEqual((await badFiles(dir, files)).toSorted(), ['cut.bin', 'gone.bin'])
  assert.deepEqual((await badFiles(dir, files, { deep: true })).toSorted(), ['cut.bin', 'gone.bin', 'sub/damaged.bin'])
  await dropBadFiles(dir, files)
  assert.deepEqual(fs.readdirSync(dir).toSorted(), ['good.bin', 'plain.json', 'sub'])
  assert.deepEqual(fs.readdirSync(`${dir}/sub`), [])
})

function machine(broken, { heals = () => true, need = { a: true, b: true, c: false } } = {}) {
  const bad = new Set(broken)
  const repaired = []
  const log = []
  let isOn = false
  const tools = {
    check: async ({ part }) => ({ ok: !bad.has(part), problem: bad.has(part) ? `${part} is broken` : undefined }),
    repair: async ({ part }) => {
      repaired.push(part)
      const result = heals(part, repaired.filter(item => item === part).length)
      if (result === true) bad.delete(part)
      else if (result) throw new Error(result)
    },
    progress: async () => ({ bytes: repaired.length * 1000, total: 10000 })
  }
  const parts = Object.entries(need).map(([id, isNeeded]) => ({ id, name: id.toUpperCase(), need: isNeeded }))
  return { repaired, log, isOn: () => isOn, go: () => turnOn({ parts, ...tools, switchOn: async () => (isOn = true), write: text => log.push(text) }) }
}

test('only broken parts are repaired, then it is switched on', async () => {
  const mac = machine(['b'])
  await mac.go()
  assert.deepEqual(mac.repaired, ['b'])
  assert.equal(mac.isOn(), true)
})

test('it stays off when a needed part cannot be repaired', async () => {
  const mac = machine(['a'], { heals: () => 'no internet' })
  await assert.rejects(mac.go(), /A: no internet/)
  assert.equal(mac.isOn(), false)
})

test('a repair that says fine but fixes nothing is not believed', async () => {
  const mac = machine(['a'], { heals: () => false })
  await assert.rejects(mac.go(), /a is broken/)
  assert.equal(mac.isOn(), false)
})

test('an extra part that fails does not block the rest', async () => {
  const mac = machine(['c'], { heals: () => 'log in first' })
  const { left } = await mac.go()
  assert.equal(mac.isOn(), true)
  assert.deepEqual(left, ['C: log in first'])
})

test('a slow download goes on as long as it grows', async () => {
  const mac = machine(['a'], { heals: (_, turn) => turn < 3 ? 'This takes too long for one call' : true })
  await mac.go()
  assert.equal(mac.repaired.length, 3)
  assert.equal(mac.isOn(), true)
})

test('off means gone for every agent, on brings it back', async () => {
  assert.equal((await getSettings()).studioEnabled, false)
  await setSettings({ studioEnabled: true })
  assert.equal((await getSettings()).studioEnabled, false, 'only the health check may switch it on')
  const ids = async () => (await allTools()).map(({ id }) => id)
  assert.ok(!(await ids()).some(id => id.startsWith('studio.')))
  assert.doesNotMatch(await runPersona(), /studio\.voice/)
  assert.ok(!(await findTools('emotion voice video')).some(({ id }) => id.startsWith('studio')))
  await assert.rejects(runTool('studio.tones', {}), /Settings/)
  await setStudio(true)
  assert.ok((await ids()).includes('studio.voice') && (await ids()).includes('studio.video'))
  assert.match(await runPersona(), /studio\.voice/)
  await setStudio(false)
  assert.ok(!(await ids()).includes('studio.voice'))
})
