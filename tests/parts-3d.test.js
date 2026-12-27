import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import * as helper from './browser.js'
import { buildParts, visibleParts } from '../apps/circuit/shared/parts3d.js'

const { startAion, startBrowser, until } = helper
const skip = helper.NO_BROWSER ?? (!fs.existsSync(helper.CHROME) && 'needs Chrome')
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

const pads = [-2, 2].map((x, index) => ({ num: String(index + 1), x, y: 0, w: 1.6, h: 2.6, shape: 'rect' }))
const chip = { name: 'R_1206', draw: [], pads }
const board = {
  version: 1, kind: 'pcb', layers: 2, outline: { x: 0, y: 0, w: 40, h: 30 }, defs: { R_1206: chip }, vias: [], texts: [], tracks: [], pours: [], nets: {}, highlights: [],
  parts: [['R1', 20, 15], ['R2', 8, 8], ['R10', 32, 8], ['C1', 8, 22]].map(([ref, x, y], index) => ({ id: `p${index}`, ref, x, y, side: 'F', rot: 0, value: '10k', footprint: 'R_1206' }))
}

test('a hidden part takes its own mesh and labels away and leaves the rest', () => {
  const built = buildParts(board, point => point)
  assert.equal(built.boxes.length, 4)
  assert.equal(visibleParts(built, new Set()).vertices, built.vertices)
  const some = visibleParts(built, new Set(['p1']))
  const { first, end } = built.boxes[1]
  assert.deepEqual(some.boxes.map(box => box.part.ref), ['R1', 'R10', 'C1'])
  assert.deepEqual([...some.vertices], [...new Float32Array([...built.vertices.slice(0, first), ...built.vertices.slice(end)])])
  assert.ok(some.labels.every(label => label.index !== 1))
  assert.equal(visibleParts(built, new Set(['p0', 'p1', 'p2', 'p3'])).vertices.length, 0)
})

test('each part can be hidden and shown from the list, the board and the keyboard', { skip, timeout: 90000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const made = await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'chips', parent: '~/MyWork', kind: 'pcb' }) })
  assert.equal(made.status, 200)
  fs.writeFileSync(inHome('MyWork/chips/chips.ahpcb'), JSON.stringify(board))
  const { run, go, press } = browser
  const page = pane => `${hub.url}/#/design/${encodeURIComponent('~/MyWork/chips')}/${pane}`
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const listed = () => run('return [...document.querySelectorAll(".cv-3d-row:not([hidden])")].map(row => row.querySelector("b").textContent + (row.classList.contains("off") ? " off" : ""))')
  const count = () => run('return document.querySelector("[data-3d-count]").textContent')
  const tip = () => run('const tip = document.querySelector(".cv-3d-tip"); return tip.hidden ? "" : tip.querySelector("b").textContent')
  const key = (name, shift = false) => run(`document.querySelector(".cv-3d-canvas").dispatchEvent(new KeyboardEvent("keydown", { key: "${name}", shiftKey: ${shift}, bubbles: true }))`)
  const find = text => run(`const input = document.querySelector(".cv-3d-find input"); input.value = "${text}"; input.dispatchEvent(new Event("input"))`)
  const rest = () => new Promise(resolve => setTimeout(resolve, 600))
  const center = async () => {
    await rest()
    return run('const { x, y, width, height } = document.querySelector(".cv-3d-canvas").getBoundingClientRect(); return [x + width / 2, y + height / 2]')
  }
  const photo = async name => { if (process.env.AION_SHOT) fs.writeFileSync(`${process.env.AION_SHOT}-${name}.png`, await browser.shot()) }

  await go(page('3d'))
  await until(async () => (await listed()).length === 4, 'the parts')
  assert.equal(await run('return document.querySelector(".cv-3d-parts").hidden'), true)
  await click('[data-tool="list"]')
  assert.deepEqual(await listed(), ['C1', 'R1', 'R2', 'R10'])
  await click('[data-cam="top"]')
  await press(await center(), 30)
  assert.equal(await tip(), 'R1')
  await photo('all')

  await click('[data-part="0"] [data-eye]')
  assert.deepEqual([await listed(), await count(), await tip()], [['C1', 'R1 off', 'R2', 'R10'], '1 hidden', ''])
  await press(await center(), 30)
  assert.equal(await tip(), '')
  await photo('one')

  await click('[data-part="0"] [data-eye]')
  await press(await center(), 30)
  assert.deepEqual([await tip(), await count()], ['R1', ''])
  await key('h')
  assert.equal(await count(), '1 hidden')
  await key('H', true)
  assert.equal(await count(), '')

  await find('r')
  assert.deepEqual(await listed(), ['R1', 'R2', 'R10'])
  await click('[data-every="hide"]')
  await find('')
  assert.deepEqual(await listed(), ['C1', 'R1 off', 'R2 off', 'R10 off'])

  await run(`location.hash = ${JSON.stringify(new URL(page('pcb')).hash)}`)
  await until(() => run('return Boolean(document.querySelector(".cv-svg"))'), 'the PCB')
  await run(`location.hash = ${JSON.stringify(new URL(page('3d')).hash)}`)
  await until(async () => (await listed()).length === 4, 'the parts again')
  assert.equal(await count(), '3 hidden')

  await click('[data-tool="list"]')
  await click('[data-tool="parts"]')
  await click('[data-part="1"] [data-eye]')
  assert.deepEqual([await count(), await run('return document.querySelector("[data-tool=parts]").getAttribute("aria-pressed")')], ['2 hidden', 'true'])
})
