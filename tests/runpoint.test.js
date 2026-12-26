import './home.js'
import assert from 'node:assert/strict'
import test from 'node:test'
const { pointBefore } = await import('../apps/ai-agents/server/runpoint.js')

const run = { permission: 'auto', worktree: false, cwd: '/x', title: 'Fix the menu' }
test('a run gets a point, a slow or broken save never blocks it', async () => {
  assert.equal(await pointBefore(run, { save: async () => ({ result: { point: 'p1' } }) }), 'p1')
  assert.equal(await pointBefore({ ...run, point: 'p1' }, { save: async () => ({ result: { point: 'p1' } }) }), null)
  assert.equal(await pointBefore(run, { save: async () => { throw new Error('no') } }), null)
  const started = Date.now()
  assert.equal(await pointBefore(run, { save: () => new Promise(() => {}), wait: 50 }), null)
  assert.ok(Date.now() - started < 1000)
  for (const permission of ['plan', 'read-only']) assert.equal(await pointBefore({ ...run, permission }, { save: async () => assert.fail('not needed') }), null)
  assert.equal(await pointBefore({ ...run, worktree: true }, { save: async () => assert.fail('not needed') }), null)
})
