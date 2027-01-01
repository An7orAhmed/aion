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
const { closedReason, isDangerous, isRisky } = await import('../apps/desktop/shared/risk.js')
const { asks, dangers, tools } = await import('../apps/desktop/server/index.js')
const allow = async (op, input) => tools[op](input, { allowed: await asks[op](input) })

test('what asks every time and what is closed', () => {
  const press = (name, kind = 'button', bundle = '') => isRisky('press', { name, kind, bundle })
  for (const name of ['Send', 'Delete chat', 'Pay now', 'Place order', 'পাঠান', 'মুছে ফেলুন', '']) assert.equal(press(name), true, name)
  for (const name of ['Archive', 'Next', 'Bold', 'Sender', 'পরের পাতা']) assert.equal(press(name), false, name)
  for (const [name, kind] of [['', 'row'], ['How to delete all of your old photos', 'link'], ['Save', 'button'], ['Open', 'button']]) assert.equal(press(name, kind), false, name)
  assert.equal(press('Delete chat', 'link'), true)
  assert.equal(press('Wi-Fi', 'switch', 'com.apple.systempreferences'), true)
  assert.equal(press('Network', 'row', 'com.apple.systempreferences'), false)
  const enter = name => isRisky('write', { name, kind: 'field' }, { enter: true })
  assert.deepEqual([enter('Search'), enter('Message'), enter('Address and search bar'), enter('')], [false, true, false, true])
  assert.equal(isRisky('write', { name: 'Message' }, { enter: false }), false)
  const key = (keys, focus) => isRisky('key', { focus }, { keys })
  for (const keys of ['cmd+t', 'Shift + Tab', 'cmd+v', 'cmd+s', 'cmd+q', '7']) assert.equal(key(keys), false, keys)
  for (const keys of ['enter', 'space', 'delete', 'cmd+enter', 'cmd+shift+q', 'Command + Shift + D', 'cmd+delete']) assert.equal(key(keys), true, keys)
  const field = name => ({ kind: 'field', name })
  assert.deepEqual([key('enter', field('Search')), key('enter', field('Message')), key('shift+enter', field('Message')), key('delete', field('Message')), key('cmd+enter', field('Search'))], [false, true, false, false, true])
  assert.deepEqual([key('enter', { kind: 'button', name: 'Next' }), key('space', { kind: 'button', name: 'Send' })], [false, true])
  assert.equal(isRisky('menu', {}, { path: 'File > Move to Trash' }), true)
  assert.equal(isRisky('menu', {}, { path: 'File > Save' }), false)
  assert.match(closedReason({ bundle: 'com.apple.Terminal' }, 9999), /terminal/)
  for (const site of ['localhost:9999', '127.0.0.1:9999', 'aion.local:9999']) assert.match(closedReason({ bundle: 'x', site }, 9999), /AION/)
  assert.equal(closedReason({ bundle: 'x', site: 'localhost:3000' }, 9999), null)
})

test('delete, pay and Mac settings are asked every time, a file is given only after a yes', async () => {
  const press = (name, bundle = '') => isDangerous('press', { name, kind: 'button', bundle })
  for (const name of ['Delete chat', 'Pay now', 'Place order', 'মুছে ফেলুন']) assert.equal(press(name), true, name)
  for (const name of ['Send', 'Upload', 'Accept', 'Archive']) assert.equal(press(name), false, name)
  assert.equal(press('Wi-Fi', 'com.apple.systempreferences'), true)
  assert.equal(isDangerous('key', { focus: { kind: 'row', name: 'Photo' } }, { keys: 'cmd+delete' }), true)
  assert.equal(isDangerous('key', { focus: { kind: 'button', name: 'Delete' } }, { keys: 'enter' }), true)
  assert.equal(isDangerous('menu', {}, { path: 'File > Delete' }), true)
  await tools.forget()
  assert.equal(await dangers.look({ window: 'w1' }), true, 'the first question, also after Stop')
  await allow('look', { window: 'w1' })
  assert.equal(await asks.file({ window: 'w2', file: '/a/clip.mp4' }), 'AION Bot wants to give the file "/a/clip.mp4" to shop.example in Safari')
  await assert.rejects(tools.file({ window: 'w2', file: '/a/clip.mp4' }), /has to allow/)
})

