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
})
