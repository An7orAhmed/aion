import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { createAccess } from '../apps/phone/server/access.js'
import { announceCommand, createAnnouncer, createLan, isNear, lanAddress } from '../apps/phone/server/lan.js'
import { messagesOf } from '../apps/phone/server/chats.js'
import { richText } from '../apps/phone/ui/mobile/text.js'

let files = 0
const fresh = options => createAccess({ file: inHome(`phone-${++files}.json`), ...options })
const quiet = { start() {}, stop() {}, isOn: () => false }

function ask(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, headers: { ...(method === 'POST' ? { 'x-aion': '1' } : {}), ...headers } }, async res => {
      let text = ''
      for await (const part of res) text += part
      resolve({ status: res.statusCode, headers: res.headers, text })
    })
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
}

test('a code works once, for five minutes and five tries', async () => {
  let time = 1e12
  const access = fresh({ now: () => time })
  await assert.rejects(access.pair({ code: '' }), /new code/)
  const { code } = access.makeCode()
  assert.match(code, /^\d{6}$/)
  const { token } = await access.pair({ code, name: 'My phone' })
  assert.equal((await access.check(token)).name, 'My phone')
  await assert.rejects(access.pair({ code }), /new code/)
  const late = access.makeCode().code
  time += 6 * 60 * 1000
  await assert.rejects(access.pair({ code: late }), /new code/)
  const guessed = access.makeCode().code
  for (let turn = 0; turn < 5; turn++) await assert.rejects(access.pair({ code: 'x' }), /Wrong/)
  await assert.rejects(access.pair({ code: guessed }), /new code/)
  time += 91 * 24 * 60 * 60 * 1000
  assert.equal(await access.check(token), null)
})

test('the token is never saved or shown, a removed phone is out', async () => {
  const access = fresh()
  const { token, device } = await access.pair({ code: access.makeCode().code })
  assert.ok(!fs.readFileSync(inHome(`phone-${files}.json`), 'utf8').includes(token))
  assert.ok(!JSON.stringify(await access.status()).includes('hash'))
  await access.remove(device.id)
  assert.equal(await access.check(token), null)
})

test('only the local network is near', () => {
  for (const address of ['192.168.0.5', '10.1.2.3', '172.20.0.1', '127.0.0.1']) assert.equal(isNear(address), true, address)
  for (const address of ['8.8.8.8', '172.32.0.1', '', undefined]) assert.equal(isNear(address), false, String(address))
  const item = (address, internal = false) => [{ family: 'IPv4', address, internal }]
  assert.equal(lanAddress({ lo0: item('127.0.0.1', true), utun3: item('10.8.0.2'), en0: item('192.168.0.9') }), '192.168.0.9')
  assert.equal(lanAddress({ lo0: item('127.0.0.1', true) }), null)
})

test('the name is told again when the address changes', t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  assert.deepEqual(announceCommand({ name: 'aion.local', port: 80, address: '192.168.0.9', isMac: true })[1].slice(-3), ['80', 'aion.local', '192.168.0.9'])
  let address = '192.168.0.9'
  const told = []
  const start = (bin, args) => {
    told.push(args.at(-1))
    return { once() {}, removeAllListeners() {}, kill: () => told.push('stop') }
  }
  const announcer = createAnnouncer({ name: 'aion.local', findAddress: () => address, start })
  announcer.start(80)
  t.mock.timers.tick(20000)
  address = '192.168.0.10'
  t.mock.timers.tick(20000)
  announcer.stop()
  if (announceCommand({ name: 'a', port: 1, address: 'b' })) assert.deepEqual(told, ['192.168.0.9', 'stop', '192.168.0.10', 'stop'])
})

