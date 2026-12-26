import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { inHome } from './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'

test('AION bubble in Chrome', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 60000 }, async t => {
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
  await page.run('document.querySelector(".ch-fab").click()')
  assert.equal(await isOpen(), true)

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
})
