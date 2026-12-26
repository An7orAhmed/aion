import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
const { checkAfter } = await import('../apps/ai-agents/server/runcheck.js')
const { searchRuns } = await import('../apps/ai-agents/server/runsearch.js')
const { overBudget } = await import('../apps/ai-agents/server/insights.js')
const { getSettings, setSettings } = await import('../core/settings.js')

const run = { agent: 'claude', permission: 'auto', worktree: false, cwd: '/x', point: 'p1', turns: 1 }
const caller = ({ count = 1, result = { result: 'passed', checks: [{ name: 'test', state: 'passed', seconds: 1 }] } } = {}) => {
  const calls = []
  return { calls, call: async (id, input) => (calls.push([id, input]), id === 'safety.changes' ? { count } : result) }
}

test('changed files are checked, an answer without changes is not', async () => {
  const changed = caller()
  assert.deepEqual(await checkAfter(run, changed), { state: 'passed', why: '', checks: [{ name: 'test', state: 'passed', detail: '' }] })
  assert.deepEqual(changed.calls, [['safety.changes', { project: '/x', point: 'p1' }], ['safety.check', { project: '/x' }]])
  const same = caller({ count: 0 })
  assert.equal(await checkAfter(run, same), null)
  assert.equal(same.calls.length, 1)
})
test('a run that may not start commands by itself starts no checks', async () => {
  const blocked = [['claude', 'acceptEdits'], ['claude', 'plan'], ['codex', 'auto'], ['codex', 'workspace-write'], ['codex', 'read-only'], ['antigravity', 'auto']]
  for (const [agent, permission] of blocked) assert.equal(await checkAfter({ ...run, agent, permission }, { call: async () => assert.fail(`${agent} ${permission}`) }), null)
  for (const more of [{ worktree: true }, { point: undefined }]) assert.equal(await checkAfter({ ...run, ...more }, { call: async () => assert.fail('not needed') }), null)
})
test('a newer turn, a switch in the settings and a broken check stay silent', async () => {
  assert.equal(await checkAfter(run, { ...caller(), isCurrent: () => false }), null)
  let isNow = true
  assert.equal(await checkAfter(run, { call: async id => (id === 'safety.check' && (isNow = false), { count: 1, result: 'passed', checks: [] }), isCurrent: () => isNow }), null)
  assert.equal(await checkAfter(run, { call: async () => { throw new Error('no') } }), null)
  await setSettings({ checkRuns: false })
  assert.equal(await checkAfter(run, { call: async () => assert.fail('switched off') }), null)
  await setSettings({ checkRuns: true })
})
test('checks run one after another', async () => {
  let [now, most] = [0, 0]
  const call = async id => {
    if (id === 'safety.changes') return { count: 1 }
    most = Math.max(most, ++now)
    await new Promise(resolve => setTimeout(resolve, 20))
    now--
    return { result: 'passed', checks: [] }
  }
  await Promise.all([1, 2, 3].map(() => checkAfter({ ...run }, { call })))
  assert.equal(most, 1)
})
test('budget stop is off until switched on', async () => {
  const spent = [{ period: 'daily', pct: 1.2 }, { period: 'weekly', pct: null }, { period: 'monthly', pct: 0.4 }]
  assert.equal((await getSettings()).budgetStop, false)
  assert.equal(await overBudget(async () => assert.fail('not needed')), null)
  await setSettings({ budgetStop: true })
  assert.equal(await overBudget(async () => spent), 'daily')
  assert.equal(await overBudget(async () => spent.slice(1)), null)
})
test('old chats are found by their words', async () => {
  const dir = inHome('.aion/runs')
  fs.mkdirSync(dir, { recursive: true })
  const add = (id, meta, events) => {
    fs.writeFileSync(`${dir}/${id}.json`, JSON.stringify({ id, agent: 'claude', project: '~/a', createdAt: 1, ...meta }))
    fs.writeFileSync(`${dir}/${id}.jsonl`, `${events.map(event => JSON.stringify(event)).join('\n')}\n{broken`)
  }
  add('aaaaaa1', { title: 'Pump' }, [{ kind: 'user', text: 'The relay clicks twice', t: 5 }, { kind: 'text', text: 'The flyback diode of the relay was turned around', t: 6 }])
  add('aaaaaa2', { title: 'Shop', project: '~/b' }, [{ kind: 'text', text: 'A relay is in stock', t: 9 }, { kind: 'result', text: 'diode', t: 9 }])
  add('aaaaaa3', { title: 'Key' }, [{ kind: 'user', text: `relay AKIA${'Q7RZ2MWX4KTL9BVN'}`, t: 9 }])
  const all = await searchRuns({ q: 'relay diode' })
  assert.equal(all.results[0].run, 'aaaaaa1')
  assert.match(all.results[0].text, /flyback/)
  assert.deepEqual(all.results.map(({ run }) => run).sort(), ['aaaaaa1', 'aaaaaa2'])
  assert.deepEqual((await searchRuns({ q: 'relay', project: '~/b' })).results.map(({ run }) => run), ['aaaaaa2'])
  assert.equal((await searchRuns({ q: 'relay', limit: 1 })).results.length, 1)
  await assert.rejects(searchRuns({ q: ' ' }), /word/)
})
