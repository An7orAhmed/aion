import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { inHome } from './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'

test('a folder goes from the Files tab to the canvas', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 60000 }, async t => {
  const garden = inHome('Work/garden')
  fs.mkdirSync(`${garden}/parts/pump`, { recursive: true })
  fs.writeFileSync(`${garden}/notes.txt`, 'Water\n')
  fs.writeFileSync(`${garden}/parts/readme.txt`, 'Parts\n')
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await fetch(`${aion.url}/api/workspace/pin`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ path: garden }) })

  const has = selector => page.run(`return Boolean(document.querySelector(${JSON.stringify(selector)}))`)
  const shows = selector => until(() => has(selector), selector)
  const rightClick = async name => {
    await shows(`#ppanel [data-sel][data-path="${name}"]`)
    await page.run(`document.querySelector('#ppanel [data-sel][data-path="${name}"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 300 }))`)
    await shows('#pfmenu')
  }

  await page.go(`${aion.url}/#/home`)
  await shows('[data-node="p:~/Work/garden"]')
  await page.run('const { openHomePanel } = await import("/apps/projects/ui/home.js"); openHomePanel("~/Work/garden", "files")')

  await rightClick('notes.txt')
  assert.equal(await has('#pfmenu [data-act=pfCanvas]'), false, 'files have no such item')
  await rightClick('parts')
  assert.equal(await has('[data-node="p:~/Work/garden/parts"]'), false)
  await page.run('document.querySelector("#pfmenu [data-act=pfCanvas]").click()')
  await shows('[data-node="p:~/Work/garden/parts"]')
  assert.ok(await has('#ppanel [data-sel][data-path="parts"]'), 'the Files tab stays open')

  await page.run('document.querySelector(\'#ppanel [data-act=ppDir][data-path="parts"]\').click()')
  await rightClick('parts/pump')
  await page.run('document.querySelector("#pfmenu [data-act=pfCanvas]").click()')
  await shows('[data-node="p:~/Work/garden/parts/pump"]')
  const { pinned } = JSON.parse(fs.readFileSync(inHome('.aion/workspace.json'), 'utf8'))
  assert.deepEqual(pinned, ['~/Work/garden', '~/Work/garden/parts', '~/Work/garden/parts/pump'])
})
