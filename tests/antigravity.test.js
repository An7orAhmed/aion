import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { agent, summary } from '../apps/ai-agents/server/registry.js'
import { PACKAGES, detect, leftovers, clearConfig } from '../apps/ai-agents/server/manager.js'
import { installFiles } from '../apps/ai-agents/server/skillinstall.js'
import { listMcp } from '../apps/ai-agents/server/mcp.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

write(inHome('.local/bin/agy'), '#!/bin/sh\necho 1.6.4\n')
fs.chmodSync(inHome('.local/bin/agy'), 0o755)
write(inHome('.gemini/antigravity-cli/settings.json'), '{}')
write(inHome('.gemini/config/config.json'), '{}')
write(inHome('.gemini/config/mcp_config.json'), JSON.stringify({ mcpServers: { maps: { command: 'maps-mcp' } } }))
write(inHome('.gemini/settings.json'), '{}')

test('Antigravity is a known agent with its own config', async () => {
  const a = agent('antigravity')
  assert.equal(a.name, 'Google Antigravity')
  assert.equal(a.skills, '~/.gemini/config/skills')
  assert.equal(a.mcp.path, '~/.gemini/config/mcp_config.json')
  assert.ok(!agent('gemini').files.some(f => f.path.includes('/config/')), 'Gemini CLI does not own the Antigravity files')
  assert.equal(summary().find(x => x.id === 'antigravity').installed, true)
  assert.equal(PACKAGES.antigravity.bin, 'agy')
  const { installs } = await detect('antigravity')
  assert.equal(installs[0]?.path, '~/.local/bin/agy')
})

test('its MCP servers and skills show up', async () => {
  const servers = await listMcp()
  assert.ok(JSON.stringify(servers).includes('maps-mcp'))
  const results = await installFiles({ targets: ['antigravity'], files: [{ name: 'note-taker.md', text: '# Notes\n\nKeep short notes.\n' }] })
  assert.equal(results[0].ok, true)
  assert.ok(fs.existsSync(inHome('.gemini/config/skills/note-taker/SKILL.md')))
})

test('cleaning Gemini CLI never touches Antigravity', async () => {
  const found = (await leftovers('gemini')).map(f => f.path)
  assert.ok(found.length > 0)
  for (const p of found) {
    assert.notEqual(p, '~/.gemini')
    assert.ok(!p.startsWith('~/.gemini/antigravity-cli') && !p.startsWith('~/.gemini/config') && !p.includes('Antigravity'), p)
  }
  await assert.rejects(clearConfig('gemini'), /Protected/)
  assert.ok(fs.existsSync(inHome('.gemini/config/config.json')))
})

test('the AI page shows Antigravity', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const agents = await (await fetch(`${aion.url}/api/agents`)).json()
  assert.equal(agents.find(a => a.id === 'antigravity').installed, true)
  await page.go(`${aion.url}/#/agents`)
  for (const where of ['agents', 'skills', 'mcp']) {
    await page.run(`location.hash = "#/${where}"`)
    await until(() => page.run('return document.querySelector("#main").innerText.includes("Google Antigravity")'), where)
  }
})
