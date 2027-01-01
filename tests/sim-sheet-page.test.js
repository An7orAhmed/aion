import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { parseValue } from '../apps/circuit/shared/sim/value.js'
import { draw } from './sim-boards.js'

const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

const panel = () => {
  const design = draw([
    ['kitsim:VoltageSource', 'V1', '5', 25.4, 50.8, { P: 'VCC', N: 'GND' }],
    ['kitsim:PushButton', 'SW1', '', 63.5, 38.1, { P: 'VCC', N: 'KEY' }],
    ['basic:R', 'R1', '220', 88.9, 38.1, { 1: 'KEY', 2: 'A' }],
    ['basic:LED', 'D1', 'green', 114.3, 38.1, { A: 'A', K: 'GND' }],
    ['kitsim:Potentiometer', 'RV1', '10k', 63.5, 63.5, { A: 'VCC', W: 'WIPE', B: 'GND' }],
    ['kitsim:SwitchSPDT', 'SW2', '', 101.6, 63.5, { C: 'PICK', A: 'VCC', B: 'GND' }],
    ['basic:R', 'R2', '10k', 127, 63.5, { 1: 'PICK', 2: 'GND' }]
  ])
  return design
}

test('the sheet is the control panel: a held button, a switch and a knob work on their symbols', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'panel', parent: '~/MyWork', kind: 'sch' }) })
  const file = inHome('MyWork/panel/panel.ahsch')
  fs.writeFileSync(file, JSON.stringify(panel()))
  const { run, mouse, drag, press } = browser
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const state = () => run('return document.querySelector(".cv-sim").dataset.state')
  const volts = async net => parseValue(await run(`return document.querySelector('[data-simnet="${net}"]')?.textContent`)) ?? NaN
  const glow = () => run('return Number(document.querySelector("[data-glow=D1]")?.style.opacity || 0)')
  const value = ref => run(`return Number(document.querySelector('.cv-sim-part[data-ref="${ref}"]').dataset.value)`)
  const spotOf = (ref, part = 'rect') => run(`const box = document.querySelector('.cv-sim-part[data-ref="${ref}"] ${part}').getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]`)
  const title = () => run('return document.querySelector(".cv-part-title")?.textContent || ""')
  const shoot = async name => {
    if (!process.env.AION_SHOT) return
    await new Promise(resolve => setTimeout(resolve, 500))
    fs.writeFileSync(process.env.AION_SHOT.replace('.png', `-${name}.png`), await browser.shot())
  }

  await browser.go(`${hub.url}/#/design/${encodeURIComponent('~/MyWork/panel')}`)
  await until(() => run('return Boolean(document.querySelector(".cv-svg [data-id]"))'), 'the sheet')
  assert.equal(await run('return document.querySelectorAll(".cv-sim-part").length'), 0)
  const saved = fs.readFileSync(file, 'utf8')
  await click('[data-do="simulate"]')
  await until(async () => await state() === 'running' && await run('return document.querySelectorAll(".cv-sim-part").length') === 3, 'the controls')
  await until(async () => Math.abs(await volts('WIPE') - 2.5) < 0.05, 'the middle of the knob')
  assert.ok(await glow() < 0.02)
  if (process.env.AION_SHOT) await run('document.querySelector(".cv-svg").setAttribute("viewBox", "20 20 120 60")')
  await shoot('idle')

  const key = await spotOf('SW1')
  await mouse('down', key)
  await until(async () => await glow() > 0.3, 'the LED while the button is held')
  assert.equal(await value('SW1'), 1)
  await shoot('held')
  await mouse('up', key)
  await until(async () => await glow() < 0.02, 'the LED after the release')
  assert.equal(await value('SW1'), 0)
  await press(key, 1)
  await press(key, 1)
  await until(async () => await value('SW1') === 0, 'the release after a quick double press')
  assert.equal(await title(), '')

  await until(async () => Math.abs(await volts('PICK') - 5) < 0.05, 'the first throw')
  await press(await spotOf('SW2'), 20)
  await until(async () => Math.abs(await volts('PICK')) < 0.05, 'the other throw')
  assert.equal(await value('SW2'), 1)

  const knob = await spotOf('RV1', 'circle')
  const width = await run('return document.querySelector(".cv-sim-part[data-ref=RV1] path").getBoundingClientRect().width')
  await drag(knob, [knob[0] - width, knob[1] + 40])
  await until(async () => await value('RV1') === 0 && await volts('WIPE') > 4.9, 'the knob at its end')
  const end = await spotOf('RV1', 'circle')
  await drag(end, [end[0] + width * 0.75, end[1]])
  await until(async () => Math.abs(await volts('WIPE') - 1.25) < 0.2, 'the knob at three quarters')
  await shoot('turned')
  assert.equal(await state(), 'running')

  const name = await run('const box = [...document.querySelectorAll(".cv-svg .cv-plabel")].find(el => el.textContent === "SW1").getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]')
  await press(name, 20)
  await until(async () => await title() === 'SW1', 'the properties by its name')
  assert.equal(await value('SW1'), 0)
  assert.equal(fs.readFileSync(file, 'utf8'), saved)

  await click('[data-sim="close"]')
  assert.equal(await run('return document.querySelectorAll(".cv-sim-part").length'), 0)
})
