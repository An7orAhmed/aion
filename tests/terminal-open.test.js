import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { inHome } from './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'

test('project folders open in the built in terminal', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 180000 }, async t => {
  const folder = inHome("Work/my garden's")
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(`${folder}/package.json`, '{"name":"garden"}')
  fs.writeFileSync(inHome('.zshrc'), '')
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await fetch(`${aion.url}/api/workspace/pin`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ path: folder }) })
  const { projects } = await (await fetch(`${aion.url}/api/workspace`)).json()
  const project = projects.find(({ path }) => path.endsWith("garden's")).path
  const isTrue = (code, what) => until(() => page.run(`return Boolean(${code})`), what, 40)
  const tabNames = () => page.run('return [...document.querySelectorAll(".term-tab")].map(tab => tab.textContent.trim())')
  const checkFolder = async () => {
    await isTrue('document.querySelector(".term-body.on .term-rows")?.textContent.trim()', 'the prompt')
    const mark = `at${Date.now()}`
    await page.run('document.querySelector(".term-body.on .term-input").focus()')
    await page.type(`pwd > ~/${mark}`)
    await page.run('document.querySelector(".term-body.on .term-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }))')
    assert.equal(await until(() => fs.readFileSync(inHome(mark), 'utf8').trim(), 'the folder'), folder)
  }
  await page.go(`${aion.url}/#/home`)
  await isTrue('document.querySelector("[data-node^=\\"p:\\"]")', 'the project')

  await t.test('from the right click menu', async () => {
    await page.run('document.querySelector("[data-node^=\\"p:\\"]").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 500, clientY: 200 }))')
    await page.run('document.querySelector(".ctx-menu [data-app=terminal]").click()')
    await isTrue('!document.querySelector("#terminal").inert && document.querySelectorAll(".term-tab").length === 1', 'one tab')
    await checkFolder()
    assert.deepEqual(await tabNames(), ["my garden's"])
  })
  await t.test('from the details panel, in a new tab', async () => {
    await page.run(`const { openHomePanel } = await import('/apps/projects/ui/home.js'); openHomePanel(${JSON.stringify(project)}, 'run')`)
    await isTrue('document.querySelector("#ppanel [data-app=terminal]")', 'the button')
    await page.run('document.querySelector("#ppanel [data-app=terminal]").click()')
    await isTrue('document.querySelectorAll(".term-tab").length === 2', 'the second tab')
    await checkFolder()
    if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, await page.shot())
  })
  await t.test('from a details window outside the page', async () => {
    await page.run(`window.outside = window.open('/?popout=project&tab=run&path=' + encodeURIComponent(${JSON.stringify(project)}), '_blank', 'popup,width=700,height=600')`)
    await isTrue('window.outside.document.querySelector("[data-app=terminal]")', 'the outside button')
    await page.run('window.outside.document.querySelector("[data-app=terminal]").click()')
    await isTrue('document.querySelectorAll(".term-tab").length === 3', 'the third tab')
    await page.run('window.outside.close()')
    await checkFolder()
  })
  await t.test('names stay after a reload', async () => {
    await page.go(`${aion.url}/?again#/home`)
    await until(async () => (await tabNames()).join() === Array(3).fill("my garden's").join(), 'the names')
  })
  await t.test('a missing folder says so and leaves no shell', async () => {
    await page.run('const { handlers } = await import("/apps/shell/ui/shared.js"); handlers.termOpen({ dataset: { path: "~/gone" } })')
    await isTrue('document.body.textContent.includes("Folder is missing")', 'the message')
    assert.equal((await (await fetch(`${aion.url}/api/terminals`)).json()).length, 3)
    assert.equal((await tabNames()).length, 3)
  })
})
