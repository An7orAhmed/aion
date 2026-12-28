import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const skip = process.platform !== 'darwin' ? 'macOS dialogs only' : NO_BROWSER
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

const board = { version: 1, kind: 'pcb', layers: 2, outline: { x: 0, y: 0, w: 30, h: 20 }, defs: {}, vias: [], texts: [], parts: [], nets: {}, tracks: [], pours: [] }
const sheet = { version: 1, kind: 'sch', defs: {}, sheets: [{ id: 's1', name: 'Main', parts: [], wires: [], labels: [], texts: [] }] }

test('PDF and Gerber ask where to save and start in the project folder', { skip, timeout: 90000 }, async () => {
  const folder = inHome('MyWork/radio')
  const other = inHome('Fab')
  for (const dir of [inHome('MyWork'), inHome('bin'), other]) fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(inHome('bin/osascript'), '#!/bin/sh\nfor item in "$@"; do echo "$item"; done > "$HOME/asked"\ncat "$HOME/answer" 2>/dev/null && exit 0\ncat "$HOME/problem" >&2\nexit 1\n', { mode: 0o755 })
  process.env.PATH = `${inHome('bin')}:${process.env.PATH}`
  const answer = text => fs.writeFileSync(inHome('answer'), text)
  const refuse = text => {
    fs.rmSync(inHome('answer'), { force: true })
    fs.writeFileSync(inHome('problem'), text)
  }
  const asked = () => fs.readFileSync(inHome('asked'), 'utf8').trim().split('\n')

  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const headers = { 'x-aion': '1', 'content-type': 'application/json' }
  const made = await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers, body: JSON.stringify({ name: 'radio', parent: '~/MyWork', kind: 'both' }) })
  assert.equal(made.status, 200)
  fs.writeFileSync(`${folder}/radio.ahpcb`, JSON.stringify(board))
  fs.writeFileSync(`${folder}/radio.ahsch`, JSON.stringify(sheet))

  const save = async (name, text) => (await fetch(`${hub.url}/api/save-as?${new URLSearchParams({ name, start: '~/MyWork/radio' })}`, { method: 'POST', headers, body: text })).json()
  refuse('execution error: User canceled. (-128)')
  assert.deepEqual(await save('a.pdf', 'one'), { cancelled: true })
  refuse('execution error: Not authorized. (-1743)')
  assert.match((await save('a.pdf', 'one')).error, /Not authorized/)
  answer(`${other}/plain\n`)
  assert.equal((await save('../a.pdf', 'one')).short, '~/Fab/plain.pdf')
  assert.equal(asked().at(-1).includes('/'), false)
  assert.match((await save('a.pdf', 'two')).error, /already there/)
  assert.equal(fs.readFileSync(`${other}/plain.pdf`, 'utf8'), 'one')

  const { run, go } = browser
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const ready = selector => until(() => run(`const item = document.querySelector(${JSON.stringify(selector)}); return Boolean(item && !item.disabled)`), selector)
  await go(`${hub.url}/#/design/${encodeURIComponent('~/MyWork/radio')}`)
  await ready('[data-do="export"]')
  await click('[data-do="export"]')
  await ready('.exp-modal [data-export]')
  await until(() => run('return getComputedStyle(document.querySelector(".exp-modal")).opacity === "1"'), 'the export window')
  if (process.env.AION_SHOT) fs.writeFileSync(process.env.AION_SHOT, await browser.shot())
  await run('for (const card of document.querySelectorAll(".exp-card.on:not([data-format=gerber])")) card.click()')
  answer(`${folder}/\n`)
  await click('.exp-modal [data-export]')
  await until(() => fs.readdirSync(`${folder}/export/gerber`).length > 3, 'the Gerber files')
  assert.deepEqual(asked().slice(-2), ['Choose where to save', folder])

  for (const kind of ['sch', 'pcb']) {
    await go(`${hub.url}/?${kind}#/design/${encodeURIComponent('~/MyWork/radio')}/${kind}`)
    await ready('[data-do="export"]')
    await click('[data-do="export"]')
    await ready('.exp-modal [data-pdf]')
    await click('.exp-modal [data-pdf]')
    await ready('#pdfsave')
    answer(`${other}/${kind}.pdf\n`)
    await click('#pdfsave')
    await until(() => fs.existsSync(`${other}/${kind}.pdf`), `the ${kind} PDF`)
    assert.equal(fs.readFileSync(`${other}/${kind}.pdf`).subarray(0, 5).toString(), '%PDF-')
    const [title, start, name] = asked().slice(-3)
    assert.deepEqual([title, start], ['Save as', folder])
    assert.match(name, new RegExp(`^radio.*-${kind}\\.pdf$`))
  }

  await go(`${hub.url}/?bom#/design/${encodeURIComponent('~/MyWork/radio')}/sch`)
  await ready('[data-do="bom"]')
  await click('[data-do="bom"]')
  await ready('[data-csv="save"]')
  answer(`${other}/parts.csv\n`)
  await click('[data-csv="save"]')
  await until(() => fs.existsSync(`${other}/parts.csv`), 'the BOM')
  assert.deepEqual(asked().slice(-2), [folder, 'radio-bom.csv'])
})
