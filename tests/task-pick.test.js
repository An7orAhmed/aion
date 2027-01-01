import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const SHOTS = process.env.TASK_SHOTS

test('pick tasks for the AI', { skip: NO_BROWSER, timeout: 180000 }, async t => {
  const file = inHome('Work/garden/TASKS.md')
  const evil = 'Paint <img src=x onerror="window.hacked=1"> "wall"'
  const filler = Array.from({ length: 40 }, (_, i) => `- [ ] Row ${i}`).join('\n')
  const start = `# Tasks\n- [x] Buy seeds\n- [ ] Fix the pump\n- [ ] Water\n- [ ] ${evil}\n${filler}\n`
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(inHome('Work/garden/package.json'), '{"name":"garden"}')
  fs.writeFileSync(file, start)
  execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: path.dirname(file) })
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const headers = { 'x-aion': '1', 'content-type': 'application/json' }
  await fetch(`${aion.url}/api/workspace/pin`, { method: 'POST', headers, body: JSON.stringify({ path: path.dirname(file) }) })
  const { projects } = await (await fetch(`${aion.url}/api/workspace`)).json()
  const garden = projects.find(({ name }) => name === 'garden').path
  const row = text => `[...document.querySelectorAll('#ppanel [data-task]')].find(el => el.dataset.text.startsWith(${JSON.stringify(text)}))`
  const click = code => page.run(`(${code}).click()`)
  const onDisk = () => fs.readFileSync(file, 'utf8')
  const picked = () => page.run('return [...document.querySelectorAll("#ppanel .picked")].map(el => el.dataset.text)')
  const bar = () => page.run('const bar = document.querySelector("#ppanel .pick-bar"); return bar.hidden ? "" : bar.querySelector("b").textContent')
  const shot = async name => SHOTS && fs.writeFileSync(path.join(SHOTS, `${name}.png`), await page.shot())

  await page.go(`${aion.url}/#/home`)
  await until(() => page.run('return Boolean(document.querySelector("[data-node^=\\"p:\\"]"))'), 'the projects')
  await page.run(`const { openHomePanel } = await import('/apps/projects/ui/home.js'); openHomePanel(${JSON.stringify(garden)}, 'tasks')`)
  await until(() => page.run(`return Boolean(${row('Water')})`), 'the tasks')

  await t.test('a click on the row or its box selects and never writes', async () => {
    assert.equal(await bar(), '')
    await click(row('Fix'))
    await click(`${row('Water')}.querySelector('.pick')`)
    await click(row('Buy'))
    assert.deepEqual(await picked(), ['Fix the pump', 'Water'])
    assert.equal(await bar(), '2 selected')
    assert.equal(onDisk(), start)
    await shot('picked')
  })
  await t.test('a second click and Clear take it back, a filter keeps it', async () => {
    await click(row('Water'))
    assert.deepEqual(await picked(), ['Fix the pump'])
    await click('document.querySelector("#ppanel [data-filter=left]")')
    assert.deepEqual(await picked(), ['Fix the pump'])
    await click('document.querySelector("#ppanel [data-act=taskClear]")')
    assert.deepEqual(await picked(), [])
    assert.equal(await bar(), '')
    await click('document.querySelector("#ppanel [data-filter=left]")')
  })
  await t.test('several tasks go into one prompt, as text', async () => {
    await click(row('Fix'))
    await click(row('Paint'))
    await click('document.querySelector("#ppanel [data-act=taskAsk]")')
    await until(() => page.run('return Boolean(document.querySelector("#rprompt"))'), 'the new run')
    const prompt = await page.run('return document.querySelector("#rprompt").value')
    assert.match(prompt, /^Work on these 2 tasks:\n- Fix the pump\n- Paint </)
    assert.ok(prompt.includes(evil) && prompt.includes('TASKS.md') && !prompt.includes('Water'), prompt)
    assert.equal(await page.run('return document.querySelector("#rproject").value'), garden)
    assert.equal(await page.run('return window.hacked'), null)
    await shot('prompt')
    await page.run('const { closeLayer } = await import("/apps/shell/ui/core.js"); closeLayer()')
  })
  await t.test('Mark done writes the selected ones, Undo brings them back', async () => {
    await click('document.querySelector("#ppanel [data-act=taskMarkPicked]")')
    await until(() => onDisk().includes('- [x] Fix the pump') && onDisk().includes('- [x] Paint'), 'two done tasks')
    assert.ok(onDisk().includes('- [ ] Water'))
    await until(() => page.run('return Boolean(document.querySelector(".toast-do"))'), 'Undo')
    assert.equal(await bar(), '')
    await click('document.querySelector(".toast-do")')
    await until(() => onDisk() === start, 'the old file')
  })
  await t.test('one task by its own button keeps the place in the list', async () => {
    await until(() => page.run(`return ${row('Fix')}.dataset.done === 'false'`), 'the open task')
    await page.run('document.querySelector("#ppanel .pp-body").scrollTop = 500')
    await click(`${row('Row 20')}.querySelector('[data-act=taskMark]')`)
    await until(() => page.run(`return ${row('Row 20')}.dataset.done === 'true'`), 'the done row')
    assert.ok(onDisk().includes('- [x] Row 20\n'))
    assert.equal(await page.run('return document.querySelector("#ppanel .pp-body").scrollTop'), 500)
    await click(`${row('Row 20')}.querySelector('[data-act=taskMark]')`)
    await until(() => onDisk() === start, 'the reopened task')
  })
  await t.test('the project drawer selects too', async () => {
    await page.run('location.hash = "#/projects"')
    await until(() => page.run('return Boolean(document.querySelector("[data-act=project]"))'), 'the project card')
    await click('[...document.querySelectorAll("[data-act=project]")].find(el => el.dataset.path.endsWith("garden"))')
    await until(() => page.run('return Boolean(document.querySelector(".drawer [data-task]"))'), 'the drawer')
    await click('document.querySelector(".drawer [data-act=taskPick]")')
    assert.equal(await page.run('return document.querySelector(".drawer .pick-bar b").textContent'), '1 selected')
    assert.equal(onDisk(), start)
  })
})
