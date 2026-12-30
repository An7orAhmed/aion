import test from 'node:test'
import assert from 'node:assert/strict'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

test('page scrollbars stay above taskbar and AION bot aligns with business dock', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))

  await page.go(`${aion.url}/#/overview`)
  await until(() => page.run('return Boolean(document.querySelector("#main .top") && document.querySelector("#taskbar .tb-pill"))'), 'overview')

  const gotoHash = async hash => {
    await page.run(`location.hash = ${JSON.stringify(hash)}`)
    await until(() => page.run(`return location.hash === ${JSON.stringify(hash)}`), `hash ${hash}`)
  }

  const measureScroll = () => page.run(`
    const main = document.querySelector('#main')
    const taskbar = document.querySelector('#taskbar')
    const mr = main.getBoundingClientRect()
    const tr = taskbar.getBoundingClientRect()
    const bodyStyle = getComputedStyle(document.body)
    const mainStyle = getComputedStyle(main)
    return {
      bodyOverflowY: bodyStyle.overflowY,
      mainOverflowY: mainStyle.overflowY,
      mainBottom: Math.round(mr.bottom),
      mainRight: Math.round(mr.right),
      taskbarTop: Math.round(tr.top),
      docScrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight
    }
  `)

  await t.test('normal pages scroll inside main and never behind taskbar', async () => {
    for (const route of ['#/overview', '#/settings', '#/skills']) {
      await gotoHash(route)
      await until(() => page.run('return Boolean(document.querySelector("#main .top") && document.querySelector("#taskbar .tb-pill"))'), route)
      const m = await measureScroll()
      assert.equal(m.bodyOverflowY, 'hidden', `${route}: body should not scroll`)
      assert.equal(m.mainOverflowY, 'auto', `${route}: main should scroll vertically`)
      assert.ok(m.mainBottom <= m.taskbarTop + 1, `${route}: main bottom (${m.mainBottom}) must not go inside taskbar (${m.taskbarTop})`)
      assert.ok(m.docScrollHeight <= m.innerHeight + 1, `${route}: document should not overflow viewport`)
    }
  })

  await t.test('main scrollbar stays above taskbar when terminal opens and left of docked drawer', async () => {
    await gotoHash('#/settings')
    await until(() => page.run('return Boolean(document.querySelector("#main .top"))'), 'settings')
    await page.run('document.documentElement.style.setProperty("--term-h", "240px")')
    const withTerm = await measureScroll()
    assert.ok(withTerm.mainBottom <= withTerm.taskbarTop + 1, `with terminal: main bottom (${withTerm.mainBottom}) must stay above taskbar (${withTerm.taskbarTop})`)
    await page.run('document.documentElement.style.setProperty("--term-h", "0px")')

    await page.run(`
      const { drawer } = await import('/apps/shell/ui/core.js')
      drawer('Test Dock', '<div style="height:200px">dock</div>', { docked: true, forceDock: true })
    `)
    await until(() => page.run('return document.body.classList.contains("has-dock") && Boolean(document.querySelector("#layer .drawer.docked"))'), 'docked drawer')
    const dockCheck = await page.run(`
      const mr = document.querySelector('#main').getBoundingClientRect()
      const dr = document.querySelector('#layer .drawer.docked').getBoundingClientRect()
      return { mainRight: Math.round(mr.right), drawerLeft: Math.round(dr.left) }
    `)
    assert.ok(dockCheck.mainRight <= dockCheck.drawerLeft + 1, `main right (${dockCheck.mainRight}) must stay left of docked drawer (${dockCheck.drawerLeft})`)
    await page.run('document.querySelector("#layer [data-act=close]").click()')
  })

  await t.test('business page side dock aligns AION bot cleanly', async () => {
    await gotoHash('#/business/sales')
    await until(() => page.run('return Boolean(document.querySelector(".biz-canvas.with-panel") && document.querySelector("#bizpanel:not([hidden])") && document.querySelector(".ch-fab"))'), 'business side dock')
    await page.run('document.documentElement.style.removeProperty("--dock-w")')

    const checkGap = async label => {
      await new Promise(resolve => setTimeout(resolve, 250))
      const r = await page.run(`
        const panel = document.querySelector('#bizpanel').getBoundingClientRect()
        const bot = document.querySelector('.chathead').getBoundingClientRect()
        return { panelLeft: Math.round(panel.left), panelWidth: Math.round(panel.width), botRight: Math.round(bot.right), gap: Math.round(panel.left - bot.right) }
      `)
      assert.ok(Math.abs(r.gap - 18) <= 2, `${label}: expected 18px gap between AION bot and business dock, got ${r.gap}px (${JSON.stringify(r)})`)
      return r
    }

    await checkGap('default width')

    await page.run('document.documentElement.style.setProperty("--dock-w", "420px")')
    const narrow = await checkGap('custom 420px dock')
    assert.ok(Math.abs(narrow.panelWidth - 420) <= 2, `expected business dock width 420px, got ${narrow.panelWidth}px`)

    await page.run('document.documentElement.style.setProperty("--dock-w", "620px")')
    const wide = await checkGap('custom 620px dock')
    assert.ok(Math.abs(wide.panelWidth - 620) <= 2, `expected business dock width 620px, got ${wide.panelWidth}px`)

    await page.run('document.documentElement.style.removeProperty("--dock-w")')
    await page.run('document.querySelector("#bizpanel [data-act=bizPanelClose]").click()')
    await until(() => page.run('return document.querySelector("#bizpanel").hidden'), 'business dock closed')
    await new Promise(resolve => setTimeout(resolve, 250))
    const closedGap = await page.run(`
      const bot = document.querySelector('.chathead').getBoundingClientRect()
      return Math.round(window.innerWidth - bot.right)
    `)
    assert.ok(Math.abs(closedGap - 18) <= 2, `closed dock: expected 18px from right edge, got ${closedGap}px`)
  })
})
