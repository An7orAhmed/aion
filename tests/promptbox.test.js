import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const CLAUDE = `#!/usr/bin/env node
if (!process.argv.includes('--input-format')) process.exit(0)
require('node:readline').createInterface({ input: process.stdin }).once('line', () => {
  for (const line of [
    { type: 'system', subtype: 'init', session_id: 'session-1', cwd: process.cwd(), model: 'claude-test' },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Watered' }] } },
    { type: 'result', usage: {}, duration_ms: 5 }
  ]) console.log(JSON.stringify(line))
  process.exit(0)
})
`
const PICTURES = process.env.PROMPT_PICTURES

test('every chat uses the same prompt box', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  fs.mkdirSync(inHome('.local/bin'), { recursive: true })
  fs.writeFileSync(inHome('.local/bin/claude'), CLAUDE, { mode: 0o755 })
  fs.mkdirSync(inHome('garden'), { recursive: true })
  fs.writeFileSync(inHome('garden/package.json'), '{}')
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const api = (url, body) => fetch(`${aion.url}${url}`, { method: body ? 'POST' : 'GET', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then(res => res.json())
  await api('/api/workspace/pin', { path: '~/garden' })
  const [{ id }] = Object.values(await api('/api/runs', { agent: 'claude', project: '~/garden', prompt: 'water' })).filter(item => item?.id)
  const events = async () => (await api(`/api/runs/${id}`)).events
  await until(async () => (await events()).some(({ kind }) => kind === 'done'), 'the run', 30)

  const shot = async name => {
    if (PICTURES) fs.writeFileSync(path.join(PICTURES, `${name}.png`), await page.shot())
  }
  const look = scope => page.run(`
    const box = document.querySelector('${scope} .prompt-box')
    const field = box.querySelector('textarea')
    const area = box.getBoundingClientRect()
    const style = getComputedStyle(box)
    const parts = [...box.querySelectorAll('button, select, input.input, textarea')].filter(item => item.offsetParent).map(item => item.getBoundingClientRect())
    return {
      look: [style.borderRadius, style.backgroundColor, getComputedStyle(field).borderTopWidth, getComputedStyle(field).fontSize],
      isInside: parts.every(item => item.left >= area.left && item.right <= area.right + .5 && item.top >= area.top && item.bottom <= area.bottom + .5),
      isApart: parts.every((item, at) => parts.slice(at + 1).every(other => item.right <= other.left + .5 || other.right <= item.left + .5 || item.bottom <= other.top + .5 || other.bottom <= item.top + .5))
    }`)
  const see = scope => until(() => page.run(`return Boolean(document.querySelector('${scope} .prompt-box textarea')?.offsetParent)`), scope)
  let opened = 0
  const open = async (hash = '') => {
    await page.go(`${aion.url}/?page=${++opened}${hash}`)
    await until(() => page.run('return Boolean(document.querySelector(".ch-fab"))'), 'AION')
  }
  const check = async (scope, name, wanted) => {
    await see(scope)
    await new Promise(resolve => setTimeout(resolve, 400))
    await shot(name)
    const found = await look(scope)
    assert.deepEqual([found.isInside, found.isApart], [true, true], name)
    if (wanted) assert.deepEqual(found.look, wanted, name)
    return found.look
  }

  await open()
  await page.run('const { openChatHead } = await import("/apps/ai-agents/ui/chathead.js"); openChatHead()')
  const wanted = await check('.ch-form', 'bot')

  await t.test('a chat has the agent, model and think level in the box', async () => {
    await page.run(`const { openRunDrawer } = await import('/apps/ai-agents/ui/runs.js'); await openRunDrawer('${id}')`)
    await check('.run-reply', 'chat', wanted)
    assert.deepEqual(await page.run('return [...document.querySelectorAll(".run-reply [data-cfg]")].map(item => item.dataset.cfg)'), ['agent', 'model', 'effort'])
    assert.equal(await page.run('return document.querySelectorAll(".run-bar .run-cfg").length'), 0)
  })
  await t.test('the box grows with the text and shrinks after sending', async () => {
    const height = () => page.run('return document.querySelector(".run-reply textarea").offsetHeight')
    const low = await height()
    await page.run('const field = document.querySelector(".run-reply textarea"); field.value = "one\\ntwo\\nthree\\nfour\\nfive"; field.dispatchEvent(new Event("input", { bubbles: true }))')
    assert.ok(await height() > low + 30)
    await page.run('document.querySelector(".run-reply").requestSubmit()')
    await until(async () => await height() === low, 'the small box')
    await until(async () => (await events()).filter(({ kind }) => kind === 'done').length === 2, 'the reply', 30)
  })
  await t.test('Enter in the model field never sends the message', async () => {
    const sent = (await events()).length
    await page.run(`
      const form = document.querySelector('.run-reply')
      form.querySelector('textarea').value = 'Not yet'
      const model = document.createElement('input')
      model.dataset.cfg = 'none'
      form.querySelector('.prompt-options').append(model)
      const isOpen = model.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      model.remove()
      if (isOpen) throw new Error('Enter is not stopped')`)
    assert.equal((await events()).length, sent)
  })
  await t.test('editing a message', async () => {
    await page.run('document.querySelector(".run-panel [data-act=msgEdit]").click()')
    await check('.msg-edit-box', 'edit', wanted)
  })
  await t.test('a narrow chat keeps everything inside', async () => {
    await page.run('document.querySelector(".run-reply").style.width = "300px"')
    await check('.run-reply', 'narrow', wanted)
  })
  await t.test('new run, project and business', async () => {
    await open()
    await page.run('const { openNewRun } = await import("/apps/ai-agents/ui/runs.js"); await openNewRun()')
    await check('#layer .modal', 'newrun', wanted)
    await open()
    await page.run('const { handlers } = await import("/apps/shell/ui/shared.js"); handlers.homeOpen({ dataset: { path: "~/garden" } })')
    await until(() => page.run('return Boolean(document.querySelector("#ppanel [data-tab=ai]"))'), 'the project')
    await page.run('document.querySelector("#ppanel [data-tab=ai]").click()')
    await check('#ppai', 'project', wanted)
    await page.run('document.querySelector("#ppai .prompt-check").click()')
    assert.equal(await page.run('return document.querySelector("#ppai").worktree.checked'), true)
    await open('#/business')
    await until(() => page.run('const { handlers } = await import("/apps/shell/ui/shared.js"); return Boolean(handlers.bizChatNew)'), 'the business page')
    await page.run('const box = document.createElement("div"); document.querySelector("#main").prepend(box); const { renderAiChatPanel } = await import("/apps/business/ui/biz-aichat.js"); renderAiChatPanel(box)')
    await check('#bizchat-form', 'business', wanted)
  })
})
