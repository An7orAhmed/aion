import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

test('Sketch and Notepad keep the last work until it is cleared', { skip: NO_BROWSER, timeout: 110000 }, async t => {
  fs.mkdirSync(inHome('demo'))
  fs.writeFileSync(inHome('demo/plan.md'), 'first')
  let aion = await startAion()
  const page = await startBrowser()
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  await fetch(`${aion.url}/api/workspace/pin`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ path: inHome('demo') }) })
  const { run, go } = page
  const reload = () => go(`${aion.url}/?t=${Date.now()}#/home`)
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const shapes = () => run('return document.querySelectorAll(".sk-shapes > g").length')
  const openSketch = async () => {
    await click('[data-act="sketchOpen"]')
    await until(() => run('return Boolean(document.querySelector(".sk-stage"))'), 'Sketch')
  }
  const draw = async () => {
    const [x, y] = await run('const b = document.querySelector(".sk-stage").getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]')
    await page.drag([x, y], [x + 60, y + 40])
  }
  const text = () => run('return document.querySelector(".note-drawer textarea")?.value')
  const openNotes = async () => {
    await click('[data-act="noteOpen"]')
    await until(() => run('return Boolean(document.querySelector(".note-drawer textarea"))'), 'Notepad')
  }
  const openPlan = async () => {
    await run(`const { openNoteFile } = await import('/apps/notepad/ui/notepad.js'); await openNoteFile({ project: '~/demo', path: 'plan.md', folder: { project: '~/demo', dir: '' } })`)
    await until(() => run('return Boolean(document.querySelector(".note-drawer textarea"))'), 'the file')
  }
  const write = async value => {
    await run('const area = document.querySelector(".note-drawer textarea"); area.focus(); area.select()')
    await page.type(value)
  }

  await t.test('sketch: a reload right after a stroke', async () => {
    await reload()
    await openSketch()
    await draw()
    await reload()
    await openSketch()
    assert.equal(await shapes(), 1)
  })
  await t.test('sketch: attach to a chat', async () => {
    await run('const name = document.querySelector(".sk-name"); name.focus(); name.select()')
    await page.type('pump')
    await click('[data-do="attach"]')
    await until(() => run('return !document.querySelector(".sk-stage")'), 'attach')
    await reload()
    await openSketch()
    assert.equal(await shapes(), 1)
    assert.equal(await run('return document.querySelector(".sk-name").value'), 'pump')
  })
  await t.test('sketch: larger than the small browser store', async () => {
    await run(`const c = document.createElement('canvas'); c.width = c.height = 1900
      const x = c.getContext('2d'); const d = x.createImageData(1900, 1900)
      for (let i = 0; i < d.data.length; i += 65536) crypto.getRandomValues(d.data.subarray(i, i + 65536))
      for (let i = 3; i < d.data.length; i += 4) d.data[i] = 255
      x.putImageData(d, 0, 0)
      const { openSketch } = await import('/apps/painter/ui/sketch.js')
      openSketch({ image: await new Promise(done => c.toBlob(done, 'image/png')) })`)
    await until(async () => await shapes() === 2, 'the picture')
    await new Promise(resolve => setTimeout(resolve, 1500))
    await reload()
    await openSketch()
    await until(async () => await shapes() === 2, 'the large sketch after a reload', 8)
  })
  await t.test('sketch: clear empties it for good', async () => {
    await click('[data-do="clear"]')
    await reload()
    await openSketch()
    await new Promise(resolve => setTimeout(resolve, 500))
    assert.equal(await shapes(), 0)
  })
  for (const [name, isSavedByOldPage] of [['note: text typed while AION is down', false], ['note: the last one stays open when only an older draft is left', true]]) await t.test(name, async () => {
    fs.rmSync(inHome('Public/AION/Notes'), { recursive: true, force: true })
    await reload()
    await openNotes()
    await write('# Shopping')
    await until(() => run('return document.querySelector(".np-state").textContent === "Saved"'), 'the first save')
    const onDisk = () => fs.readdirSync(inHome('Public/AION/Notes')).map(file => fs.readFileSync(inHome(`Public/AION/Notes/${file}`), 'utf8')).sort()
    await aion.stop()
    await write('# Shopping list')
    await new Promise(resolve => setTimeout(resolve, 1200))
    await click('.note-drawer [data-do="new"]')
    await write('# Second')
    await click('.note-drawer [data-act="close"]')
    if (!isSavedByOldPage) await run('window.stop(); for (let id = setTimeout(() => {}); id > 0; id--) clearTimeout(id)')
    aion = await startAion(aion.port)
    if (isSavedByOldPage) await until(() => onDisk().includes('# Second'), 'the old page to save', 15)
    await reload()
    await openNotes()
    await until(async () => await text() === '# Second', 'the text', 8)
    await until(() => onDisk().join() === '# Second,# Shopping list', 'both notes on disk', 8)
    await until(() => run('return !localStorage.getItem("hub.notepad.kept:library")'), 'the draft to go')
  })
  await t.test('project note: unsaved text after close and reload', async () => {
    await reload()
    await openPlan()
    await write('second')
    await click('.note-drawer [data-act="close"]')
    await openPlan()
    assert.equal(await text(), 'second')
    await reload()
    await openPlan()
    assert.equal(await text(), 'second')
    assert.equal(fs.readFileSync(inHome('demo/plan.md'), 'utf8'), 'first')
    await click('.note-drawer [data-do="discard"]')
    assert.equal(await text(), 'first')
    await reload()
    await openPlan()
    assert.equal(await text(), 'first')
    await write('third')
    await click('.note-drawer [data-do="save"]')
    await until(() => fs.readFileSync(inHome('demo/plan.md'), 'utf8') === 'third', 'the save')
    await reload()
    fs.writeFileSync(inHome('demo/plan.md'), 'by an agent')
    await openPlan()
    assert.equal(await text(), 'by an agent')
    assert.deepEqual(await page.shown(), [])
  })
})
