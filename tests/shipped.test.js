import { inHome } from './home.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
const { tools: memory } = await import('../apps/memory/server/index.js')
const { secretsIn } = await import('../apps/security/server/secrets.js')
const { runPersona } = await import('../apps/ai-agents/server/identity.js')

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const LIBRARY = path.join(ROOT, 'apps/memory/library')
const PERSONAL = /[\w.+-]+@[\w-]+\.[a-z]{2,}|\/Users\/|\/home\/|~\/(?!\.aion|\.platformio|Public\/AION|Applications\/AION|esp\/|\.arduino)|MyWork/i
const shipped = ['lessons', 'knowledge'].flatMap(folder => fs.readdirSync(path.join(LIBRARY, folder)).map(name => path.join(LIBRARY, folder, name)))
const rules = fs.globSync('apps/*/agents/*.md', { cwd: ROOT }).map(file => path.join(ROOT, file))

test('the rules and lessons in the repo name no person, project or secret', () => {
  assert.ok(shipped.length > 10 && rules.length > 10)
  for (const file of [...shipped, ...rules]) fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    assert.doesNotMatch(line.replace(/\S+@example\.com/g, ''), PERSONAL, `${path.relative(ROOT, file)}:${i + 1}`)
    assert.equal(secretsIn(line).length, 0, file)
  })
  const ignored = execFileSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', 'apps/*/agents', 'apps/memory/library'], { cwd: ROOT, encoding: 'utf8' })
  assert.equal(ignored.replace(/.*\.DS_Store\n/g, ''), '')
})

test('a new computer has the lessons, own ones are added and never doubled', async () => {
  const fresh = await memory.read({ topic: 'circuit' })
  assert.match(fresh.lessons, /GND label/)
  assert.equal(fresh['lessons of this computer'], undefined)
  const [known] = fresh.lessons.split('\n')
  assert.equal((await memory.learn({ about: 'lesson', topic: 'circuit', text: known })).added, false)
  fs.mkdirSync(inHome('.aion/lessons'), { recursive: true })
  fs.writeFileSync(inHome('.aion/lessons/circuit.md'), `${fresh.lessons}\n`)
  assert.equal((await memory.learn({ about: 'lesson', topic: 'circuit', text: 'Zebra crossing on the silkscreen' })).added, true)
  assert.equal((await memory.read({ topic: 'circuit' }))['lessons of this computer'], '- Zebra crossing on the silkscreen')
  const { results } = await memory.search({ q: 'ribbon slot drill', limit: 9 })
  assert.equal(results.filter(({ text }) => text.includes('Ribbon slot')).length, 1)
  assert.ok((await memory.read({})).topics.includes('youtube'))
  assert.match((await memory.read({ topic: 'nothing-here' })).note, /Nothing about/)
  await assert.rejects(memory.read({ topic: '../../etc' }), /topic/)
})

test('every chat is told whose computer it is', async () => {
  const text = await runPersona()
  assert.match(text, /memory\.read topic=/)
  assert.match(text, /The user is the person who uses this AION/)
})