test('the phone server gives nothing without pairing', async t => {
  const access = fresh()
  const calls = []
  const lan = createLan({ access, api: { 'GET home': () => ({ ok: true }), 'POST chats/:id/reply': ({ id, body }) => calls.push([id, body.text]) }, ports: [0], announcer: quiet })
  await lan.start()
  t.after(() => lan.stop())
  const port = lan.status().url.split(':').pop()
  const url = `http://127.0.0.1:${port}`
  assert.equal((await ask(url)).status, 200)
  assert.equal((await ask(`${url}/api/home`)).status, 401)
  assert.equal((await ask(`${url}/api/home`, { headers: { cookie: 'aion_phone=guess' } })).status, 401)
  assert.equal((await ask(url, { headers: { host: 'evil.example' } })).status, 421)
  const body = { code: access.makeCode().code }
  assert.equal((await ask(`${url}/api/pair`, { method: 'POST', body, headers: { origin: 'http://evil.example' } })).status, 403)
  assert.equal((await ask(`${url}/api/pair`, { method: 'POST', body, headers: { 'x-aion': '' } })).status, 403)
  const paired = await ask(`${url}/api/pair`, { method: 'POST', body })
  const [set] = paired.headers['set-cookie']
  assert.match(set, /HttpOnly; SameSite=Strict/)
  assert.ok(!paired.text.includes(set.split(/[=;]/)[1]))
  const headers = { cookie: set.split(';')[0] }
  assert.deepEqual(JSON.parse((await ask(`${url}/api/home`, { headers })).text), { ok: true })
  await ask(`${url}/api/chats/abc/reply`, { method: 'POST', headers, body: { text: 'hi' } })
  assert.deepEqual(calls, [['abc', 'hi']])
  for (const closed of ['/api/settings', '/api/file?path=~/.ssh/config', '/api/phone', '/apps/shell/ui/main.js', '/apps/../server.js', '/ws']) assert.equal((await ask(url + closed, { headers })).status, 404, closed)
  assert.equal((await ask(`${url}/api/chats/abc/reply`, { method: 'POST', headers, body: { text: 'x'.repeat(300000) } }).catch(() => ({ status: 413 }))).status, 413)
})

test('tool steps become one line, tool text stays on the computer', () => {
  assert.deepEqual(messagesOf([{ kind: 'user', text: 'a', t: 1 }, { kind: 'tool', text: 'secret', t: 2 }, { kind: 'result', text: 'secret', t: 3 }, { kind: 'tool', text: 'b', t: 4 }, { kind: 'text', text: 'done', t: 5 }]), [{ kind: 'user', text: 'a', t: 1 }, { kind: 'steps', count: 2, t: 2 }, { kind: 'text', text: 'done', t: 5 }])
})

test('chat text is safe and formatted', () => {
  const html = richText('# Hi\n\n**bold** `a<b` <img src=x onerror=1> [go](https://a.b/?q="x) [bad](javascript:1)\n\n- one\n- two\n\n```js\nif (a < b) `x`\n```\nend')
  assert.ok(!html.includes('<img'))
  for (const part of ['<h4>Hi</h4>', '<b>bold</b>', '<code>a&lt;b</code>', '<li>one</li><li>two</li>', '<pre>if (a &lt; b) `x`</pre>', '<p>end</p>', '&lt;img']) assert.ok(html.includes(part), `${part} in ${html}`)
  assert.ok(!html.includes('href="javascript'))
  assert.equal(richText("**If `a.local` doesn't open:** use `**x**`"), '<p><b>If <code>a.local</code> doesn&#39;t open:</b> use <code>**x**</code></p>')
  assert.equal(richText('[see `a`](https://a.b) \u00000\u0000'), '<p><a href="https://a.b" target="_blank" rel="noopener noreferrer">see <code>a</code></a> 0</p>')
})

