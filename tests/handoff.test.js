import './home.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { fullHandoff, shortHandoff, SHORT_CHARS, withoutHandoff } from '../apps/ai-agents/server/handoff.js'

const user = text => ({ kind: 'user', text })
const answer = text => ({ kind: 'text', text, agent: 'claude' })
const tool = (name, text) => ({ kind: 'tool', name, text })

test('a continued chat is named by the new message, not by the handoff', () => {
  for (const make of [() => shortHandoff([user('Old goal'), answer('Done')], 'claude'), () => fullHandoff([user('Old goal'), answer('Done')], 'claude', 'codex')]) assert.equal(withoutHandoff(`${make()}Add a relay`), 'Add a relay')
  assert.equal(withoutHandoff('New message from the user:\nhello'), 'New message from the user:\nhello')
})

test('a short handoff keeps the goal, the changed files and the latest messages', () => {
  const text = shortHandoff([user('Build the pump timer'), tool('Write', '/x/pump.js'), tool('Edit', '/x/pump.js'), tool('Read', '/x/other.js'), answer('Timer works'), user('Now add a relay'), answer('Relay added')], 'claude')
  for (const part of ['Build the pump timer', 'Timer works', 'Now add a relay', 'Relay added']) assert.equal(text.split(part).length, 2, part)
  assert.equal(text.split('/x/pump.js').length, 2)
  assert.doesNotMatch(text, /other\.js/)
  assert.ok(text.indexOf('Now add a relay') < text.indexOf('Relay added'))
})

test('it stays short for a huge chat and keeps the newest part', () => {
  const events = Array.from({ length: 400 }, (_, index) => [user(`question ${index} ${'a'.repeat(3000)}`), tool('Edit', `/x/${index}-${'f'.repeat(300)}.js`), answer(`answer ${index} ${'b'.repeat(9000)}`)]).flat()
  const text = shortHandoff(events, 'claude')
  assert.ok(text.length <= SHORT_CHARS, String(text.length))
  for (const part of ['question 0 ', 'question 399 ', 'answer 399 ', '/x/399-']) assert.ok(text.includes(part), part)
  assert.ok(!text.includes('answer 200 '))
})

test('an empty chat has no handoff', () => assert.equal(shortHandoff([tool('Read', '/x')], 'claude'), null))

const CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs')
const say = line => console.log(JSON.stringify(line))
if (!process.argv.includes('--input-format')) process.exit(0)
require('node:readline').createInterface({ input: process.stdin }).once('line', line => {
  const text = JSON.parse(line).message.content
  fs.appendFileSync(process.env.HOME + '/seen.jsonl', JSON.stringify({ text, isResumed: process.argv.includes('--resume') }) + '\\n')
  say({ type: 'system', subtype: 'init', session_id: 'session-' + Date.now(), cwd: process.cwd(), model: 'claude-test' })
  if (text.includes('slow')) return setTimeout(() => process.exit(0), 20000)
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'The answer is 42' }] } })
  say({ type: 'result', usage: {}, duration_ms: 5 })
  process.exit(0)
})
`

test('a fresh start in a real chat', { timeout: 90000 }, async t => {
  fs.mkdirSync(path.dirname(inHome('.local/bin/claude')), { recursive: true })
  fs.mkdirSync(inHome('shop'))
  fs.writeFileSync(inHome('.local/bin/claude'), CLAUDE, { mode: 0o755 })
  const aion = await startAion()
  t.after(() => aion.stop())
  const call = async (url, body) => {
    const res = await fetch(`${aion.url}${url}`, { method: body ? 'POST' : 'GET', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const seen = () => fs.readFileSync(inHome('seen.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const { body: [{ id }] } = await call('/api/runs', { agent: 'claude', project: '~/shop', prompt: 'What is the answer?' })
  const isDone = async () => (await call(`/api/runs/${id}`)).body.run.status === 'done'
  const send = async text => {
    const { status } = await call(`/api/runs/${id}/reply`, { text })
    await until(isDone, text)
    return status
  }
  await until(isDone, 'the first answer')

  await t.test('the next message starts a new session with the summary, once', async () => {
    await send('go on')
    assert.equal((await call(`/api/runs/${id}/reply`, { text: '/fresh' })).status, 200)
    assert.equal(seen().length, 2)
    await send('and now?')
    await send('last one')
    const [, second, third, fourth] = seen()
    assert.deepEqual([second, third, fourth].map(({ isResumed }) => isResumed), [true, false, true])
    for (const part of ['What is the answer?', 'The answer is 42', 'and now?']) assert.ok(third.text.includes(part), part)
    assert.equal(fourth.text, 'last one')
  })
  await t.test('clear after a fresh start sends no summary', async () => {
    await call(`/api/runs/${id}/reply`, { text: '/fresh' })
    await call(`/api/runs/${id}/reply`, { text: '/clear' })
    await send('alone')
    assert.equal(seen().at(-1).text, 'alone')
  })
  await t.test('the button shows on a big chat and works', { skip: NO_BROWSER }, async t => {
    const page = await startBrowser()
    t.after(() => page.stop())
    await page.go(`${aion.url}/#/home`)
    await page.run(`location.href = ${JSON.stringify(`${aion.url}/?popout=run&id=${id}`)}`)
    await until(() => page.run('return Boolean(document.querySelector(".run-reply textarea"))'), 'the chat')
    assert.equal(await page.run('return Boolean(document.querySelector("[data-act=runFresh]"))'), false)
    const html = await page.run(`
      const { cacheWarn } = await import('/apps/ai-agents/ui/runs.js')
      const chat = (tokens, at) => cacheWarn({ tokens, at, ttl: 300000 }, ${JSON.stringify(id)})
      document.querySelector('[data-cachewarn]').innerHTML = chat(250000, Date.now())
      return [chat(250000, Date.now()), chat(90000, 1), chat(9000, 1)].map(text => text.includes('runFresh'))`)
    assert.deepEqual(html, [true, true, false])
    await page.run('document.querySelector("[data-act=runFresh]").click()')
    await until(async () => (await call(`/api/runs/${id}`)).body.events.at(-1).text?.startsWith('Fresh start'), 'the fresh start')
  })
  await t.test('a working chat is not cut', async () => {
    await call(`/api/runs/${id}/reply`, { text: 'slow work' })
    await until(async () => (await call(`/api/runs/${id}`)).body.run.status === 'running', 'the work')
    assert.equal((await call(`/api/runs/${id}/reply`, { text: '/fresh' })).status, 409)
    await call(`/api/runs/${id}/stop`, {})
  })
})
