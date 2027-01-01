import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const PAGES = ['overview', 'agents', 'mcp', 'skills', 'sessions', 'insights', 'backups', 'settings/general', 'settings/appearance']

test('the head of AI, Backups and Settings stays on top', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await page.go(`${aion.url}/`)
  for (const [width, height] of [[1200, 800], [390, 800]]) {
    await page.resize(width, height)
    for (const name of PAGES) {
      await page.run(`location.hash = '#/${name}'`)
      await until(() => page.run(`return document.querySelectorAll('#main > .top.is-sticky').length === 1 && document.querySelector('#main').children.length > 1`), name)
      await new Promise(resolve => setTimeout(resolve, 250))
      const found = await page.run(`
        const main = document.querySelector('#main')
        const space = Object.assign(document.createElement('div'), { style: 'height:1500px;flex:none' })
        main.append(space)
        main.scrollTop = 400
        const head = main.querySelector(':scope > .top').getBoundingClientRect()
        const area = main.getBoundingClientRect()
        const hit = document.elementFromPoint(head.left + 30, head.top + 25)
        return { scrolled: main.scrollTop, top: head.top - area.top, left: head.left - area.left, wide: main.scrollWidth <= main.clientWidth, height: head.height, isInFront: Boolean(hit.closest('.top')) }`)
      assert.ok(found.height < 170, `${name} ${width}: ${found.height}`)
      assert.deepEqual({ ...found, height: 0 }, { scrolled: 400, top: 0, left: 0, wide: true, height: 0, isInFront: true }, `${name} ${width}`)
      if (process.env.AION_SHOTS) fs.writeFileSync(`${process.env.AION_SHOTS}/head-${name.replace('/', '-')}-${width}.png`, await page.shot())
    }
  }
})
