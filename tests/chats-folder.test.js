import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const CHATS = '~/Public/AION/Chats'
const CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs')
const say = line => console.log(JSON.stringify(line))
if (!process.argv.includes('--input-format')) {
  const ask = fs.readFileSync(0, 'utf8')
  const request = ask.split('"""')[1] || ''
  if (request.includes('unclear')) return console.log('no idea')
  console.log(JSON.stringify(request.includes('studio page') ? { pick: [1], general: false } : { pick: [], general: true }))
  return
}
require('node:readline').createInterface({ input: process.stdin }).once('line', line => {
  const text = JSON.parse(line).message.content
  fs.appendFileSync(process.env.HOME + '/seen.jsonl', JSON.stringify({ text, cwd: process.cwd(), isResumed: process.argv.includes('--resume') }) + '\\n')
  say({ type: 'system', subtype: 'init', session_id: 'session-' + Date.now(), cwd: process.cwd(), model: 'claude-test' })
  if (text.includes('slow')) return setTimeout(() => process.exit(0), 20000)
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'The answer is 42' }] } })
  say({ type: 'result', usage: {}, duration_ms: 5 })
  process.exit(0)
})
`

test('chats without a project', { timeout: 90000 }, async t => {
  for (const dir of ['.local/bin', 'Work/aion', 'Work/garden', 'Big']) fs.mkdirSync(inHome(dir), { recursive: true })
  fs.writeFileSync(inHome('.local/bin/claude'), CLAUDE, { mode: 0o755 })
  const aion = await startAion()
  t.after(() => aion.stop())
  const call = async (url, body) => {
    const res = await fetch(`${aion.url}/api/${url}`, { method: body ? 'POST' : 'GET', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const projects = ['aion', 'garden'].map(name => ({ path: `~/Work/${name}`, name, types: ['node'] }))
  for (const { path: place } of projects) await call('workspace/pin', { path: place })
  const route = async (prompt, list = projects) => (await call('chat/route', { prompt, projects: list, focus: '~/Work/aion' })).body
  const seen = () => fs.readFileSync(inHome('seen.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const isDone = async id => (await call(`runs/${id}`)).body.run.status === 'done'
  let id

  await t.test('the name AION alone does not pick the project aion', async () => {
    assert.equal((await route('aion what can you do?')).project, CHATS)
    assert.equal((await route('aion fix the studio page')).project, '~/Work/aion')
    assert.equal((await route('aion water the garden')).project, '~/Work/garden')
    assert.equal((await route('look in ~/Work/aion')).project, '~/Work/aion')
    assert.equal((await route('hello', [])).project, CHATS)
  })
  await t.test('an unsure pick offers the chats', async () => {
    const { project, candidates } = await route('something unclear')
    assert.deepEqual([project, candidates], [null, ['~/Work/aion', CHATS]])
  })
  await t.test('the chat runs in the chats folder, which is not a project', async () => {
    assert.ok(!fs.existsSync(inHome('Public/AION/Chats')))
    const { body: [run] } = await call('runs', { agent: 'claude', project: CHATS, prompt: 'What is the answer?' })
    id = run.id
    assert.deepEqual([run.project, run.isChat], [CHATS, true])
    await until(() => isDone(id), 'the answer')
    assert.equal(seen().at(-1).cwd, inHome('Public/AION/Chats'))
    const session = inHome('.claude/projects/chats/11111111-1111-4111-8111-111111111111.jsonl')
    fs.mkdirSync(path.dirname(session), { recursive: true })
    fs.writeFileSync(session, `${JSON.stringify({ type: 'user', cwd: inHome('Public/AION/Chats'), sessionId: 'x', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Hi' } })}\n`)
    await until(async () => (await call('sessions')).body.some(({ project }) => project?.endsWith('/Chats')), 'the session', 40)
    assert.deepEqual((await call('projects/known')).body.map(item => item.path || item).filter(place => /Chats/.test(place)), [])
    assert.deepEqual((await call('workspace')).body.projects.filter(({ path: place }) => /Chats/.test(place)), [])
  })
  await t.test('a chat goes on after the output folder moved', async () => {
    assert.equal((await call('output', { dir: inHome('Big') })).status, 200)
    await call(`runs/${id}/reply`, { text: 'and now?' })
    await until(() => seen().length === 2, 'the reply')
    await until(() => isDone(id), 'the second answer')
    const last = seen().at(-1)
    assert.deepEqual([last.cwd, last.isResumed], [inHome('Big/AION/Chats'), false])
    for (const part of ['The answer is 42', 'and now?']) assert.equal(last.text.split(part).length, 2, part)
    await call(`runs/${id}/reply`, { text: 'more' })
    await until(() => seen().length === 3, 'the third turn')
    assert.equal(seen().at(-1).isResumed, true)
    await until(() => isDone(id), 'the third answer')
  })
  await t.test('the folder stays while a chat works', async () => {
    await call(`runs/${id}/reply`, { text: 'slow work' })
    assert.equal((await call('output', { dir: '' })).status, 409)
    await call(`runs/${id}/stop`, {})
  })
  await t.test('the bubble starts there and My PC lists it', { skip: NO_BROWSER }, async t => {
    const page = await startBrowser()
    t.after(() => page.stop())
    await page.go(`${aion.url}/#/home`)
    await until(() => page.run('return document.querySelectorAll(".node[data-node^=\\"p:\\"]").length === 2'), 'the projects')
    const ask = text => page.run(`
      const box = document.querySelector('.chathead')
      if (!box.classList.contains('open')) document.querySelector('.ch-fab').click()
      document.querySelector('.ch-form textarea').value = ${JSON.stringify(text)}
      document.querySelector('.ch-form').requestSubmit()`)
    await ask('something unclear')
    await until(() => page.run('return [...document.querySelectorAll("[data-chpick]")].some(el => el.textContent.trim() === "Chats")'), 'the question')
    if (process.env.AION_SHOT) fs.writeFileSync(process.env.AION_SHOT, await page.shot())
    await page.run('[...document.querySelectorAll("[data-chpick]")].find(el => el.textContent.trim() === "Chats").click()')
    await until(async () => (await call('runs')).body[0].title === 'something unclear', 'the chat')
    assert.equal((await call('runs')).body[0].project, '~/Big/AION/Chats')
    await page.run('const { openHomePanel } = await import("/apps/projects/ui/home.js"); openHomePanel(null)')
    await until(() => page.run('return document.querySelector("#pppcchats")?.textContent.includes("something unclear")'), 'the list')
    if (process.env.AION_SHOT) fs.writeFileSync(process.env.AION_SHOT.replace('.png', '2.png'), await page.shot())
  })
})
