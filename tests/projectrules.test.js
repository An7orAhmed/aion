import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
const { projectRules } = await import('../apps/ai-agents/server/projectrules.js')
const { runPersona } = await import('../apps/ai-agents/server/identity.js')

const put = (name, text) => {
  fs.mkdirSync(path.dirname(inHome(name)), { recursive: true })
  fs.writeFileSync(inHome(name), text)
}
const memoryOf = name => `.claude/projects/${inHome(name).replace(/[^A-Za-z0-9]/g, '-')}/memory`
const skill = (name, does) => `---\nname: ${name}\ndescription: ${does}\n---\n`
const OTHERS = ['codex', 'antigravity']

fs.mkdirSync(inHome('Work/my_shop/.git'), { recursive: true })
fs.mkdirSync(inHome('Work/my_shop/web'), { recursive: true })
put('Work/my_shop/CLAUDE.md', 'Prices are in taka')
put('Work/my_shop/.claude/skills/orders/SKILL.md', skill('orders', 'How orders work'))
put('Work/my_shop/.agents/skills/stock/SKILL.md', skill('stock', 'How stock works'))
put(`${memoryOf('Work/my_shop')}/MEMORY.md`, '- [Ship](ship.md) — ship after tests')
put(`${memoryOf('Work/my_shop')}/ship.md`, 'Push to main once tests pass')

test('AION rules come first, then the project, for every agent', async () => {
  for (const agent of ['claude', ...OTHERS]) {
    const text = await runPersona({ cwd: inHome('Work/my_shop'), agent })
    assert.match(text, /1\. The rules of AION[\s\S]*2\. The rules of the project/)
    assert.ok(text.indexOf('You are AION') < text.indexOf('Order of rules'))
  }
})

test('other agents get the memory, rules and skills only Claude reads', async () => {
  for (const agent of OTHERS) {
    for (const folder of ['Work/my_shop', 'Work/my_shop/web']) {
      const text = await projectRules({ cwd: inHome(folder), agent })
      for (const part of [/Prices are in taka/, /Push to main once tests pass/, /orders: How orders work/]) assert.match(text, part)
      assert.doesNotMatch(text, /How stock works/)
    }
  }
})

test('Claude gets only what it does not read itself', async () => {
  const text = await projectRules({ cwd: inHome('Work/my_shop'), agent: 'claude' })
  assert.match(text, /stock: How stock works/)
  assert.doesNotMatch(text, /taka|Push to main|How orders work/)
})

test('AGENTS.md reaches Claude only when CLAUDE.md does not import it', async () => {
  put('Work/pair/AGENTS.md', 'Use tabs')
  const claude = () => projectRules({ cwd: inHome('Work/pair'), agent: 'claude' })
  assert.equal(await claude(), '')
  put('Work/pair/CLAUDE.md', '@AGENTS.md\n')
  assert.equal(await claude(), '')
  assert.equal(await projectRules({ cwd: inHome('Work/pair'), agent: 'codex' }), '')
  put('Work/pair/CLAUDE.md', 'Be kind')
  assert.match(await claude(), /Use tabs/)
})

test('memory of another project stays out, a long file is cut with its path', async () => {
  fs.mkdirSync(inHome('Work/my_shop/tools/other/.git'), { recursive: true })
  assert.equal(await projectRules({ cwd: inHome('Work/my_shop/tools/other'), agent: 'codex' }), '')
  put('Work/long/CLAUDE.md', 'x'.repeat(50000))
  const text = await projectRules({ cwd: inHome('Work/long'), agent: 'codex' })
  assert.ok(text.length < 20000)
  assert.match(text, /read the rest in ~\/Work\/long\/CLAUDE\.md/)
})

test('text of a project is not filled with AION values', async () => {
  put('Work/braces/CLAUDE.md', 'Show {{port}} as it is')
  assert.match(await runPersona({ cwd: inHome('Work/braces'), agent: 'codex' }), /Show \{\{port\}\} as it is/)
})

test('an unreadable rules file is named, not hidden', { skip: process.getuid?.() === 0 }, async () => {
  put('Work/locked/CLAUDE.md', 'secret rule')
  fs.chmodSync(inHome('Work/locked/CLAUDE.md'), 0)
  assert.match(await projectRules({ cwd: inHome('Work/locked'), agent: 'codex' }), /Could not read ~\/Work\/locked\/CLAUDE\.md/)
})
