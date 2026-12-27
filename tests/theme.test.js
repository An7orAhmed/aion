import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'

test('light and dark reach every window', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 60000 }, async t => {
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await page.go(`${aion.url}/#/home`)
  await page.run(`
    const { setTheme } = await import('/apps/system/ui/appearance.js')
    const { drawer } = await import('/apps/shell/ui/core.js')
    window.setTheme = setTheme
    setTheme('dark')
    window.drawer = drawer
    window.second = window.open('/?second=1#/home', '_blank', 'popup,width=900,height=700')`)
  const second = code => page.run(`const { document: page, getComputedStyle: style } = window.second; ${code}`)
  const secondTheme = () => second('return page.documentElement.dataset.theme')
  const toggleTitle = () => second('return page.querySelector("[data-act=homeTheme]")?.title')
  await until(async () => await secondTheme() === 'dark' && await toggleTitle() === 'Switch to Light', 'the second window')

  await t.test('another window follows, with its button and accent', async () => {
    await page.run('window.setTheme("light")')
    await until(async () => await secondTheme() === 'light' && await toggleTitle() === 'Switch to Dark', 'the light mode')
    await page.run(`const { setAccent } = await import('/apps/system/ui/appearance.js'); setAccent('#ff3b5c')`)
    await until(async () => await second('return style(page.documentElement).getPropertyValue("--accent")') === '#ff3b5c', 'the accent')
    await page.run('window.setTheme("dark")')
    await until(async () => await secondTheme() === 'dark' && await second('return style(page.documentElement).getPropertyValue("--accent").trim()') === '#4b8ff0', 'the dark mode')
    assert.deepEqual(await page.run('return [localStorage.theme, localStorage["theme.light"], localStorage["theme.dark"]]'), ['dark', 'light', 'dark'])
  })
  await t.test('a popped out window follows', async () => {
    await page.run(`
      const open = window.open.bind(window)
      window.open = (...input) => (window.popped = open(...input))
      window.drawer('Live', '<p>Hello</p>', { newWindow: true })`)
    await page.run('const { openWinMenu } = await import("/apps/shell/ui/dockwin.js"); openWinMenu(document.querySelector("#win-stage [data-act=dockWinMenu]"))')
    await until(() => page.run('return Boolean(document.querySelector("[data-wm=popout]"))'), 'the window menu')
    await page.run('document.querySelector("[data-wm=popout]").click()')
    const look = () => page.run('return window.popped?.document.documentElement.dataset.theme')
    await until(async () => await look() === 'dark', 'the popped out window')
    await page.run('window.setTheme("light")')
    await until(async () => await look() === 'light', 'its light mode')
    await page.run('window.setTheme("dark"); window.popped.close()')
  })
  await t.test('a presenter page changes without a reload', async () => {
    const call = (name, body) => fetch(`${aion.url}/api/presenter/${name}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(res => res.json())
    const html = '<script>const tell = () => aion.reply(getComputedStyle(document.documentElement).getPropertyValue("--text") + aion.data.n); aion.on(tell)</script>'
    const answers = async () => (await (await fetch(`${aion.url}/api/presenter/read?id=look&wait=5`)).json()).answers.map(({ value }) => value)
    assert.equal((await call('show', { id: 'look', title: 'Look', html, data: { n: 1 } })).works, true)
    assert.ok((await answers()).includes('#f2f2f01'))
    await page.run('window.setTheme("light")')
    await until(async () => {
      await call('send', { id: 'look', data: { n: 2 } })
      return (await answers()).includes('#1c1c1a2')
    }, 'the light page')
    await page.run('document.querySelector("[data-act=showReload]").click()')
    assert.ok((await answers()).includes('#1c1c1a2'))
  })
})
