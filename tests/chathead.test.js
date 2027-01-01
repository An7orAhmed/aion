import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

test('AION bubble in the page', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  const fake = inHome('.local/bin/claude')
  fs.mkdirSync(path.dirname(fake), { recursive: true })
  fs.writeFileSync(fake, '#!/bin/sh\nexit 0\n', { mode: 0o755 })
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await page.go(`${aion.url}/#/home`)
  await until(() => page.run('return Boolean(document.querySelector(".ch-fab"))'), 'the bubble')
  const isOpen = () => page.run('return document.querySelector(".chathead").classList.contains("open")')
  const send = () => page.run(`
    const target = document.querySelector('.ch-target')
    target.value = '~'
    target.dispatchEvent(new Event('change', { bubbles: true }))
    document.querySelector('.ch-form textarea').value = 'Say hi'
    document.querySelector('.ch-form').requestSubmit()`)
  let visit = 0
  const reload = () => page.go(`${aion.url}/?visit=${++visit}#/home`)
  const text = selector => page.run(`return document.querySelector('${selector}')?.textContent || ''`)
  const bubble = () => page.run('const bubble = document.querySelector(".ch-bubble"); return bubble.hidden ? "" : bubble.textContent')
  const keep = change => page.run(`localStorage.setItem('aion.companion', JSON.stringify({ ...JSON.parse(localStorage.getItem('aion.companion')), ...${JSON.stringify(change)} }))`)
  const ask = words => page.run(`
    document.querySelector('.ch-form textarea').value = ${JSON.stringify(words)}
    document.querySelector('.ch-form').requestSubmit()`)

  await t.test('greets once, not on every reload', async () => {
    assert.match(await until(bubble, 'the greeting'), /I am AION/)
    assert.equal(await page.run('const box = document.querySelector(".ch-say").getBoundingClientRect(); return Boolean(document.elementFromPoint(box.x + 9, box.y + 9).closest(".ch-say"))'), true)
    await reload()
    await new Promise(resolve => setTimeout(resolve, 2000))
    assert.equal(await bubble(), '')
  })
  await t.test('greets again after a long break', async () => {
    await keep({ lastSeen: Date.now() - 3 * 60 * 60 * 1000 })
    await reload()
    assert.ok(await until(bubble, 'the second greeting'))
    await page.run('document.querySelector("[data-ch=hush]").click()')
    assert.equal(await bubble(), '')
  })
  await t.test('the eyes follow the mouse', async () => {
    await page.run('document.dispatchEvent(new PointerEvent("pointermove", { clientX: 10, clientY: 10 }))')
    await until(() => page.run('return parseFloat(document.querySelector(".ch-fab").style.getPropertyValue("--look-x")) < -1'), 'the look')
  })
  await page.run('document.querySelector(".ch-fab").click()')
  assert.equal(await isOpen(), true)
  await t.test('answers small talk itself, without an AI run', async () => {
    await ask("what's going on?")
    assert.ok(await text('.ch-talk'))
    await ask('thanks')
    assert.equal(await text('.ch-talk'), 'Any time!')
    assert.deepEqual(await (await fetch(`${aion.url}/api/runs`)).json(), [])
    assert.equal(await isOpen(), true)
  })
  await t.test('knows a reminder', async () => {
    await fetch(`${aion.url}/api/schedule/remind`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ text: 'Call the PCB shop', at: 'in 20 minutes' }) })
    await reload()
    await until(() => page.run('return Boolean(document.querySelector(".ch-fab"))'), 'the bubble')
    await page.run('document.querySelector(".ch-fab").click()')
    await until(async () => {
      await ask("what's going on?")
      return /Call the PCB shop/.test(await text('.ch-talk'))
    }, 'the reminder in the bubble')
  })
  await t.test('stays quiet when updates are off, also after a reload', async () => {
    await page.run('document.querySelector(".ch-quiet").click()')
    await keep({ lastSeen: 1 })
    await reload()
    await new Promise(resolve => setTimeout(resolve, 2000))
    assert.equal(await bubble(), '')
    await page.run('document.querySelector(".ch-quiet").click()')
  })
  if (!await isOpen()) await page.run('document.querySelector(".ch-fab").click()')

  await t.test('stays open with the text when the start fails', async () => {
    await page.run(`
      window.realFetch = window.fetch
      window.fetch = (url, options) => String(url).endsWith('/api/runs') && options?.method === 'POST' ? Promise.resolve(new Response('{"error":"No"}', { status: 500, headers: { 'content-type': 'application/json' } })) : window.realFetch(url, options)`)
    await send()
    await until(() => page.run('return Boolean(document.querySelector(".toasts")?.textContent.includes("No"))'), 'the error')
    assert.deepEqual([await isOpen(), await page.run('return document.querySelector(".ch-form textarea").value')], [true, 'Say hi'])
    await page.run('window.fetch = window.realFetch')
  })
  await t.test('closes when the chat starts', async () => {
    await send()
    await until(() => page.run('return Boolean(document.querySelector("[data-run]"))'), 'the chat')
    assert.equal(await isOpen(), false)
  })
  await t.test('tells when the chat ends and opens it', async () => {
    const said = await until(bubble, 'the news')
    assert.match(said, /Say hi/)
    await page.run('document.querySelector(".ch-say").click()')
    assert.equal(await bubble(), '')
  })
  await t.test('is available on other pages and opens the Run AI dialog with draft', async () => {
    await page.run('location.hash = "#/settings"')
    await until(() => page.run('return location.hash === "#/settings" && Boolean(document.querySelector(".ch-fab"))'), 'the global fab on settings')
    await page.run('document.querySelector(".ch-fab").click()')
    assert.equal(await isOpen(), true)
    await page.run('document.querySelector("[data-ch=mood]").click()')
    assert.notEqual(await page.run('return document.querySelector(".chathead").dataset.mood'), 'calm')
    await page.run(`
      const target = document.querySelector('.ch-target')
      target.value = '~'
      target.dispatchEvent(new Event('change', { bubbles: true }))
      const ta = document.querySelector('.ch-form textarea')
      ta.value = 'Custom task draft'
      ta.dispatchEvent(new Event('input', { bubbles: true }))
      document.querySelector('[data-ch=runai]').click()`)
    await until(() => page.run('return Boolean(document.querySelector("#layer .modal #rprompt"))'), 'the Run AI modal')
    assert.equal(await isOpen(), false)
    assert.deepEqual(await page.run('return [document.querySelector("#rproject").value, document.querySelector("#rprompt").value]'), ['~', 'Custom task draft'])
    await page.run('document.querySelector("#layer [data-act=close]").click()')
    await page.go(`${aion.url}/?visit=${++visit}#/overview`)
    await until(() => page.run('return Boolean(document.querySelector(".ch-fab"))'), 'the global fab on overview')
  })
  await t.test('Run AI never takes the last project, it picks by the words or asks', async () => {
    const post = (url, body) => fetch(`${aion.url}/api/${url}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    for (const name of ['aion', 'garden']) {
      fs.mkdirSync(inHome(`Work/${name}`), { recursive: true })
      assert.equal((await post('workspace/pin', { path: `~/Work/${name}` })).status, 200)
    }
    assert.equal((await post('runs', { agent: 'claude', project: '', prompt: 'Hello' })).status, 400)
    const latest = async () => (await (await fetch(`${aion.url}/api/runs`)).json())[0]
    const openDialog = async words => {
      await page.go(`${aion.url}/?visit=${++visit}#/home`)
      await until(() => page.run('return Boolean(document.querySelector(".ch-fab"))'), 'the bubble')
      await page.run(`
        const { state } = await import('/apps/shell/ui/shared.js')
        Object.assign(state.ui, { lastProject: '~/Work/aion', homeSel: '~/Work/aion' })
        if (!document.querySelector('.chathead').classList.contains('open')) document.querySelector('.ch-fab').click()
        const target = document.querySelector('.ch-target')
        target.value = ''
        target.dispatchEvent(new Event('change', { bubbles: true }))
        document.querySelector('.ch-form textarea').value = ${JSON.stringify(words)}
        document.querySelector('[data-ch=runai]').click()`)
      await until(() => page.run('return Boolean(document.querySelector("#layer .modal #rprompt"))'), 'the dialog')
      assert.equal(await page.run('return document.querySelector("#rproject").value'), '')
      await page.run('document.querySelector("#layer #ok").click()')
    }
    await openDialog('Water the garden')
    await until(async () => (await latest()).title === 'Water the garden', 'the garden run')
    assert.equal((await latest()).project, '~/Work/garden')
    await openDialog('Something unclear')
    await until(() => page.run('return document.querySelectorAll("#rpick:not([hidden]) [data-place]").length > 1'), 'the question')
    assert.equal((await latest()).title, 'Water the garden')
    if (process.env.AION_SHOT) fs.writeFileSync(process.env.AION_SHOT, await page.shot())
    await page.run('[...document.querySelectorAll("#rpick [data-place]")].find(el => el.dataset.place.endsWith("/Chats")).click()')
    await until(async () => (await latest()).title === 'Something unclear', 'the chat')
    assert.match((await latest()).project, /AION\/Chats$/)
  })
  await t.test('follows the open project and page, a hand picked project stays', async () => {
    const long = `~/Work/${'very-long-project-name-'.repeat(3)}`
    fs.mkdirSync(inHome(long.slice(2)), { recursive: true })
    const post = (url, body) => fetch(`${aion.url}/api/${url}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    await post('workspace/pin', { path: long })
    await page.go(`${aion.url}/?visit=${++visit}#/home`)
    await until(() => page.run('return Boolean(document.querySelector(".ch-fab"))'), 'the bubble')
    const picked = () => page.run('return document.querySelector(".ch-target").value')
    const openProject = path => until(() => page.run(`
      const { handlers } = await import('/apps/shell/ui/shared.js')
      handlers.homeOpen({ dataset: { path: '${path}' } })
      return document.querySelector('#ppanel')?.dataset.project === '${path}'`), 'the project')
    const shot = async name => {
      if (!process.env.AION_SHOTS) return
      await new Promise(resolve => setTimeout(resolve, 600))
      fs.writeFileSync(`${process.env.AION_SHOTS}/${name}.png`, await page.shot())
    }
    await openProject('~/Work/garden')
    if (!await isOpen()) await page.run('document.querySelector(".ch-fab").click()')
    await until(async () => await picked() === '~/Work/garden', 'the garden')
    assert.match(await text('.ch-recent'), /garden.*Water the garden/)
    await shot('project')
    const clickIdea = (typed, index) => page.run(`
      const field = document.querySelector('.ch-form textarea')
      if (${JSON.stringify(typed)} !== null) field.value = ${JSON.stringify(typed)}
      document.querySelectorAll('[data-chidea]')[${index}].click()
      return field.value`)
    assert.equal(await clickIdea('', 0), 'What is left to do?')
    assert.equal(await clickIdea(null, 1), 'Explain this project')
    assert.equal(await clickIdea('My own words', 0), 'My own words\nWhat is left to do?')
    const type = words => page.run(`
      const field = document.querySelector('.ch-form textarea')
      field.value = ${JSON.stringify(words)}
      field.dispatchEvent(new Event('input', { bubbles: true }))
      return [...document.querySelectorAll('[data-chidea]')].map(el => el.dataset.chidea)`)
    assert.ok((await type('')).length > 2)
    assert.equal((await type('bug'))[0], 'Find and fix bugs')
    await shot('typing')
    assert.equal(await clickIdea(null, 0), 'Find and fix bugs')
    await type('<img src=x onerror=alert(1)>')
    assert.equal(await page.run('return document.querySelectorAll(".ch-panel img").length'), 0)
    await type('Keep this draft')
    await page.run('document.querySelector("[data-chrun]").click()')
    await until(async () => !await isOpen(), 'the bubble closes for the opened chat')
    await until(() => page.run('return Boolean(document.querySelector(".run-drawer [data-act=close]"))'), 'the opened chat')
    await page.run('document.querySelector(".run-drawer [data-act=close]").click(); document.querySelector(".ch-fab").click()')
    assert.equal(await page.run('return document.querySelector(".ch-form textarea").value'), 'Keep this draft')
    await openProject(long)
    await until(async () => await picked() === long, 'the next project')
    await shot('long')
    await page.run(`
      const target = document.querySelector('.ch-target')
      target.value = '~/Work/aion'
      target.dispatchEvent(new Event('change', { bubbles: true }))`)
    await openProject('~/Work/garden')
    await until(async () => /Water the garden/.test(await text('.ch-recent')), 'the chats of the garden')
    assert.equal(await picked(), '~/Work/aion')
    await page.run('document.querySelector("[data-ch=close]").click(); location.hash = "#/settings"')
    await until(() => page.run('return !document.querySelector("#ppanel")'), 'settings')
    await page.run('document.querySelector(".ch-fab").click()')
    assert.equal(await picked(), '')
    assert.match(await text('.ch-ideas'), /settings/)
    await shot('settings')
    await page.run(`
      const field = document.querySelector('.ch-form textarea')
      field.value = 'Something about this page'
      document.querySelector('.ch-form').requestSubmit()`)
    await until(() => page.run('return document.querySelectorAll("[data-chpick]").length > 1'), 'the question')
    await page.run('[...document.querySelectorAll("[data-chpick]")].find(el => el.dataset.chpick.endsWith("/Chats")).click()')
    await until(async () => (await (await fetch(`${aion.url}/api/runs`)).json())[0].source?.page === 'settings', 'the chat of the page')
    await until(async () => !await isOpen(), 'the closed bubble')
    await until(() => page.run('return Boolean(document.querySelector("#layer [data-act=close]"))'), 'the chat window')
    await page.run('document.querySelector("#layer [data-act=close]").click(); document.querySelector(".ch-fab").click()')
    assert.match(await text('.ch-place'), /Settings/)
    await page.resize(390, 800)
    await shot('phone')
  })
})
