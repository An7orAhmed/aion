import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { inHome } from './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'

const CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs')
const say = line => console.log(JSON.stringify(line))
if (!process.argv.includes('--input-format')) process.exit(0)
require('node:readline').createInterface({ input: process.stdin }).once('line', line => {
  const wanted = /make (\\w+)/.exec(line)
  if (wanted) fs.writeFileSync('result.txt', wanted[1])
  say({ type: 'system', subtype: 'init', session_id: 'session-1', cwd: process.cwd(), model: 'claude-test' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Finished the flux capacitor' }] } })
  say({ type: 'result', usage: {}, duration_ms: 5 })
  process.exit(0)
})
`

test('chat work is checked, and shown in Chrome', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 90000 }, async t => {
  const write = (name, text, options) => {
    fs.mkdirSync(path.dirname(inHome(name)), { recursive: true })
    fs.writeFileSync(inHome(name), text, options)
  }
  write('.local/bin/claude', CLAUDE, { mode: 0o755 })
  write('shop/result.txt', 'good')
  write('shop/tests/result.test.js', "import test from 'node:test'\nimport assert from 'node:assert'\nimport fs from 'node:fs'\ntest('result', () => assert.equal(fs.readFileSync('result.txt', 'utf8'), 'good'))\n")
  write('shop/package.json', '{"type":"module"}')
  write('.aion/lessons/circuit.md', '- Pour last\n')
  write('.aion/knowledge/parts.md', '- NE555\n')
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const call = async (method, url, body) => {
    const res = await fetch(`${aion.url}${url}`, { method, headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    return { status: res.status, ...await res.json() }
  }
  const events = async id => (await call('GET', `/api/runs/${id}`)).events
  const checksOf = async id => (await events(id)).filter(({ kind }) => kind === 'check')
  const [{ id }] = Object.values(await call('POST', '/api/runs', { agent: 'claude', project: '~/shop', prompt: 'make bad' })).filter(item => item?.id)

  await t.test('a broken result fails, a repaired one passes, an answer is not checked', async () => {
    await until(async () => (await checksOf(id)).length === 1, 'the first check', 30)
    const [first] = await checksOf(id)
    assert.equal(first.state, 'failed')
    assert.ok(first.checks.some(({ name, state, detail }) => name === 'node tests' && state === 'failed' && detail))
    await call('POST', `/api/runs/${id}/reply`, { text: 'make good' })
    await until(async () => (await checksOf(id)).length === 2, 'the second check', 30)
    assert.equal((await checksOf(id))[1].state, 'passed')
    await call('POST', `/api/runs/${id}/reply`, { text: 'thanks' })
    await until(async () => (await events(id)).filter(({ kind }) => kind === 'done').length === 3, 'the answer')
    await new Promise(resolve => setTimeout(resolve, 2500))
    assert.equal((await checksOf(id)).length, 2)
  })
  await t.test('agents find the chat again', async () => {
    const { result } = await call('POST', '/api/tools/ai-agents.search', { input: { q: 'flux capacitor' } })
    assert.equal(result.results[0].run, id)
  })
  await t.test('its own window shows both checks and takes a file anywhere', async () => {
    await page.run(`location.href = ${JSON.stringify(`${aion.url}/?popout=run&id=${id}`)}`)
    await until(() => page.run('return document.querySelectorAll(".run-check").length === 2 && Boolean(document.querySelector(".run-reply textarea"))'), 'the chat')
    assert.deepEqual(await page.run('return [...document.querySelectorAll(".run-check")].map(item => [item.open, item.querySelector("summary").textContent.trim()])'), [[true, 'Checks failed2'], [false, 'Checks passed2']])
    const outside = await page.run(`
      const chat = document.querySelector('.run-panel')
      const place = [...document.querySelectorAll('.drawer-head, .drawer header, .drawer, body')].find(item => !chat.contains(item))
      const data = new DataTransfer()
      data.items.add(new File(['hello'], 'note.txt', { type: 'text/plain' }))
      for (const kind of ['dragover', 'drop']) place.dispatchEvent(new DragEvent(kind, { dataTransfer: data, bubbles: true, cancelable: true }))
      return Boolean(place)`)
    assert.equal(outside, true)
    await until(() => page.run('return document.querySelector(".run-reply .attach-list")?.textContent.includes("note.txt")'), 'the file')
  })
  await t.test('knowledge and lessons are listed, opened and deleted', async () => {
    await page.go(`${aion.url}/#/agents`)
    const rows = () => page.run('return [...document.querySelectorAll("#learned + .grid .item")].map(item => item.dataset.title)')
    assert.deepEqual(await until(async () => (await rows()).length && rows(), 'the lists'), ['parts', 'circuit'])
    assert.match((await call('GET', '/api/file?path=~/.aion/lessons/circuit.md')).content, /Pour last/)
    assert.equal((await call('DELETE', '/api/memory', { path: '~/.aion/settings.md' })).status, 400)
    assert.equal((await call('DELETE', '/api/memory', { path: '~/.aion/lessons/circuit.md' })).status, 200)
    assert.equal(fs.existsSync(inHome('.aion/lessons/circuit.md')), false)
  })
  await t.test('both switches are saved from the page', async () => {
    await page.run('location.hash = "#/insights"')
    await until(() => page.run('return Boolean(document.querySelector("[data-act=settings]"))'), 'insights')
    await page.run('document.querySelector("[data-act=settings]").click()')
    await until(() => page.run('return Boolean(document.querySelector("#budgetstop"))'), 'the budgets')
    await page.run('document.querySelector("#budgetstop").click(); document.querySelector("#ok").click()')
    await until(async () => (await call('GET', '/api/settings')).budgetStop === true, 'the setting')
  })
})
