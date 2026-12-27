import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { CHROME, startAion, startBrowser, until } from './browser.js'
const skip = !fs.existsSync(CHROME) && 'needs Chrome'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

const pad = { name: 'pad', draw: [{ type: 'line', points: [[-2, -2], [2, -2]] }], pads: [{ num: '1', x: 0, y: 0, w: 1, h: 1, shape: 'rect' }] }
const board = {
  version: 1, kind: 'pcb', layers: 4, outline: { x: 0, y: 0, w: 60, h: 40 }, defs: { pad }, vias: [], texts: [{ id: 'n1', x: 5, y: 5, text: 'NOTE' }], highlights: [],
  parts: [['J1', 10, 10, 'F'], ['J2', 40, 10, 'F'], ['J3', 10, 20, 'B'], ['J4', 40, 20, 'B']].map(([ref, x, y, side], index) => ({ id: `p${index}`, ref, x, y, side, rot: 0, value: '', footprint: 'pad' })),
  nets: { RF_A: ['J1.1', 'J2.1'], B: ['J3.1', 'J4.1'], GND: [] },
  tracks: [{ id: 't1', net: 'RF_A', layer: 'F.Cu', width: 0.1, points: [[10, 10], [40, 10]] }, { id: 't2', net: 'B', layer: 'B.Cu', width: 0.3, points: [[10, 20], [40, 20]] }],
  pours: [{ id: 'pour_in1', layer: 'In1.Cu', net: 'GND', clearance: 0.2, removeIslands: false }],
  classes: { rf: { nets: ['RF_*'], impedance: 50 } }, environment: { temps: [-20, 60], air: 'open', altitude: 0, wind: 1 }
}

test('layers can be hidden, the tool and the check button validate the board', { skip, timeout: 90000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const headers = { 'x-aion': '1', 'content-type': 'application/json' }
  const made = await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers, body: JSON.stringify({ name: 'radio', parent: '~/MyWork', kind: 'pcb' }) })
  assert.equal(made.status, 200)
  fs.writeFileSync(inHome('MyWork/radio/radio.ahpcb'), JSON.stringify(board))

  const ask = (file, temps = '') => fetch(`${hub.url}/api/circuit/validate?project=${encodeURIComponent('~/MyWork/radio')}&file=${file}${temps}`, { headers })
  const out = await (await ask('radio.ahpcb')).json()
  assert.deepEqual([out.result, out.impedance[0].setups.length], ['failed', 2])
  assert.deepEqual((await (await ask('radio.ahpcb', '&temps=0,20,40')).json()).environment.temps, [0, 20, 40])
  assert.deepEqual([(await ask('radio.ahpcb', '&temps=x')).status, (await ask('../radio.ahpcb')).status, (await ask('radio.ahsch')).status], [400, 400, 400])

  const { run, go } = browser
  const has = selector => run(`return Boolean(document.querySelector(${JSON.stringify(selector)}))`)
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  await go(`${hub.url}/#/design/${encodeURIComponent('~/MyWork/radio')}`)
  await until(() => has('.cv-svg [data-id="t2"]'), 'the board')
  await click('[data-do="layer"]')
  assert.deepEqual(await run('return [...document.querySelectorAll(".cv-layers [data-eye]")].map(item => item.dataset.eye)'), ['F.Cu', 'In1.Cu', 'In2.Cu', 'B.Cu', 'Silkscreen'])
  if (process.env.AION_SHOT) fs.writeFileSync(process.env.AION_SHOT, await browser.shot())
  await click('.cv-layers [data-eye="B.Cu"]')
  assert.deepEqual([await has('.cv-svg [data-id="t2"]'), await has('.cv-svg [data-id="p2"]'), await has('.cv-svg [data-id="t1"]'), await has('.cv-layers')], [false, false, true, true])
  await click('.cv-layers [data-eye="In1.Cu"]')
  assert.equal(await has('.cv-svg .cv-pour-fill.in1'), false)
  await click('.cv-layers [data-eye="Silkscreen"]')
  assert.equal(await has('.cv-svg [data-id="n1"]'), false)
  assert.equal(await run('return document.querySelector(".cv-layers [data-eye=\\"F.Cu\\"]").disabled'), true)
  await run('document.querySelector(".cv-svg").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 1 }))')
  await until(async () => !await has('.cv-layers'), 'the menu to close')
  await click('[data-do="layer"]')
  await click('.cv-layers [data-pick="B.Cu"]')
  assert.deepEqual([await has('.cv-svg [data-id="t2"]'), await run('return document.querySelector("[data-do=layer]").textContent')], [true, 'B.Cu−2'])
  await click('.cv-layers [data-all]')
  assert.deepEqual([await has('.cv-svg .cv-pour-fill.in1'), await has('.cv-svg [data-id="n1"]')], [true, true])

  await click('.cv-check')
  await until(() => run('return /Impedance RF_A/.test(document.querySelector(".cv-checks-list")?.textContent)'), 'the impedance error', 30)
  assert.equal(JSON.parse(fs.readFileSync(inHome('MyWork/radio/radio.ahpcb'), 'utf8')).tracks.length, 2)
})
