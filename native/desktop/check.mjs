import assert from 'node:assert/strict'
import http from 'node:http'
import { asks, tools } from '../../apps/desktop/server/index.js'

const PAGE = `<!doctype html><meta charset="utf-8"><title>AION check</title><h1>Desktop check</h1>
<label>Your name <input id="name"></label><input type="password" aria-label="Secret">
<select aria-label="Color"><option>Red</option><option>Green</option></select>
<label><input type="checkbox"> Remember</label>
<textarea aria-label="Note"></textarea><div contenteditable role="textbox" aria-label="Rich" style="border:1px solid;min-height:20px"></div>
<button onclick="out.textContent='Hello '+document.querySelector('#name').value+' '+document.querySelector('select').value">Greet</button>
<button onclick="out.textContent='Sent'">Send</button><button disabled>Off</button>
<form onsubmit="out.textContent='Searched '+q.value;return false"><input id="q" aria-label="Search relay-box"></form><p id="out">Nothing yet</p>
<div style="height:3000px"></div><button onclick="out.textContent='Bottom'">Far away</button>`
await tools.forget()
const wanted = process.argv.slice(2)
const targets = wanted.length ? wanted : ['Safari', 'Google Chrome']
const server = http.createServer((req, res) => res.setHeader('content-type', 'text/html').end(PAGE))
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const url = `http://127.0.0.1:${server.address().port}/`
const times = {}
let failed = 0

async function use(op, input) {
  const full = { look: { from: 0, limit: 60, all: false }, press: { how: 'press' }, write: { enter: false }, key: { times: 1 }, wait: { gone: false, seconds: 10 }, read: { from: 0, limit: 4000 } }[op]
  const ready = { ...full, ...input }
  const reason = await asks[op](ready)
  const at = performance.now()
  const out = await tools[op](ready, { allowed: reason })
  ;(times[op] ||= []).push(Math.round(performance.now() - at))
  return { ...out, reason }
}
async function step(name, work) {
  try {
    const note = await work()
    console.log(`ok    ${name}${typeof note === 'string' ? `  ${note}` : ''}`)
  } catch (error) {
    failed++
    console.log(`FAIL  ${name}  ${error.message.split('\n').slice(0, 4).join(' ')}`)
  }
}

for (const app of targets) {
  console.log(`\n${app}`)
  let window
  const find = async words => {
    const { items } = await use('look', { window, find: words })
    assert.ok(items.length, `nothing for ${words}`)
    return items[0].split(' ')[0]
  }
  const said = async text => assert.ok((await use('wait', { window, find: text, seconds: 4 })).ok, `no "${text}" on the page`)
  await step('opens the page and asks once', async () => {
    const out = await use('open', { app, url })
    assert.match(String(out.reason), app === targets[0] ? /Let AION Bot work/ : /^null$/)
    assert.ok(out.window, JSON.stringify(out))
    window = out.window
  })
  if (!window) continue
  await step('looks at the whole window', async () => {
    const out = await use('look', { window })
    assert.equal(out.reason, null)
    assert.ok(!out.items.some(item => item.includes('Far away')), 'shows what is out of view')
    return `${out.items.length} items, about ${Math.round(JSON.stringify(out).length / 4)} tokens`
  })
  await step('writes in a field', async () => {
    await use('write', { id: await find('field name'), text: 'Rahim রহিম' })
  })
  await step('picks a choice', async () => use('write', { id: await find('choice color'), text: 'Green' }))
  await step('the page heard both', async () => {
    const out = await use('press', { id: await find('button greet') })
    assert.equal(out.reason, null)
    await said('Hello Rahim রহিম Green')
    return `answer about ${Math.round(JSON.stringify(out).length / 4)} tokens`
  })
  await step('writes a long note', async () => use('write', { id: await find('field note'), text: 'line one\nline two' }))
  await step('writes in a rich field', async () => use('write', { id: await find('field rich'), text: 'rich text' }))
  await step('switches a check', async () => {
    await use('press', { id: await find('check remember') })
    assert.match((await use('look', { window, find: 'check remember' })).items[0], / on/)
  })
  await step('searches with Enter', async () => {
    await use('write', { id: await find('field relay-box'), text: 'relay', enter: true })
    await said('Searched relay')
  })
  await step('asks before Send', async () => {
    const id = await find('button send')
    assert.match(await asks.press({ id, how: 'press' }), /press button "Send"/)
    await assert.rejects(tools.press({ id, how: 'press' }, {}), /has to allow/)
    await assert.rejects(tools.press({ id, how: 'press' }, { allowed: 'something else' }), /changed/)
  })
  await step('never writes a password', async () => {
    const id = await find('password secret')
    await assert.rejects(use('write', { id, text: 'x' }), /typed by the user/)
  })
  await step('refuses a disabled button', async () => assert.rejects(use('press', { id: await find('button off') }), /disabled/))
  await step('scrolls to the bottom and presses there', async () => {
    const id = await find('far away')
    await use('scroll', { window: id, to: 'down' })
    assert.ok((await use('look', { window })).items.some(item => item.includes('Far away')), 'not in view')
    await use('press', { id })
    await said('Bottom')
  })
  await step('finds several things at once', async () => {
    const { items } = await use('look', { window, find: 'field note, button greet, check remember' })
    assert.deepEqual(items.map(item => item.split(' ')[1]), ['field', 'button', 'check'])
  })
  await step('scrolls to the top', async () => {
    await use('scroll', { window, to: 'top' })
    assert.ok(!(await use('look', { window })).items.some(item => item.includes('Far away')), 'still at the bottom')
  })
  await step('reads the text', async () => assert.match((await use('read', { window })).text, /Desktop check/))
  await step('lists a menu', async () => assert.ok((await use('menu', { window, path: 'File' })).items.length > 3))
  await step('closes its own tab', async () => {
    assert.ok((await use('look', { window })).page.startsWith(url), 'another page is in front')
    await use('key', { window, keys: 'cmd+w' })
  })
}

if (!wanted.length) {
  console.log('\nCalculator')
  await step('adds 12 and 30', async () => {
    const { window } = await use('open', { app: 'Calculator' })
    const { items } = await use('look', { window, limit: 300 })
    const idOf = name => items.find(item => item.toLowerCase().includes(`"${name}"`))?.split(' ')[0]
    const ids = ['all clear', '1', '2', 'add', '3', '0', 'equals'].map(idOf)
    assert.ok(ids.slice(1).every(Boolean), `missing in ${items.slice(-60).join(' | ')}`)
    await use('press', { id: ids.filter(Boolean).join(',') })
    const { text } = await use('read', { window })
    assert.match(text, /42/, text)
  })
}
await tools.forget()
server.close()
console.log(`\nMilliseconds: ${Object.entries(times).map(([op, list]) => `${op} ${list.sort((a, b) => a - b)[list.length >> 1]}`).join(', ')}`)
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
