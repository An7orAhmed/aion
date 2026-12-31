import './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

test('the center keeps only what was missed or waits', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const { run, go } = browser
  await go(`${hub.url}/#/home`)
  await until(() => run('return document.documentElement.dataset.live === "on"'), 'the live line')
  const kept = () => run('return JSON.parse(localStorage.getItem("hub.notices") || "[]").map(n => n.title)')
  const badge = () => run('return document.querySelector(".nt-badge")?.textContent || ""')
  const send = message => run(`
    const { connect } = await import('/apps/shell/ui/live.js')
    const Real = window.WebSocket
    window.WebSocket = function () { window.fake = this }
    connect()
    window.WebSocket = Real
    window.fake.onmessage({ data: ${JSON.stringify(JSON.stringify(message))} })`)
  const runOf = (id, status, more = {}) => ({ id, title: id, agent: 'claude', project: '/tmp', status, createdAt: Date.now(), ...more })
  const finish = async id => {
    await send({ type: 'run.update', run: runOf(id, 'running') })
    await send({ type: 'run.update', run: runOf(id, 'done', { endedAt: Date.now() }) })
  }
  const hover = selector => run(`document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`)
  const press = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)

  await t.test('a toast under the pointer is seen', async () => {
    await finish('hovered')
    await finish('missed')
    assert.deepEqual((await kept()).sort(), ['Done · hovered', 'Done · missed'])
    await run('[...document.querySelectorAll(".toast")].find(el => el.textContent.includes("hovered")).dispatchEvent(new PointerEvent("pointerenter"))')
    assert.deepEqual(await kept(), ['Done · missed'])
    assert.equal(await badge(), '1')
  })
  await t.test('a run the user opened is seen', async () => {
    await finish('opened')
    await run('const { markRead } = await import("/apps/shell/ui/live.js"); markRead("opened")')
    assert.deepEqual(await kept(), ['Done · missed'])
  })
  await t.test('a question stays until it is answered', async () => {
    await send({ type: 'run.update', run: runOf('asker', 'running') })
    await send({ type: 'run.update', run: runOf('asker', 'running', { asks: [{ id: 'q1' }, { id: 'q2' }] }) })
    assert.equal((await kept()).filter(title => title === 'Needs you · asker').length, 2)
    await run('document.querySelectorAll(".toast").forEach(el => el.dispatchEvent(new PointerEvent("pointerenter")))')
    await finish('late')
    await press('[data-act=notices]')
    await hover('.nt-item:not(.notice-ask)')
    assert.equal(await badge(), '2')
    if (process.env.SHOT) fs.writeFileSync(path.join(process.env.SHOT, 'notices.png'), await browser.shot())
    await press('[data-act=notices]')
    assert.deepEqual(await kept(), ['Needs you · asker', 'Needs you · asker'], 'the row under the pointer is gone, the questions are not')
    await press('[data-act=notices]')
    assert.equal(await run('return document.querySelector("[data-act=noticeClearAll]").disabled'), true)
    await press('[data-act=notices]')
    await send({ type: 'run.update', run: runOf('asker', 'running', { asks: [{ id: 'q2' }] }) })
    assert.equal((await kept()).length, 1)
    await send({ type: 'run.update', run: runOf('asker', 'running') })
    assert.deepEqual([await kept(), await badge()], [[], ''])
  })
  await t.test('an approval goes with its answer', async () => {
    const approval = { id: 'a1', tool: 'deploy.server', does: 'puts it online', input: {}, by: 'agent', at: Date.now() }
    await send({ type: 'approval', approval: { ...approval, status: 'waiting' } })
    assert.deepEqual(await kept(), ['Allow Deploy?'])
    await run('document.querySelector("#layer").innerHTML = "<aside class=\\"drawer docked\\">chat</aside>"')
    const layers = () => run('return [Boolean(document.querySelector("#asklayer .modal")), document.querySelector("#layer").textContent]')
    assert.deepEqual(await layers(), [true, 'chat'])
    await run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
    assert.deepEqual(await layers(), [false, 'chat'], 'Escape closes only the question')
    assert.equal((await kept()).length, 1)
    await send({ type: 'approval', approval: { ...approval, status: 'waiting' } })
    if (process.env.SHOT) await new Promise(resolve => setTimeout(resolve, 300))
    if (process.env.SHOT) fs.writeFileSync(path.join(process.env.SHOT, 'approval.png'), await browser.shot())
    await send({ type: 'approval', approval: { ...approval, status: 'running' } })
    assert.deepEqual(await layers(), [false, 'chat'])
    await run('document.querySelector("#layer").innerHTML = ""')
    assert.deepEqual(await kept(), [])
  })
  await t.test('every type has its own look and the same size', async () => {
    await run('document.querySelector("#toasts").replaceChildren()')
    const looks = await run(`const { toast } = await import('/apps/shell/ui/core.js')
      const long = 'A long reason that goes on and on. '.repeat(12)
      const texts = { ok: 'Saved', bad: long, warn: 'Board changed', info: 'New models', ask: 'Needs you' }
      for (const [kind, text] of Object.entries(texts)) toast(text, kind)
      document.querySelector('#toasts').classList.remove('stacked')
      return [...document.querySelectorAll('.toast')].map(el => ({ size: [el.offsetWidth, el.offsetHeight].join(), back: getComputedStyle(el).backgroundColor, icon: el.querySelector('.notice-icon').innerHTML }))`)
    if (process.env.SHOT) {
      await new Promise(resolve => setTimeout(resolve, 400))
      fs.writeFileSync(path.join(process.env.SHOT, 'toasts.png'), await browser.shot())
    }
    assert.equal(looks.length, 5)
    assert.deepEqual(['size', 'back', 'icon'].map(name => new Set(looks.map(look => look[name])).size), [1, 5, 5])
  })
  await t.test('an approval answered while the page was closed is gone', async () => {
    await run('localStorage.setItem("hub.notices", JSON.stringify([{ key: "approval:old", title: "Allow old?", body: "", kind: "ok", icon: "lock", at: 1, target: { type: "approval", id: "old" } }, { key: "x", title: "Read", body: "", kind: "ok", icon: "check", at: 1, isRead: true }]))')
    await go(`${hub.url}/?again=1#/home`)
    await until(async () => (await kept()).length === 0, 'the cleanup')
  })
})
