import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

test('a pinned dock stays on every page', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  for (const name of ['garden', 'kitchen']) {
    fs.mkdirSync(inHome(`Work/${name}`), { recursive: true })
    fs.writeFileSync(inHome(`Work/${name}/package.json`), JSON.stringify({ name }))
  }
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  for (const name of ['garden', 'kitchen']) await fetch(`${aion.url}/api/workspace/pin`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ path: inHome(`Work/${name}`) }) })
  const garden = (await (await fetch(`${aion.url}/api/workspace`)).json()).projects.find(({ name }) => name === 'garden').path
  const isTrue = (code, what) => until(() => page.run(`return Boolean(${code})`), what)
  const click = selector => page.run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  const shoot = async name => {
    if (!process.env.AION_SHOT) return
    await wait(500)
    fs.writeFileSync(process.env.AION_SHOT.replace('.png', `-${name}.png`), await page.shot())
  }
  const openFile = name => page.run(`const { openFile } = await import('/apps/shell/ui/shared.js'); await openFile(${JSON.stringify(inHome(`Work/${name}/package.json`))})`)
  const pinned = '#win-stage .dw-pinned'
  const visit = async hash => {
    await page.run(`location.hash = ${JSON.stringify(hash)}`)
    await wait(400)
  }
  const fits = () => page.run(`const dock = document.querySelector('${pinned}').getBoundingClientRect(); const main = document.querySelector('#main').getBoundingClientRect(); return Math.abs(dock.right - innerWidth) < 1 && dock.width > 300 && main.right <= dock.left + 1 && main.width > 200`)
  const choose = async (box, what) => {
    await page.run(`const { openWinMenu } = await import('/apps/shell/ui/dockwin.js'); openWinMenu(document.querySelector('${box} [data-act=dockWinMenu]'))`)
    await click(`[data-wm=${what}]`)
  }

  await page.go(`${aion.url}/#/home`)
  await isTrue('document.querySelector("[data-node^=\\"p:\\"]")', 'the projects')
  await openFile('garden')
  await isTrue('document.querySelector("#layer .drawer.docked")', 'the file')
  await choose('#layer .drawer', 'pin')
  await isTrue(`document.querySelector('${pinned}')?.dataset.filePath?.includes('garden')`, 'the pinned file')

  await t.test('pages, Esc and a dialog leave it open', async () => {
    for (const hash of ['#/settings/general', '#/business', '#/personal', '#/home']) {
      await visit(hash)
      assert.equal(await fits(), true, hash)
      await shoot(`pin-${hash.split('/')[1]}`)
    }
    await until(() => page.run(`return document.querySelector('.chathead').getBoundingClientRect().right <= document.querySelector('${pinned}').getBoundingClientRect().left`), 'the bubble beside the dock')
    await page.run('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))')
    await page.run(`const { modal, closeLayer } = await import('/apps/shell/ui/core.js'); modal('Sure', '', ''); closeLayer()`)
    assert.equal(await fits(), true)
  })
  await t.test('the next file opens beside it, pinning that one frees the first', async () => {
    await openFile('kitchen')
    await isTrue('document.querySelectorAll("#win-stage .is-popup[data-file-path]").length === 2', 'the second file')
    assert.equal(await page.run('return document.querySelectorAll("#win-stage .is-popup").length'), 2)
    assert.equal(await page.run(`return document.querySelector('${pinned}').dataset.filePath.includes('garden')`), true)
    await choose('#win-stage .is-popup:not(.dw-pinned)', 'pin')
    assert.equal(await page.run(`const all = document.querySelectorAll('${pinned}'); return all.length === 1 && all[0].dataset.filePath.includes('kitchen')`), true)
    await click('#win-stage .is-popup:not(.dw-pinned) [data-act=close]')
  })
  await t.test('full size and back keeps the pin', async () => {
    await choose(pinned, 'max')
    assert.equal(await page.run('return document.body.classList.contains("has-pin")'), false)
    await choose('#win-stage .dw-maximized', 'max')
    assert.equal(await fits(), true)
  })
  await t.test('unpinned it is a plain dock that closes with the page', async () => {
    await choose(pinned, 'pin')
    await isTrue('document.querySelector("#layer .drawer.docked") && !document.body.classList.contains("has-pin")', 'the plain dock')
    await visit('#/settings/general')
    assert.equal(await page.run('return document.querySelector(".drawer")'), null)
  })
  await t.test('a project panel stays too, and its close button closes it', async () => {
    await visit('#/home')
    await click('#layer .drawer [data-act=close]').catch(() => {})
    await page.run(`const { openHomePanel } = await import('/apps/projects/ui/home.js'); openHomePanel(${JSON.stringify(garden)}, 'tasks')`)
    await isTrue('document.querySelector("#ppanel:not([hidden]) [data-act=dockWinMenu]")', 'the panel')
    await choose('#ppanel', 'pin')
    await visit('#/settings/general')
    assert.equal(await fits(), true)
    await shoot('pin-project')
    await choose(pinned, 'pin')
    assert.equal(await page.run('return location.hash'), '#/settings/general')
    await choose('#win-stage .is-popup', 'pin')
    await page.run(`document.querySelector('${pinned} .dw-close').click()`)
    await isTrue(`!document.querySelector('${pinned}') && !document.body.classList.contains('has-pin')`, 'the closed dock')
  })
})
