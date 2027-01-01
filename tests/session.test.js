import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { startAion, until } from './browser.js'

const WORLD = inHome('world.json')
fs.writeFileSync(WORLD, JSON.stringify({
  canControl: true,
  windows: { w1: { app: 'Mail', bundle: 'com.apple.mail', site: '' } },
  items: { e1: { window: 'w1', kind: 'button', name: 'Send' }, e2: { window: 'w1', kind: 'button', name: 'Delete' } },
  shown: []
}))
fs.mkdirSync(inHome('.aion'), { recursive: true })
fs.writeFileSync(inHome('.aion/desktop.json'), '{"isAllowed":true}')
Object.assign(process.env, { AION_DESKTOP_WORLD: WORLD, AION_DESKTOP_HELPER: path.resolve('tests/desktop-helper.js') })

test('one yes counts for its chat only, and never for a dangerous act', { timeout: 60000 }, async t => {
  const aion = await startAion()
  t.after(() => aion.stop())
  const post = async (place, body) => (await fetch(`${aion.url}${place}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1', origin: aion.url }, body: JSON.stringify(body) })).json()
  const call = (tool, input, run) => post(`/api/tools/${tool}`, { input, run })
  const press = (id, run) => call('desktop.press', { id }, run)
  const answer = async (id, allow) => {
    await post(`/api/approvals/${id}`, { allow })
    return until(async () => {
      const item = await (await fetch(`${aion.url}/api/approvals/${id}`)).json()
      return !['waiting', 'running'].includes(item.status) && item
    }, 'the answer')
  }
  const chat = 'chatone111'

  await answer((await press('e1', chat)).approval, false)
  const again = await press('e1', chat)
  assert.ok(again.approval, 'a no opens nothing')
  await answer((await press('e2', chat)).approval, true)
  assert.ok((await press('e1', chat)).approval, 'a yes to a dangerous act opens nothing')

  const first = await answer(again.approval, true)
  assert.equal(first.opens, true)
  assert.equal((await press('e1', chat)).result.done, 'press')
  assert.ok((await press('e2', chat)).approval, 'delete asks every time')
  assert.ok((await press('e1', 'chattwo222')).approval, 'another chat asks')
  assert.ok((await press('e1')).approval, 'no chat asks every time')
  assert.ok((await press('e1')).approval)

  assert.ok((await call('deploy.vercel', { folder: inHome('site'), live: true }, chat)).approval, 'a live deploy asks')
  assert.ok((await call('vault.run', { command: 'true', names: ['KEY'] }, chat)).approval || (await call('vault.remove', { name: 'KEY' }, chat)).approval, 'a saved key asks')
  const preview = await call('deploy.vercel', { folder: inHome('no-such-site') }, chat)
  assert.equal(preview.approval, undefined, 'a preview is covered')
})
