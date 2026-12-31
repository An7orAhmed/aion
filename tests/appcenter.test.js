import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

test('app center in the page', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await page.go(`${aion.url}/#/home`)
  await until(() => page.run('return document.querySelectorAll("#appcenter button").length === 7'), 'every app')
  await until(() => page.run('return Boolean(document.querySelector("#main .home"))'), 'the home page')
  const press = async selector => {
    await page.run(`
      const place = () => document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().top
      for (let last = NaN, steady = 0; steady < 5;) {
        await new Promise(resolve => setTimeout(resolve, 20))
        const now = place()
        steady = now === last ? steady + 1 : 0
        last = now
      }`)
    const spot = await page.run(`const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]`)
    await page.drag(spot, spot)
  }
  const isOpen = () => page.run('return !document.querySelector("#appcenter").hidden')
  const open = async () => {
    await press('[data-act=appCenter]')
    await until(isOpen, 'the app center')
  }
  const marked = () => page.run('return [...document.querySelectorAll("#appcenter .on")].map(el => el.textContent.trim())')
  const isMarked = (names, what) => until(async () => String(await marked()) === String(names), what)
  const isClosed =() => until(async () => !await isOpen(), 'the close')

  await t.test('taskbar holds one app button at the left', async () => {
    const { apps, left, first } = await page.run(`
      const bar = document.querySelector('#taskbar')
      const button = bar.querySelector('[data-act=appCenter]')
      return { apps: bar.querySelectorAll('[data-act=termToggle], [data-act=noteOpen], [data-act=sketchOpen], [data-act=showList]').length, left: button.getBoundingClientRect().left, first: bar.querySelector('button') === button }`)
    assert.deepEqual([apps, first], [0, true])
    assert.ok(left < 20)
    assert.equal(await isOpen(), false)
  })
  await t.test('opens above the button with every app, closes again', async () => {
    await open()
    const { names, isAbove, isInside } = await page.run(`
      const box = document.querySelector('#appcenter').getBoundingClientRect()
      const bar = document.querySelector('#taskbar').getBoundingClientRect()
      return { names: [...document.querySelectorAll('#appcenter button')].map(el => el.textContent.trim()), isAbove: box.bottom <= bar.top, isInside: box.left >= 0 && box.top >= 0 }`)
    assert.deepEqual(names, ['Notepad', 'Presenter', 'Sketch', 'Android', 'iPhone', 'Web test', 'Terminal'])
    assert.deepEqual(await page.run('return [...document.querySelectorAll("#appcenter .ac-group")].map(group => [group.querySelector("h3").textContent, group.querySelectorAll("button").length])'), [['Create', 3], ['Test', 3], ['System', 1]])
    assert.deepEqual(await marked(), [])
    assert.ok(isAbove && isInside)
    await press('[data-act=appCenter]')
    await isClosed()
    await open()
    await page.run('document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
    await isClosed()
    await open()
    await page.drag([900, 200], [900, 200])
    await isClosed()
  })
  await t.test('a redraw under a held button does not eat the click', async () => {
    const spot = await page.run('const b = document.querySelector("[data-act=appCenter]").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]')
    await page.run(`
      const { addTaskbarEnd, renderTaskbar } = await import('/apps/shell/ui/dockwin.js')
      let count = 0
      addTaskbarEnd(() => '<i class="redraw-probe" data-count="' + count + '"></i>')
      setTimeout(() => { count = 1; renderTaskbar() }, 100)`)
    await page.press(spot, 300)
    await until(isOpen, 'the app center')
    await until(() => page.run('return document.querySelector(".redraw-probe").dataset.count === "1"'), 'the late redraw')
    await press('[data-act=appCenter]')
    await isClosed()
  })
  await t.test('presenter opens once, as a window', async () => {
    for (let i = 0; i < 2; i++) {
      await open()
      await press('#appcenter [data-act=showList]')
      await isClosed()
      await until(() => page.run('return Boolean(document.querySelector("#win-stage .show-list.is-popup"))'), 'the window')
    }
    assert.deepEqual(await page.run('return [document.querySelectorAll(".show-list").length, document.querySelectorAll("#layer .drawer").length]'), [1, 0])
  })
  await t.test('terminal opens and is marked', async () => {
    await open()
    await press('#appcenter [data-act=termToggle]')
    await until(() => page.run('return !document.querySelector("#terminal").inert'), 'the terminal')
    await open()
    assert.deepEqual(await marked(), ['Presenter', 'Terminal'])
    await new Promise(resolve => setTimeout(resolve, 300))
    if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, await page.shot())
  })
  await t.test('the dot follows windows and what runs without one', async () => {
    const change = (name, body) => fetch(`${aion.url}/api/emulator/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) })
    await press('#appcenter [data-act=termToggle]')
    await page.run('document.querySelector("#win-stage .show-list [data-act=close]").click()')
    await change('start', { kind: 'web', window: false })
    await open()
    await isMarked(['Web test', 'Terminal'], 'a page without a window and a hidden shell')
    await change('stop', { target: 'web' })
    await isMarked(['Terminal'], 'the page to stop')
    await press('#appcenter [data-act=sketchOpen]')
    await open()
    await isMarked(['Sketch', 'Terminal'], 'the sketch')
    await press('[data-act=appCenter]')
    await page.run('document.querySelector("#win-stage .sketch-drawer [data-act=close]").click()')
    await open()
    await isMarked(['Terminal'], 'the closed sketch')
    await press('[data-act=appCenter]')
    await isClosed()
  })
  await t.test('bell sits at the right with its panel', async () => {
    await press('[data-act=notices]')
    const [bell, panel] = await page.run('return ["[data-act=notices]", "#notices"].map(s => document.querySelector(s).getBoundingClientRect().right)')
    assert.ok(bell > 900 && panel > 1100)
    await open()
    assert.equal(await page.run('return document.querySelector("#notices").hidden'), true)
  })
})
