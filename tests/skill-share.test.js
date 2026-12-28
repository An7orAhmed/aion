import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { shareSkills, shareState } = await import('../apps/ai-agents/server/skillshare.js')

const put = (folder, name = path.basename(folder), text = name) => {
  fs.mkdirSync(inHome(folder), { recursive: true })
  fs.writeFileSync(inHome(`${folder}/SKILL.md`), `---\nname: ${name}\ndescription: ${text}\n---\n`)
}
const addAgent = bin => {
  fs.mkdirSync(inHome('.local/bin'), { recursive: true })
  fs.writeFileSync(inHome(`.local/bin/${bin}`), '#!/bin/sh\n', { mode: 0o755 })
}
const isLink = place => fs.lstatSync(inHome(place)).isSymbolicLink()
const read = place => fs.readFileSync(inHome(`${place}/SKILL.md`), 'utf8')

test('every skill is kept once and linked into every installed agent', async () => {
  for (const bin of ['claude', 'codex']) addAgent(bin)
  put('.agents/skills/shared')
  put('.gemini/skills/leftover')
  put('.claude/skills/mine')
  fs.writeFileSync(inHome('.claude/skills/mine/run.py'), 'print(1)')
  put('.claude/skills/synced/bucket/pdf')
  put('.claude/skills/mine/parts/inner')
  put('.codex/skills/mine', 'mine', 'own version')
  fs.symlinkSync(inHome('gone'), inHome('.codex/skills/pdf'))
  const before = await shareState()
  const missing = id => before.agents.find(agent => agent.id === id)?.missing
  assert.deepEqual([before.skills, missing('claude'), missing('codex'), missing('cursor')], [3, 1, 2, undefined])
  assert.ok((await shareSkills()).every(({ ok }) => ok))
  assert.ok(isLink('.claude/skills/shared') && isLink('.codex/skills/shared') && isLink('.codex/skills/pdf'))
  assert.match(read('.codex/skills/pdf'), /name: pdf/)
  assert.match(read('.codex/skills/mine'), /own version/)
  assert.equal(fs.existsSync(inHome('.claude/skills/pdf')), false)
  assert.equal(fs.existsSync(inHome('.codex/skills/inner')), false)
  assert.deepEqual(fs.readdirSync(inHome('.gemini/skills')), ['leftover'])
  assert.ok((await shareState()).agents.every(agent => agent.missing === 0))
  assert.deepEqual(await shareSkills(), [])
})

test('the Share button asks first', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  put('.claude/skills/fresh')
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const has = selector => page.run(`return Boolean(document.querySelector(${JSON.stringify(selector)}))`)
  const click = selector => page.run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  await page.go(`${aion.url}/#/skills`)
  await until(() => has('#skills .card'), 'the skills')
  assert.equal(await has('[data-act=skillNew]'), false)
  await click('[data-act=skillShare]')
  await until(() => has('.modal #ok'), 'the question')
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, await page.shot())
  await click('.modal [data-act=close]')
  await until(async () => !await has('.modal'), 'the no')
  assert.equal(fs.existsSync(inHome('.codex/skills/fresh')), false)
  await click('[data-act=skillShare]')
  await until(() => has('.modal #ok'), 'the question again')
  await click('.modal #ok')
  await until(() => fs.existsSync(inHome('.codex/skills/fresh/SKILL.md')), 'the link')
})
