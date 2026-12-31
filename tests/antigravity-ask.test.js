import { inHome } from './home.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { startAion, until } from './browser.js'

const AGY = `#!/usr/bin/env node
const fs = require('node:fs')
const say = (event, body) => console.log(JSON.stringify({ event, [event]: body }))
const args = process.argv.slice(2)
if (!args.includes('--input-format')) process.exit(0)
const settings = args.includes('--settings') ? JSON.parse(args[args.indexOf('--settings') + 1]) : null
require('node:readline').createInterface({ input: process.stdin }).once('line', line => {
  const text = JSON.parse(line).message.content
  fs.appendFileSync(process.env.HOME + '/seen.jsonl', JSON.stringify({ text, settings, isResumed: args.includes('--conversation') }) + '\\n')
  say('init', { conversation_id: 'talk-1', cwd: process.cwd() })
  const isBlocked = !settings && !text.includes('hello')
  const CommandLine = text.includes('two lines') ? 'echo a\\necho b' : 'make film.mp4 (v2)'
  if (isBlocked) say('step_update', { step_type: 'tool', state: 'ERROR', tool_name: 'run_command', tool_info: { name: 'run_command', parameters: { CommandLine }, error: { message: 'permission check failed for unsandboxed: user denied permission to run command' } } })
  say('result', { status: 'SUCCESS', usage: {}, duration_seconds: 1, ...(isBlocked ? { denied_actions: [{ action: 'command', display_name: 'Bash' }] } : {}) })
  process.exit(0)
})
`

test('a refused Antigravity command waits for the user', { timeout: 60000 }, async t => {
  fs.mkdirSync(inHome('.local/bin'), { recursive: true })
  fs.mkdirSync(inHome('.gemini/antigravity-cli'), { recursive: true })
  fs.mkdirSync(inHome('shop'))
  fs.writeFileSync(inHome('.local/bin/agy'), AGY, { mode: 0o755 })
  fs.writeFileSync(inHome('.gemini/antigravity-cli/settings.json'), JSON.stringify({ permissions: { deny: ['command(sudo)'] } }))
  const aion = await startAion()
  t.after(() => aion.stop())
  const call = async (url, body) => {
    const res = await fetch(`${aion.url}${url}`, { method: body ? 'POST' : 'GET', headers: { 'x-aion': '1', origin: aion.url, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }
  const seen = () => fs.readFileSync(inHome('seen.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  const runOf = async id => (await call(`/api/runs/${id}`)).body.run
  const ended = async (id, count) => {
    await until(async () => seen().length === count && !(await runOf(id)).running && !['queued', 'running'].includes((await runOf(id)).status), `turn ${count}`)
    return runOf(id)
  }
  const start = async (prompt, count) => {
    const { body: [{ id }] } = await call('/api/runs', { agent: 'antigravity', project: '~/shop', prompt })
    return ended(id, count)
  }

  const run = await start('make the film', 1)
  assert.equal(run.status, 'failed')
  assert.match(run.error, /Bash/)
  assert.equal(run.asks.length, 1)
  assert.equal(run.asks[0].text, 'make film.mp4 (v2)')

  assert.equal((await call(`/api/runs/${run.id}/answer`, { askId: run.asks[0].id, allow: true })).status, 200)
  const done = await ended(run.id, 2)
  assert.equal(done.status, 'done')
  assert.equal(done.asks?.length || 0, 0)
  const { settings, isResumed, text } = seen()[1]
  assert.equal(isResumed, true)
  assert.match(text, /make film\.mp4 \(v2\)/)
  assert.deepEqual(settings.permissions.allow, ['command(regex:make film\\.mp4 \\(v2\\))'])
  assert.deepEqual(settings.permissions.deny, ['command(sudo)', 'command(regex:make film\\.mp4 \\(v2\\) .+)'])

  await call(`/api/runs/${run.id}/reply`, { text: 'again' })
  const again = await ended(run.id, 3)
  assert.equal(seen()[2].settings, null, 'the yes counts for one turn')
  assert.equal(again.status, 'failed')

  assert.equal((await call(`/api/runs/${run.id}/answer`, { askId: again.asks[0].id, allow: false })).status, 200)
  assert.equal((await runOf(run.id)).asks.length, 0)
  assert.equal(seen().length, 3, 'a no starts nothing')

  await call(`/api/runs/${run.id}/reply`, { text: 'again' })
  const open = await ended(run.id, 4)
  await call(`/api/runs/${run.id}/reply`, { text: 'hello' })
  const moved = await ended(run.id, 5)
  assert.equal(moved.status, 'done')
  assert.equal(moved.asks.length, 0, 'a new message closes the old question')
  assert.equal((await call(`/api/runs/${run.id}/answer`, { askId: open.asks[0].id, allow: true })).status, 409)

  const lines = await start('two lines', 6)
  assert.equal(lines.status, 'failed')
  assert.equal(lines.asks.length, 0, 'a command that cannot be named exactly is not offered')

  fs.writeFileSync(inHome('.gemini/antigravity-cli/settings.json'), '{broken')
  const last = await start('make the film', 7)
  await call(`/api/runs/${last.id}/answer`, { askId: last.asks[0].id, allow: true })
  await until(async () => /damaged/.test((await runOf(last.id)).error), 'the damaged settings')
  assert.equal(seen().length, 7, 'own deny rules are never dropped')
})
