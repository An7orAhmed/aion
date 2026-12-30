import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { startAion, until } from './browser.js'

const WORLD = inHome('world.json')
const START = {
  canControl: true,
  windows: {
    w1: { app: 'Mail', bundle: 'com.apple.mail', site: '' },
    w2: { app: 'Safari', bundle: 'com.apple.Safari', site: 'shop.example' },
    w3: { app: 'AION', bundle: 'local.aion.desktop', site: '' },
    w4: { app: 'Terminal', bundle: 'com.apple.Terminal', site: '' },
    w5: { app: 'Safari', bundle: 'com.apple.Safari', site: 'localhost:9999' }
  },
  items: {
    e1: { window: 'w1', kind: 'button', name: 'Archive' },
    e2: { window: 'w1', kind: 'button', name: 'Send' },
    e3: { window: 'w2', kind: 'field', name: 'Search' }
  },
  shown: ['e1 button "Archive"', 'e2 button "Send"']
}
const setWorld = change => fs.writeFileSync(WORLD, JSON.stringify({ ...START, ...change }))
process.env.AION_DESKTOP_WORLD = WORLD
process.env.AION_DESKTOP_HELPER = path.resolve('tests/desktop-helper.js')
setWorld()
const { closedReason, isRisky } = await import('../apps/desktop/shared/risk.js')
const { asks, tools } = await import('../apps/desktop/server/index.js')
const allow = async (op, input) => tools[op](input, { allowed: await asks[op](input) })

test('what asks every time and what is closed', () => {
  const press = (name, kind = 'button', bundle = '') => isRisky('press', { name, kind, bundle })
  for (const name of ['Send', 'Delete chat', 'Pay now', 'Place order', 'পাঠান', 'মুছে ফেলুন', '']) assert.equal(press(name), true, name)
  for (const name of ['Archive', 'Next', 'Bold', 'Sender', 'পরের পাতা']) assert.equal(press(name), false, name)
  assert.equal(press('', 'row'), false)
  assert.equal(press('Wi-Fi', 'switch', 'com.apple.systempreferences'), true)
  const enter = name => isRisky('write', { name, kind: 'field' }, { enter: true })
  assert.deepEqual([enter('Search'), enter('Message'), enter('Address and search bar')], [false, true, true])
  assert.equal(isRisky('write', { name: 'Message' }, { enter: false }), false)
  const key = keys => isRisky('key', {}, { keys })
  assert.deepEqual(['cmd+t', 'Shift + Tab', 'enter', 'cmd+q', 'cmd+v'].map(key), [false, false, true, true, true])
  assert.equal(isRisky('menu', {}, { path: 'File > Move to Trash' }), true)
  assert.equal(isRisky('menu', {}, { path: 'View > Zoom In' }), false)
  assert.match(closedReason({ bundle: 'com.apple.Terminal' }, 9999), /terminal/)
  for (const site of ['localhost:9999', '127.0.0.1:9999', 'aion.local:9999']) assert.match(closedReason({ bundle: 'x', site }, 9999), /AION/)
  assert.equal(closedReason({ bundle: 'x', site: 'localhost:3000' }, 9999), null)
})

test('a new app asks once, a risky press asks every time', async () => {
  await tools.forget()
  assert.match(await asks.look({ window: 'w1' }), /^Let AION see and use Mail for 8 hours$/)
  await assert.rejects(tools.look({ window: 'w1' }), /has to allow/)
  assert.equal((await allow('look', { window: 'w1' })).items.length, 2)
  assert.equal(await asks.look({ window: 'w1' }), null)
  assert.equal(await asks.press({ id: 'e1', how: 'press' }), null)
  assert.equal(await asks.press({ id: 'e2', how: 'press' }), 'AION wants to press button "Send" in Mail')
  await assert.rejects(tools.press({ id: 'e2', how: 'press' }), /has to allow/)
  assert.equal((await allow('press', { id: 'e2', how: 'press' })).done, 'press')
  assert.match(await asks.press({ id: 'e2', how: 'press' }), /Send/)
  assert.equal(await asks.press({ id: 'e1, e1', how: 'press' }), null)
  assert.equal(await asks.press({ id: 'e1,e2', how: 'press' }), 'AION wants to press button "Archive", button "Send" in Mail')
  await assert.rejects(asks.press({ id: 'e1,e3', how: 'press' }), /one window/)
  await assert.rejects(asks.press({ id: ',', how: 'press' }), /1 to 30/)
  assert.deepEqual((await tools.status()).allowed.map(({ name }) => name), ['Mail'])
})

