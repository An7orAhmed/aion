import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { emptyDesign, normalize } from '../apps/circuit/shared/core.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { draw } from './sim-boards.js'
import { stillBar } from './still-bar.js'

const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

const sheet = () => draw([
  ['kitsim:VoltageSource', 'V1', 'pulse(0 5 0 1u 1u 5m 10m)', 25.4, 50.8, { P: 'VIN', N: 'GND' }],
  ['kitsim:PushButton', 'SW1', '', 63.5, 38.1, { P: 'VIN', N: 'KEY' }],
  ['basic:R', 'R1', '220', 88.9, 38.1, { 1: 'KEY', 2: 'A' }],
  ['basic:LED', 'D1', 'green', 114.3, 38.1, { A: 'A', K: 'GND' }],
  ['basic:R', 'R2', '10', 63.5, 63.5, { 1: 'VIN', 2: 'GND' }]
])

const [PLUG, CHIP, LED, KEY] = ['test:PinHeader_1x02', 'test:R_0805', 'test:LED_0805', 'test:SW_Push']
const pad = (num, x) => ({ num, x, y: 0, w: 1, h: 1.3, shape: 'rect' })
const pair = (name, prefix) => ({ kind: 'footprint', name, prefix, pads: [pad('1', -1.5), pad('2', 1.5)], draw: [] })
function board() {
  const pcb = normalize({ ...emptyDesign('pcb'), outline: { x: 0, y: 0, w: 50, h: 30 }, nets: { VIN: ['J1.1', 'SW1.1', 'R2.1'], GND: ['J1.2', 'D1.2', 'R2.2'], KEY: ['SW1.2', 'R1.1'], A: ['R1.2', 'D1.1'] } })
  pcb.defs = Object.fromEntries([[PLUG, 'J'], [CHIP, 'R'], [LED, 'D'], [KEY, 'SW']].map(([name, prefix]) => [name, pair(name.split(':')[1], prefix)]))
  pcb.parts = [['J1', PLUG, 5, 15, 90], ['SW1', KEY, 15, 8, 0], ['R1', CHIP, 27, 8, 0], ['D1', LED, 39, 8, 0], ['R2', CHIP, 27, 20, 0]].map(([ref, footprint, x, y, rot], index) => ({ id: `p${index}`, ref, footprint, x, y, rot, side: 'F', value: '' }))
  const spot = (ref, num) => {
    const part = pcb.parts.find(item => item.ref === ref)
    const turn = part.rot * Math.PI / 180
    const x = num === 1 ? -1.5 : 1.5
    return [Number((part.x + x * Math.cos(turn)).toFixed(3)), Number((part.y - x * Math.sin(turn)).toFixed(3))]
  }
  const plus = spot('J1', 1)
  const minus = spot('J1', 2)
  pcb.tracks = [
    ['VIN', 0.15, [plus, [plus[0], 20], spot('R2', 1)]],
    ['VIN', 0.3, [plus, [10, plus[1]], [10, 8], spot('SW1', 1)]],
    ['KEY', 0.25, [spot('SW1', 2), spot('R1', 1)]],
    ['A', 0.25, [spot('R1', 2), spot('D1', 1)]],
    ['GND', 0.3, [minus, [minus[0], 3], [45, 3], [45, 20], spot('R2', 2)], 'B.Cu'],
    ['GND', 0.3, [spot('D1', 2), [45, 8]]]
  ].map(([net, width, points, layer = 'F.Cu'], index) => ({ id: `t${index}`, net, width, layer, points, radius: 0 }))
  pcb.vias = [minus, [45, 8], spot('R2', 2)].map(([x, y], index) => ({ id: `v${index}`, net: 'GND', x, y, size: 0.8, drill: 0.4 }))
  return pcb
}

