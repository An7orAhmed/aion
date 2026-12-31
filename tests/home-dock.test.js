import { inHome } from './home.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const CLAUDE = `#!/usr/bin/env node
const say = line => console.log(JSON.stringify(line))
if (!process.argv.includes('--input-format')) process.exit(0)
require('node:readline').createInterface({ input: process.stdin }).once('line', () => {
  say({ type: 'system', subtype: 'init', session_id: 'session-1', cwd: process.cwd(), model: 'claude-test' })
  say({ type: 'assistant', message: { content: [{ type: 'text', text: 'Hello garden' }] } })
  say({ type: 'result', usage: {}, duration_ms: 5 })
  process.exit(0)
})
`

test('the side dock of Home is there again after another page', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  const write = (name, text, options) => {
    fs.mkdirSync(path.dirname(inHome(name)), { recursive: true })
    fs.writeFileSync(inHome(name), text, options)
  }
  write('.local/bin/claude', CLAUDE, { mode: 0o755 })
  write('Work/garden/package.json', '{"name":"garden"}')
  write('Work/garden/TASKS.md', '# Tasks\n- [ ] Water\n')
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const post = async (url, body) => (await fetch(`${aion.url}${url}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
  await post('/api/workspace/pin', { path: inHome('Work/garden') })
  const { projects } = await (await fetch(`${aion.url}/api/workspace`)).json()
  const garden = projects.find(({ name }) => name === 'garden').path
  const [{ id }] = Object.values(await post('/api/runs', { agent: 'claude', project: garden, prompt: 'hi' })).filter(item => item?.id)

  const isTrue = (code, what) => until(() => page.run(`return Boolean(${code})`), what)
  const isFalse = async (code, what) => assert.equal(await page.run(`return Boolean(${code})`), false, what)
  const home = module => page.run(`const { openHomePanel } = await import('/apps/projects/ui/home.js'); ${module}`)
  const visit = async () => {
    await page.run('location.hash = "#/settings/general"')
    await isTrue('!document.querySelector(".home")', 'the other page')
    await isFalse('document.querySelector("#layer .drawer")', 'the dock belongs to Home')
    await page.run('location.hash = "#/home"')
    await isTrue('document.querySelector(".home") && !document.querySelector("#cload:not(.done)")', 'Home')
  }
  const panel = '#ppanel:not([hidden])'
  const chat = `#layer .drawer.docked[data-run="${id}"]`
  const floating = '#win-stage .is-popup'

  await page.go(`${aion.url}/#/home`)
  await isTrue('document.querySelector("[data-node^=\\"p:\\"]")', 'the projects')

  await t.test('project with its tab', async () => {
    await home(`openHomePanel(${JSON.stringify(garden)}, 'tasks')`)
    await visit()
    await isTrue(`document.querySelector('${panel}')?.dataset.tab === 'tasks'`, 'the tasks')
  })
  await t.test('chat over the project', async () => {
    await page.run(`const { openRunDrawer } = await import('/apps/ai-agents/ui/runs.js'); await openRunDrawer(${JSON.stringify(id)})`)
    await visit()
    await isTrue(`document.querySelector('${chat}')?.textContent.includes('Hello garden')`, 'the chat')
    await isTrue(`document.querySelector('${panel}') && document.body.classList.contains('has-dock')`, 'the project under it')
  })
  await t.test('docked also while another window floats', async () => {
    await page.run(`const { drawer } = await import('/apps/shell/ui/core.js'); drawer('Other', '', { newWindow: true })`)
    await visit()
    await isTrue(`document.querySelector('${chat}')`, 'the docked chat')
    assert.equal(await page.run(`return document.querySelectorAll('${floating}').length`), 1)
    await page.run(`document.querySelector('${floating} [data-act=close]').click()`)
  })
  await t.test('closed stays closed', async () => {
    await page.run(`document.querySelector('${chat} [data-act=close]').click(); document.querySelector('${panel} [data-act=homeClose]').click()`)
    await visit()
    await new Promise(resolve => setTimeout(resolve, 500))
    await isFalse(`document.querySelector('${panel}, #layer .drawer')`, 'nothing opens by itself')
  })
  await t.test('My PC and a file', async () => {
    await home('openHomePanel(null)')
    await page.run(`const { openFile } = await import('/apps/shell/ui/shared.js'); await openFile(${JSON.stringify(`${garden}/package.json`)})`)
    await visit()
    await isTrue(`document.querySelector('${panel} #pppcusage')`, 'My PC')
    await isTrue('document.querySelector("#layer .drawer.docked")?.dataset.filePath?.endsWith("package.json")', 'the file')
  })
})