test('each website is its own permission', async () => {
  await tools.forget()
  await allow('look', { window: 'w2' })
  setWorld({ windows: { ...START.windows, w2: { ...START.windows.w2, site: 'bank.example' } } })
  assert.match(await asks.look({ window: 'w2' }), /bank\.example in Safari/)
  setWorld()
  await assert.rejects(asks.open({ url: 'file:///etc/passwd' }), /http/)
  await assert.rejects(asks.open({ url: 'nonsense' }), /http/)
  await assert.rejects(asks.open({}), /Give/)
  await assert.rejects(asks.open({ app: 'Nothing' }), /No app/)
  await assert.rejects(asks.open({ url: 'http://localhost:9999/' }), /AION itself/)
})

test('a yes counts only for what the user saw', async () => {
  await tools.forget()
  const reason = await asks.look({ window: 'w2' })
  setWorld({ windows: { ...START.windows, w2: { ...START.windows.w2, site: 'bank.example' } } })
  await assert.rejects(tools.look({ window: 'w2' }, { allowed: reason }), /changed while the user was asked/)
  setWorld()
  assert.deepEqual((await tools.status()).allowed, [])
})

test('AION, terminals and unknown elements are refused', async () => {
  for (const window of ['w3', 'w4', 'w5']) await assert.rejects(asks.look({ window }), /closed for this tool/)
  assert.deepEqual((await tools.windows()).map(({ id }) => id), ['w1', 'w2'])
  await assert.rejects(asks.press({ id: 'e9', how: 'press' }), /not known/)
})

test('says how to switch the permission on', async () => {
  setWorld({ canControl: false })
  await assert.rejects(tools.windows(), /System & App Protection Override/)
  assert.equal((await tools.status()).ready, false)
  setWorld()
})

test('waits until something is there or gone', async () => {
  await tools.forget()
  assert.equal((await allow('wait', { window: 'w1', find: 'Send', gone: false, seconds: 1 })).ok, true)
  assert.equal((await allow('wait', { window: 'w1', find: 'Send', gone: true, seconds: 0.6 })).ok, false)
  await assert.rejects(tools.wait({ window: 'w1', find: 'x', gone: false, seconds: 500 }), /up to 60/)
})

test('damaged permissions count as none', async () => {
  await tools.forget()
  fs.writeFileSync(inHome('.aion/desktop.json'), '{broken')
  assert.match(await asks.look({ window: 'w1' }), /Let AION/)
})

test('an agent waits for the user, and gets the result after the yes', { timeout: 60000 }, async t => {
  const aion = await startAion()
  t.after(() => aion.stop())
  const post = async (place, body) => (await fetch(`${aion.url}${place}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) })).json()
  const call = (name, input) => post(`/api/tools/desktop.${name}`, { input })
  const { approval } = await call('look', { window: 'w1' })
  assert.ok(approval)
  const [{ id, does }] = await (await fetch(`${aion.url}/api/approvals`)).json()
  assert.deepEqual([id, does], [approval, 'Let AION see and use Mail for 8 hours'])
  await post(`/api/approvals/${id}`, { allow: true })
  const done = await until(async () => {
    const item = await (await fetch(`${aion.url}/api/approvals/${id}?wait=1`)).json()
    return item.status === 'done' && item
  }, 'the result')
  assert.equal(done.result.items.length, 2)
  assert.equal((await call('look', { window: 'w1' })).result.items.length, 2)
  assert.ok((await call('press', { id: 'e2' })).approval)
})

test('Stop ends the work and takes every permission back', async () => {
  await tools.forget()
  await allow('look', { window: 'w1' })
  await assert.rejects(tools.scroll({ window: 'w1', to: 'down' }), /pressed Stop/)
  assert.deepEqual(fs.readFileSync(inHome('.aion/desktop.json'), 'utf8'), '{}')
  await assert.rejects(tools.windows(), /pressed Stop/)
})