test('the 3D board shows the running circuit: every layer, its values, controls, air and problems', { skip: NO_BROWSER, timeout: 150000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'live', parent: '~/MyWork', kind: 'both' }) })
  const files = ['ahsch', 'ahpcb'].map(type => inHome(`MyWork/live/live.${type}`))
  fs.writeFileSync(files[0], JSON.stringify(sheet()))
  fs.writeFileSync(files[1], JSON.stringify(board()))
  const { run, mouse } = browser
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const choose = (name, value) => run(`const el = document.querySelector('.cv-3d-pane [data-board="${name}"]'); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true }))`)
  const text = selector => run(`return document.querySelector(${JSON.stringify(selector)})?.textContent || ''`)
  const state = () => run('return document.querySelector(".cv-boardsim").dataset.state')
  const marks = () => run('return [...document.querySelectorAll(".cv-phys-marks span")].map(el => el.textContent)')
  const PREFIX = { p: 1e-12, n: 1e-9, µ: 1e-6, m: 1e-3, k: 1e3 }
  const amount = value => parseFloat(value) * (PREFIX[value.match(/^[\d.]+ ([pnµmk])(?=[VAΩTW])/)?.[1]] || 1)
  const top = async () => amount((await marks())[2] || '')
  const errors = () => run('return window.failures || []')
  const shoot = async name => {
    if (!process.env.AION_SHOT) return
    await new Promise(resolve => setTimeout(resolve, 700))
    fs.writeFileSync(process.env.AION_SHOT.replace('.png', `-${name}.png`), await browser.shot())
  }
  const scan = (selector, wanted) => run(`
    const canvas = document.querySelector('.cv-3d-canvas')
    const box = canvas.getBoundingClientRect()
    for (let y = box.y + 120; y < box.bottom; y += 7) for (let x = box.x + 20; x < box.right; x += 9) {
      canvas.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y, pointerType: 'mouse', pointerId: 1, bubbles: true }))
      const found = document.querySelector('${selector}')
      if (found && !found.closest('[hidden]') && ${wanted}.test(found.textContent)) return [x, y]
    }
    return null`)

  await browser.go(`${hub.url}/#/design/${encodeURIComponent('~/MyWork/live')}/3d`)
  await until(() => run('return Boolean(document.querySelector("[data-tool=simulate]")) && /mm/.test(document.querySelector("[data-3d-info]").textContent)'), 'the board')
  await run('window.failures = []; addEventListener("error", event => failures.push(event.message)); addEventListener("unhandledrejection", event => failures.push(String(event.reason)))')
  const saved = files.map(file => fs.readFileSync(file, 'utf8'))
  await click('[data-cam="top"]')
  await click('[data-tool="simulate"]')
  await until(async () => await state() === 'running' && (await marks()).every(Boolean), 'the running board', 30)
  for (const [layer, good] of Object.entries({
    volts: value => value > 2 && value < 5.1,
    amps: value => value > 20 && value < 300,
    drop: value => value > 0.001 && value < 1,
    ohms: value => value > 0.01 && value < 1,
    heat: value => value > 30,
    field: value => value > 1e-6 && value < 1e-2,
    waves: value => value > 1 && value < 3
  })) {
    await click(`[data-layer="${layer}"]`)
    await until(async () => good(await top()), `the ${layer} scale`, 15)
    await shoot(layer)
  }
  await until(async () => /^100 Hz · THD 4\d/.test(await run('return document.querySelector(".cv-phys-bars").dataset.title')), 'the harmonics of a square wave')
  await until(async () => /burns/.test(await text('.cv-phys-list')), 'the overloaded resistor', 20)

  const key = await scan('.cv-3d-tip b', /^SW1$/)
  await mouse('down', key)
  await until(async () => amount(await text('[data-3d-live]')) > 0.003, 'the current while the button is held')
  await shoot('held')
  await mouse('up', key)
  await scan('.cv-3d-tip b', /^D1$/)
  await until(async () => amount(await text('[data-3d-live]')) < 1e-4, 'the LED after the release')
  await click('[data-layer="volts"]')
  await scan('.cv-sim-tip', /^VIN/)
  assert.match(await text('.cv-boardsim ~ .cv-3d-body .cv-sim-tip'), /^VIN · .*V · .*A · .*V drop · .*Ω · .*°C$/)
  await shoot('tip')

  await choose('air', 'fan')
  await click('[data-layer="heat"]')
  await until(async () => parseFloat(await text('.cv-phys-facts')) > 30, 'the heat')
  await new Promise(resolve => setTimeout(resolve, 2500))
  const cool = parseFloat(await text('.cv-phys-facts'))
  await choose('air', 'sealed')
  await until(async () => parseFloat(await text('.cv-phys-facts')) > cool + 2, 'the closed box', 20)
  await choose('celsius', '900')
  assert.notEqual(await run('return document.querySelector("[data-board=celsius]").value'), '900')
  await choose('celsius', '85')
  await until(async () => parseFloat(await text('.cv-phys-facts')) > 85, 'the hot air', 20)

  await shoot('controls')
  assert.deepEqual(await run(stillBar('.cv-boardsim .cv-sim-bar')), { moved: [], count: 2, isLast: true })
  assert.deepEqual(await errors(), [])
  assert.deepEqual(files.map(file => fs.readFileSync(file, 'utf8')), saved)
  await click('.cv-boardsim [data-board="close"]')
  assert.equal(await run('return document.querySelector(".cv-boardsim").hidden && document.querySelector(".cv-phys").hidden && document.querySelector(".cv-phys-legend").hidden'), true)

  await run('localStorage.setItem("design-split-panes", "sch,3d"); location.hash = location.hash.replace(/3d$/, "split")')
  await until(() => run('return document.querySelectorAll(".cv-svg [data-id]").length > 0 && Boolean(document.querySelector("[data-tool=simulate]"))'), 'the split view')
  await click('[data-do="simulate"]')
  await until(async () => await state() === 'running' && await run('return !document.querySelector(".cv-phys-legend").hidden'), 'the board that follows the sheet', 20)
  await click('.cv-boardsim [data-board="play"]')
  await until(() => run('return document.querySelector(".cv-sim:not(.cv-boardsim)").dataset.state === "paused"'), 'the pause on both')
  await click('.cv-boardsim [data-board="close"]')
  assert.equal(await run('return document.querySelector(".cv-sim:not(.cv-boardsim)").hidden'), false)
  await click('.cv-sim:not(.cv-boardsim) [data-sim="close"]')

  fs.writeFileSync(files[1], JSON.stringify({ ...board(), tracks: [], vias: [] }))
  await until(async () => { await click('[data-tool="simulate"]'); return until(async () => /No tracks/.test(await text('.cv-phys-list')), 'the note', 3).catch(() => click('.cv-boardsim [data-board="close"]') && null) }, 'the note about a board without tracks', 25)
  assert.deepEqual(await errors(), [])
})
