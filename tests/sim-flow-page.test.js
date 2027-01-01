import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import { parseValue } from '../apps/circuit/shared/sim/value.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { symbols } from './sim-boards.js'

const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

function sheet() {
  const design = emptyDesign('sch')
  const put = (id, ref, value, x, y) => Object.fromEntries(pinsOf(design, addPart(design, symbols[id], id, { x, y, ref, value })).map(pin => [pin.name || pin.num, [pin.x, pin.y]]))
  const wire = (...points) => design.wires.push({ id: `w${design.wires.length}`, points })
  const name = (text, [x, y]) => design.labels.push({ id: `l${design.labels.length}`, name: text, x, y })
  const source = put('kitsim:VoltageSource', 'V1', 'pulse(0 5 0 1u 1u 5m 10m)', 25.4, 50.8)
  const one = put('basic:R', 'R1', '100', 63.5, 38.1)
  const led = put('basic:LED', 'D1', 'red', 88.9, 38.1)
  const two = put('basic:R', 'R2', '1k', 63.5, 50.8)
  const buzzer = put('kitsim:Buzzer', 'BZ1', '5', 88.9, 63.5)
  wire(source.P, [source.P[0], 38.1], one[1])
  wire([one[1][0] - 5.08, 38.1], [one[1][0] - 5.08, 50.8], two[1])
  wire(one[2], led.A)
  name('IN', source.P)
  name('IN', Object.values(buzzer)[0])
  for (const at of [source.N, led.K, two[2], Object.values(buzzer)[1]]) name('GND', at)
  return design
}

test('the sheet shows pin states, wire colors, moving current, its own speed, steps, hold and zoom', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name: 'flow', parent: '~/MyWork', kind: 'sch' }) })
  const file = inHome('MyWork/flow/flow.ahsch')
  fs.writeFileSync(file, JSON.stringify(sheet()))
  const { run } = browser
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const choose = (name, value) => run(`const el = document.querySelector('[data-sim="${name}"]'); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true }))`)
  const text = selector => run(`return document.querySelector(${JSON.stringify(selector)})?.textContent || ''`)
  const state = () => run('return document.querySelector(".cv-sim").dataset.state')
  const time = async () => parseValue(await text('[data-sim-time]')) ?? NaN
  const pin = key => run(`return document.querySelector('[data-simpin="${key}"]')?.dataset.state`)
  const shoot = async name => {
    if (!process.env.AION_SHOT) return
    await new Promise(resolve => setTimeout(resolve, 400))
    fs.writeFileSync(process.env.AION_SHOT.replace('.png', `-${name}.png`), await browser.shot())
  }
  await browser.go(`${hub.url}/#/design/${encodeURIComponent('~/MyWork/flow')}`)
  await until(() => run('return Boolean(document.querySelector(".cv-svg [data-id]"))'), 'the sheet')
  const saved = fs.readFileSync(file, 'utf8')

  await click('[data-sim="step"]')
  await until(async () => await state() === 'paused' && await time() > 0, 'the first step')
  const first = await time()
  await click('[data-sim="step"]')
  await until(async () => await time() > first * 1.5, 'the second step')
  assert.equal(await state(), 'paused')
  const stands = await time()
  await new Promise(resolve => setTimeout(resolve, 250))
  assert.equal(await time(), stands)
  assert.equal(await pin('R1.1'), 'high')
  assert.equal(await pin('D1.2') === 'low' || await pin('D1.1') === 'low', true)

  await choose('speed', '0.001')
  await click('[data-sim="play"]')
  await until(async () => /^(9[0-9]\d µ|1(\.\d)? m)s\/s$/.test(await text('[data-sim-pace]')), 'the slow speed', 20)
  await until(() => run('return [...document.querySelectorAll(".cv-flow-dot")].some(el => parseFloat(el.style.strokeDashoffset))'), 'the moving dots')
  const offset = () => run('return document.querySelector(".cv-flow-dot[style*=dashoffset]").style.strokeDashoffset')
  const was = await offset()
  await until(async () => await offset() !== was, 'the next place of a dot')
  await until(async () => await pin('R1.1') === 'high', 'a high pin', 25)
  assert.equal(await run('return getComputedStyle(document.querySelector("[data-simpin=\\"R1.1\\"]")).fill'), 'rgb(239, 68, 68)')
  await run('document.querySelector(".cv-svg").setAttribute("viewBox", "10 20 100 60")')
  await shoot('volts')
  const color = () => run('return document.querySelector(".cv-flow-wire[data-net=IN]").style.stroke')
  assert.match(await color(), /--good/)
  await choose('wires', 'amps')
  assert.match(await color(), /--warn/)
  await shoot('amps')
  await choose('wires', 'off')
  assert.equal(await run('return document.querySelector(".cv-flow-wires").style.display'), 'none')
  for (const [name, selector] of [['pins', '.cv-flow-pins'], ['flow', '.cv-flow-dots']]) {
    await click(`[data-view="${name}"]`)
    assert.equal(await run(`return document.querySelector('${selector}').style.display`), 'none')
    assert.equal(await run(`return JSON.parse(localStorage.getItem('aion-sim-view')).${name}`), false)
    await click(`[data-view="${name}"]`)
  }
  assert.equal(await run('return document.querySelector("[data-view=sound]").hidden'), false)
  await choose('speed', 'max')
  await until(async () => await time() > 0.1, 'the full speed', 20)
  await choose('speed', 'auto')

  const spot = await run('const box = document.querySelector(\'[data-simpin="R1.1"]\').getBoundingClientRect(); return [box.x + box.width / 2, box.y + box.height / 2]')
  await run(`document.querySelector('.cv-svg').dispatchEvent(new PointerEvent('pointermove', { clientX: ${spot[0]}, clientY: ${spot[1]}, bubbles: true }))`)
  await until(async () => /^R1\.1 · IN · .*V · .*A$/.test(await text('.cv-sim-tip')), 'the values under the mouse')
  await shoot('tip')

  await click('[data-winopen="scope"]')
  await click('[data-win="scope"] [data-plot="hold"]')
  const ink = () => run('const c = document.querySelector(".cv-sim-scope"); return c.toDataURL().length + c.toDataURL().slice(-400)')
  const frozen = await ink()
  const before = await time()
  await until(async () => await time() > before, 'the run behind the hold')
  assert.equal(await ink(), frozen)
  await click('[data-win="scope"] [data-plot="in"]')
  await until(async () => await ink() !== frozen, 'the zoom')
  await click('[data-win="scope"] [data-plot="fit"]')
  await click('[data-win="scope"] [data-plot="hold"]')
  await until(async () => await ink() !== frozen, 'the live plot')
  await shoot('scope')
  assert.equal(fs.readFileSync(file, 'utf8'), saved)
  await click('[data-sim="close"]')
  assert.equal(await run('return document.querySelectorAll(".cv-sim-flow").length + Number(!document.querySelector(".cv-sim-tip").hidden)'), 0)
})