const FIRST = /^Let AION Bot work in your apps and websites\./

test('one yes is for every app and website, a risky press asks every time', async () => {
  await tools.forget()
  assert.match(await asks.look({ window: 'w1' }), FIRST)
  await assert.rejects(tools.look({ window: 'w1' }), /has to allow/)
  assert.equal((await allow('look', { window: 'w1' })).items.length, 2)
  assert.equal(await asks.look({ window: 'w1' }), null)
  assert.equal(await asks.press({ id: 'e1', how: 'press' }), null)
  assert.equal(await asks.press({ id: 'e2', how: 'press' }), 'AION Bot wants to press button "Send" in Mail')
  await assert.rejects(tools.press({ id: 'e2', how: 'press' }), /has to allow/)
  assert.equal((await allow('press', { id: 'e2', how: 'press' })).done, 'press')
  assert.match(await asks.press({ id: 'e2', how: 'press' }), /Send/)
  assert.equal(await asks.press({ id: 'e1, e1', how: 'press' }), null)
  assert.equal(await asks.press({ id: 'e1,e2', how: 'press' }), 'AION Bot wants to press button "Archive", button "Send" in Mail')
  await assert.rejects(asks.press({ id: 'e1,e3', how: 'press' }), /one window/)
  await assert.rejects(asks.press({ id: ',', how: 'press' }), /1 to 30/)
  assert.equal(await asks.look({ window: 'w2' }), null)
  assert.equal(await asks.open({ app: '', url: 'https://bank.example' }), null)
  assert.equal((await tools.status()).allowed, true)
})

test('opens only real apps and web addresses', async () => {
  await assert.rejects(asks.open({ url: 'file:///etc/passwd' }), /http/)
  await assert.rejects(asks.open({ url: 'nonsense' }), /http/)
  await assert.rejects(asks.open({}), /Give/)
  await assert.rejects(asks.open({ app: 'Nothing' }), /No app/)
  await assert.rejects(asks.open({ url: 'http://localhost:9999/' }), /AION itself/)
})

test('a yes counts only for what the user saw', async () => {
  await tools.forget()
  const reason = await asks.press({ id: 'e2', how: 'press' })
  setWorld({ items: { ...START.items, e2: { window: 'w1', kind: 'button', name: 'Delete' } } })
  await assert.rejects(tools.press({ id: 'e2', how: 'press' }, { allowed: reason }), /changed while the user was asked/)
  setWorld()
  assert.equal((await tools.status()).allowed, false)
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

test('damaged and old permissions count as none', async () => {
  await tools.forget()
  fs.writeFileSync(inHome('.aion/desktop.json'), '{broken')
  assert.match(await asks.look({ window: 'w1' }), FIRST)
  fs.writeFileSync(inHome('.aion/desktop.json'), '{"com.apple.mail":{"name":"Mail","until":9999999999999}}')
  assert.match(await asks.look({ window: 'w1' }), FIRST)
})

test('an agent waits for the user, and gets the result after the yes', { timeout: 60000 }, async t => {
  const aion = await startAion()
  t.after(() => aion.stop())
  const post = async (place, body) => (await fetch(`${aion.url}${place}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1', origin: aion.url }, body: JSON.stringify(body) })).json()
  const call = (name, input) => post(`/api/tools/desktop.${name}`, { input })
  const { approval } = await call('look', { window: 'w1' })
  assert.ok(approval)
  const [{ id, does }] = await (await fetch(`${aion.url}/api/approvals`)).json()
  assert.equal(id, approval)
  assert.match(does, FIRST)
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