test('AION on a phone in the page', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  const fake = inHome('.local/bin/claude')
  fs.mkdirSync(path.dirname(fake), { recursive: true })
  const say = line => `echo '${JSON.stringify(line)}'`
  fs.writeFileSync(fake, `#!/bin/sh\nread line\n${say({ type: 'system', subtype: 'init', session_id: 'session-1', model: 'm' })}\n${say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello **phone**' }] } })}\n${say({ type: 'result', subtype: 'success', is_error: false, result: 'Hello', session_id: 'session-1' })}\n`, { mode: 0o755 })
  fs.mkdirSync(inHome('Work/garden'), { recursive: true })
  process.env.PHONE_PORT = '0'
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await page.resize(360, 740)
  const call = (name, body) => fetch(`${aion.url}/api/${name}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body || {}) }).then(res => res.json())
  await call('workspace/pin', { path: inHome('Work/garden') })
  assert.equal((await (await fetch(`${aion.url}/api/phone`)).json()).running, false)
  const { url } = await call('phone', { on: true })
  const phone = `http://127.0.0.1:${url.split(':').pop()}`
  const text = selector => page.run(`return document.querySelector('${selector}')?.textContent || ''`)
  const { code } = await call('phone/code')
  await page.run(`location.href = '${phone}/#${code}'`)
  await until(() => page.run('return document.querySelector("#code")?.value'), 'the code from the link')
  assert.equal(await page.run('return location.hash'), '')
  await page.run('document.querySelector(".join").requestSubmit()')

  await t.test('has two tabs, chat and projects', async () => {
    await until(() => text('nav'), 'the tabs')
    assert.deepEqual(await page.run('return [...document.querySelectorAll("nav button")].map(el => el.textContent.trim())'), ['Chat', 'Projects'])
    await page.run('document.querySelector("nav [data-tab=projects]").click()')
    assert.match(await text('#projects'), /garden/)
  })
  await t.test('the chat page picks a project and goes back to it', async () => {
    await page.run('document.querySelector("nav [data-tab=chat]").click(); document.querySelector("#target").click(); document.querySelector("[data-project$=garden]").click()')
    assert.match(await text('#target'), /garden/)
    await page.run('document.querySelector("#target").click(); document.querySelector("[data-project=\'\']").click()')
    assert.match(await text('#target'), /Auto/)
    await page.run('document.querySelector("nav [data-tab=projects]").click()')
  })
  await t.test('a tap on a project starts the chat there and shows the answer', async () => {
    await page.run('document.querySelector("[data-project$=garden]").click()')
    assert.match(await text('header'), /garden/)
    await page.run('document.querySelector("textarea").value = "Water it"; document.querySelector(".composer").requestSubmit()')
    await until(() => page.run('return document.querySelector("#thread .msg:not(.mine) b")?.textContent === "phone"'), 'the answer')
    const [run] = await (await fetch(`${aion.url}/api/runs`)).json()
    assert.deepEqual([run.title, run.permission, run.project.endsWith('Work/garden')], ['Water it', 'auto', true])
  })
  await t.test('fits a small screen', async () => {
    if (process.env.AION_SHOTS) fs.writeFileSync(`${process.env.AION_SHOTS}/mobile.png`, await page.shot())
    assert.equal(await page.run('return document.documentElement.scrollWidth <= 360'), true)
  })
  await t.test('the reply box sits on the keyboard without a gap', async () => {
    const layout = (height, top) => page.run(`
      const keyboard = window.visualViewport
      Object.defineProperties(keyboard, { height: { value: ${height}, configurable: true }, pageTop: { value: ${top}, configurable: true } })
      keyboard.dispatchEvent(new Event('resize'))
      const box = document.querySelector('.composer').getBoundingClientRect()
      return { bottom: Math.round(box.bottom + scrollY), top: Math.round(document.querySelector('header').getBoundingClientRect().top + scrollY), tabs: document.querySelector('nav').offsetHeight > 0 }`)
    assert.equal(await page.run('return document.querySelector("meta[name=viewport]").content.includes("interactive-widget")'), false)
    const before = await layout(740, 0)
    assert.equal(before.tabs, true)
    await page.run('document.querySelector(".composer textarea").focus()')
    assert.deepEqual(await layout(400, 0), { bottom: 400, top: 0, tabs: false })
    assert.deepEqual(await layout(400, 120), { bottom: 520, top: 120, tabs: false })
    assert.deepEqual(await layout(740, 0), before)
    assert.deepEqual((await layout(660, 0)).tabs, true)
    await layout(740, 0)
  })
  await t.test('a removed phone must pair again', async () => {
    const { devices } = await (await fetch(`${aion.url}/api/phone`)).json()
    await call('phone/remove', { id: devices[0].id })
    await until(() => text('.join'), 'the pairing page')
  })
})
