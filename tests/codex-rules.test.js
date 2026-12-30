import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { startAion, until } from './browser.js'

const FAKE_CODEX = `#!${process.execPath}
const fs = require('fs')
const say = message => process.stdout.write(JSON.stringify(message) + '\\n')
require('readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  const thread = { id: 'thread-1' }
  const turn = { id: 'turn-1', status: 'completed' }
  if (method === 'turn/start') fs.appendFileSync(${JSON.stringify(inHome('turns.jsonl'))}, JSON.stringify(params.input) + '\\n')
  say({ id, result: method.startsWith('thread/') ? { thread, model: 'fake', cwd: '/' } : { turn } })
  if (method === 'turn/start') say({ method: 'turn/completed', params: { threadId: thread.id, turn } })
})
`

test('an open Codex chat gets the project rules again only after they changed', { timeout: 60000 }, async t => {
  const project = inHome('MyWork/shop')
  fs.mkdirSync(project, { recursive: true })
  fs.mkdirSync(inHome('.local/bin'), { recursive: true })
  fs.writeFileSync(inHome('.local/bin/codex'), FAKE_CODEX, { mode: 0o755 })
  fs.writeFileSync(`${project}/CLAUDE.md`, 'Prices are in taka')
  const aion = await startAion()
  t.after(() => aion.stop())
  const post = async (path, body) => {
    const res = await fetch(`${aion.url}${path}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    assert.ok(res.ok, await res.clone().text())
    return res.json()
  }
  const turns = () => fs.existsSync(inHome('turns.jsonl')) ? fs.readFileSync(inHome('turns.jsonl'), 'utf8').trim().split('\n') : []
  const idle = async count => until(async () => {
    const data = await (await fetch(`${aion.url}/api/runs/${id}`)).json()
    return turns().length === count && !['queued', 'running'].includes((data.run || data).status)
  }, `turn ${count}`)
  const [{ id }] = await post('/api/runs', { agent: 'codex', project, prompt: 'one' })
  await idle(1)
  await post(`/api/runs/${id}/reply`, { text: 'two' })
  await idle(2)
  fs.writeFileSync(`${project}/CLAUDE.md`, 'Prices are in dollars')
  await post(`/api/runs/${id}/reply`, { text: 'three' })
  await idle(3)
  const [first, second, third] = turns()
  assert.doesNotMatch(first + second, /Prices are in/)
  assert.match(third, /three[\s\S]*Prices are in dollars/)
})
