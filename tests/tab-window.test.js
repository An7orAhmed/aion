import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { inHome } from './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'

test('project tabs as windows', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 240000 }, async t => {
  const write = (name, text) => {
    fs.mkdirSync(path.dirname(inHome(name)), { recursive: true })
    fs.writeFileSync(inHome(name), text)
  }
  for (const name of ['garden', 'kitchen']) {
    write(`Work/${name}/package.json`, JSON.stringify({ name, scripts: { hello: 'node -e "console.log(12345)"' } }))
    write(`Work/${name}/TASKS.md`, '# Tasks\n- [ ] Water\n')
    write(`Work/${name}/${name}.js`, 'const speed = 1\n')
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: inHome(`Work/${name}`) })
  }
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  for (const name of ['garden', 'kitchen']) {
    await fetch(`${aion.url}/api/workspace/pin`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ path: inHome(`Work/${name}`) }) })
  }
  const { projects } = await (await fetch(`${aion.url}/api/workspace`)).json()
  const pathOf = name => projects.find(project => project.name === name).path
  const open = (name, tab) => page.run(`const { openHomePanel } = await import('/apps/projects/ui/home.js'); openHomePanel(${JSON.stringify(pathOf(name))}, ${JSON.stringify(tab)})`)
  const isTrue = (code, what) => until(() => page.run(`return Boolean(${code})`), what, 40)
  const docked = '#ppanel:not([hidden])'
  const win = tab => `#win-stage .ppanel[data-tab="${tab}"]`
  const count = selector => page.run(`return document.querySelectorAll(${JSON.stringify(selector)}).length`)
  const click = selector => page.run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const popOut = async tab => {
    await page.run(`document.querySelector('${docked} .tab[data-tab="${tab}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 90 }))`)
    assert.deepEqual(await page.run('return [...document.querySelectorAll(".ctx-menu .ctx-item")].map(item => item.textContent)'), ['Open in new window'])
    await click('.ctx-menu .ctx-item')
    await isTrue(`document.querySelector('${win(tab)}')`, `the ${tab} window`)
  }

  await page.go(`${aion.url}/#/home`)
  await isTrue('document.querySelector("[data-node^=\\"p:\\"]")', 'the projects')
  await open('garden', 'git')
  await isTrue(`document.querySelector('${docked} #gmsg')`, 'Git')

  await t.test('the menu opens the tab, the panel moves on', async () => {
    await popOut('git')
    await isTrue(`document.querySelector('${win('git')} #gmsg')`, 'Git in the window')
    assert.equal(await page.run(`return document.querySelector('${docked}').dataset.tab`), 'run')
    assert.equal(await count(`${win('git')} .pp-tabs`), 0)
    assert.ok(await page.run('return document.querySelector("#taskbar").textContent.includes("Git · garden")'))
  })
  await t.test('the tab button brings its window back, no second one', async () => {
    await click(`${win('git')} [data-act=dockMin]`)
    await click(`${docked} .tab[data-tab=git]`)
    await isTrue(`!document.querySelector('${win('git')}').matches('.dw-minimized')`, 'the window')
    assert.equal(await count(win('git')), 1)
    assert.equal(await page.run(`return document.querySelector('${docked}').dataset.tab`), 'run')
  })
  await t.test('windows and panel stay apart', async () => {
    await popOut('files')
    await isTrue(`document.querySelector('${win('files')} [data-path="garden.js"]')`, 'the files')
    await click(`${docked} .tab[data-tab=tasks]`)
    await isTrue(`document.querySelector('${docked} [data-act=ppTask]')`, 'the tasks')
    await click(`${win('files')} [data-path="garden.js"]`)
    await isTrue(`document.querySelector('${win('files')} .pp-editor .ce')`, 'the editor')
    assert.equal(await count(`${docked} [data-act=ppTask]`), 1)
    assert.equal(await count(`${win('git')} #gmsg`), 1)
  })
  await t.test('a command from the Run window shows in a Logs window', async () => {
    await popOut('run')
    await click(`${win('run')} [data-act=ppStart][data-cmd*="hello"]`)
    await isTrue(`document.querySelector('${win('logs')} #term')?.textContent.includes('12345')`, 'the log')
  })
  await t.test('another project keeps its own Git', async () => {
    await open('kitchen', 'git')
    await isTrue(`[...document.querySelectorAll('.ppanel[data-project$="kitchen"] .gfile')].some(row => row.textContent.includes('kitchen.js'))`, 'the kitchen')
    await click('.ppanel[data-project$="garden"][data-solo] .gfile[data-path="garden.js"]')
    await isTrue(`document.querySelector('.ppanel[data-project$="garden"] #gdiff')?.textContent.includes('garden.js')`, 'the diff')
    assert.equal(await page.run(`return document.querySelector('.ppanel[data-project$="kitchen"] #gdiff').textContent`), '')
  })
  await t.test('a command that ends late leaves the other project alone', async () => {
    const start = '.ppanel[data-project$="garden"][data-tab=run] [data-act=ppStart][data-cmd*="hello"]'
    await isTrue(`document.querySelector('${start}')`, 'the first run to end')
    await click(start)
    await page.run('document.querySelector(\'.ppanel[data-project$="kitchen"] .pp-body\').dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }))')
    await isTrue(`document.querySelectorAll('${win('logs')} .chips [data-act=ppShowLog]').length === 2`, 'the second log')
    assert.equal(await page.run(`return document.querySelector('.ppanel[data-project$="kitchen"]').dataset.tab`), 'git')
  })
  await t.test('dock back and close', async () => {
    await click(`${win('git')}[data-solo] [data-act=dockWinMenu]`)
    await isTrue(`document.querySelector('${docked}')?.dataset.tab === 'git' && document.querySelector('${docked}').dataset.project.endsWith('garden')`, 'Git in the panel')
    assert.equal(await count(`${win('git')}[data-solo]`), 0)
    await click(`${win('files')} [data-act=homeClose]`)
    assert.equal(await count(win('files')), 0)
  })
  if (process.env.SHOT) {
    await popOut('tasks')
    await page.run(`document.querySelector('${docked} .tab[data-tab=git]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 900, clientY: 130 }))`)
    fs.writeFileSync(process.env.SHOT, await page.shot())
  }
})
