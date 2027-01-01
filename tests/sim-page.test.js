import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import basic from '../apps/circuit/library/symbols/basic.js'

const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))
const kitsim = JSON.parse(fs.readFileSync(new URL('../apps/circuit/library/symbols/kitsim.json', import.meta.url)))
const symbols = Object.fromEntries([...kitsim.map(item => [`kitsim:${item.name}`, item]), ...basic.map(item => [`basic:${item.name}`, item])])

function draw(parts, wires = []) {
  const design = emptyDesign('sch')
  for (const [id, ref, value, x, y, nets] of parts) {
    const part = addPart(design, symbols[id], id, { x, y, ref, value })
    for (const pin of pinsOf(design, part)) if (nets[pin.name]) design.labels.push({ id: `l${design.labels.length}`, name: nets[pin.name], x: pin.x, y: pin.y })
  }
  design.wires = wires.map((points, index) => ({ id: `w${index}`, points }))
  return design
}

async function picture(browser, name) {
  if (!process.env.AION_SHOT) return
  await new Promise(resolve => setTimeout(resolve, 600))
  fs.writeFileSync(process.env.AION_SHOT.replace('.png', `-${name}.png`), await browser.shot())
}

const plug = { kind: 'symbol', name: 'PLUG', prefix: 'J', pins: [{ num: '1', name: 'MINUS', x: -5.08, y: 0 }, { num: '2', name: 'PLUS', x: -5.08, y: 2.54 }], draw: [{ t: 'rect', x: -2.54, y: -2.54, w: 7.62, h: 7.62 }] }
symbols['custom:PLUG'] = plug
symbols['custom:MYSTERY'] = { ...plug, name: 'MYSTERY', prefix: 'U' }
const board = () => draw([
  ['custom:PLUG', 'J1', 'BAT IN', 50.8, 50.8, { MINUS: 'GND', PLUS: 'IN' }],
  ['basic:R', 'R1', '1k', 101.6, 50.8, { 1: 'IN', 2: 'OUT' }],
  ['basic:R', 'R2', '1k', 127, 76.2, { 1: 'OUT', 2: 'GND' }],
  ['custom:MYSTERY', 'U1', 'BLACK BOX', 50.8, 76.2, { MINUS: 'GND', PLUS: 'OUT' }],
  ['custom:MYSTERY', 'U2', 'BLACK BOX', 50.8, 101.6, { MINUS: 'GND', PLUS: 'OUT' }]
])

const filter = value => draw([
  ['kitsim:VoltageSource', 'V1', 'pulse(0 5 0 1u 1u 5m 10m)', 50.8, 50.8, { P: 'IN', N: 'GND' }],
  ['kitsim:SwitchSPST', 'SW1', '', 88.9, 50.8, { P: 'IN', N: 'SW' }],
  ['basic:R', 'R1', value, 127, 50.8, { 1: 'SW', 2: 'OUT' }],
  ['basic:C', 'C1', '1u', 165.1, 50.8, { 1: 'OUT', 2: 'GND' }]
])

test('a schematic runs in the page: values on the nets, a switch, the scope, a changed part, a clear error', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const headers = { 'x-aion': '1', 'content-type': 'application/json' }
  const made = await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers, body: JSON.stringify({ name: 'filter', parent: '~/MyWork', kind: 'sch' }) })
  assert.equal(made.status, 200)
  const file = inHome('MyWork/filter/filter.ahsch')
  fs.writeFileSync(file, JSON.stringify(filter('1k')))

  const { run, go } = browser
  const shoot = name => picture(browser, name)
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const state = () => run('return document.querySelector(".cv-sim").dataset.state')
  const volts = net => run(`return document.querySelector('.cv-sim-net[data-net="${net}"] b')?.textContent`)
  const inked = () => run('const c = document.querySelector(".cv-sim-scope"); return c.getContext("2d").getImageData(0, 0, c.width, c.height).data.some(value => value > 0)')

  await go(`${hub.url}/#/design/${encodeURIComponent('~/MyWork/filter')}`)
  await until(() => run('return Boolean(document.querySelector(".cv-svg [data-id]"))'), 'the sheet')
  assert.equal(await run('return getComputedStyle(document.querySelector(".cv-sim")).display'), 'none')
  await click('[data-do="simulate"]')
  await until(async () => await state() === 'running', 'the run')
  await until(async () => /^5 V$/.test(await volts('IN')), 'the source')
  assert.match(await volts('OUT'), /^(0|[\d.]+ [µn]?m?) ?V$/)
  assert.ok(await inked())
  await click('.cv-sim-live [data-live="0"]')
  await until(async () => parseFloat(await volts('OUT')) > 4 && / V$/.test(await volts('OUT')), 'the charged capacitor')
  assert.match(await run('return document.querySelector("[data-simnet=OUT]").textContent'), /V$/)
  await shoot('run')
  await click('[data-sim="play"]')
  assert.equal(await state(), 'paused')
  const held = await run('return document.querySelector("[data-sim-time]").textContent')
  await new Promise(resolve => setTimeout(resolve, 300))
  assert.equal(await run('return document.querySelector("[data-sim-time]").textContent'), held)
  await click('.cv-sim-net[data-net="SW"]')
  assert.equal(await run('return document.querySelectorAll(".cv-sim-net.on").length'), 2)
  await click('[data-sim="play"]')

  const later = Date.now() / 1000 + 5
  fs.writeFileSync(file, JSON.stringify(filter('<b>nope</b>')))
  fs.utimesSync(file, later, later)
  await until(async () => await state() === 'stale', 'the changed sheet')
  assert.equal(await run('return document.querySelector(".cv-sim-volts")'), null)
  await click('[data-sim="play"]')
  await until(async () => await state() === 'failed', 'the refusal')
  assert.equal(await run('return document.querySelector(".cv-sim-issue.cv-sim-error").textContent'), 'R1: cannot read "<b>nope</b>", write it like 10k or 100n')
  assert.equal(await run('return document.querySelector(".cv-sim-issues b")'), null)
  await shoot('error')
  fs.writeFileSync(file, JSON.stringify(filter('2k')))
  fs.utimesSync(file, later + 5, later + 5)
  await until(async () => await state() === 'stale', 'the repaired sheet')
  await click('[data-sim="again"]')
  await until(async () => parseFloat(await run('return document.querySelector("[data-sim-time]").textContent')) > 20 && await state() === 'running', 'the second run')
  await shoot('again')
  await click('[data-sim="close"]')
  assert.equal(await run('return getComputedStyle(document.querySelector(".cv-sim")).display'), 'none')
})

test('a part gets its model in Properties: a plug becomes a source, two unknown parts become a load', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const headers = { 'x-aion': '1', 'content-type': 'application/json' }
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers, body: JSON.stringify({ name: 'board', parent: '~/MyWork', kind: 'sch' }) })
  const file = inHome('MyWork/board/board.ahsch')
  fs.writeFileSync(file, JSON.stringify(board()))
  const { run, go } = browser
  const shoot = name => picture(browser, name)
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const text = selector => run(`return document.querySelector(${JSON.stringify(selector)})?.textContent`)
  const fill = (selector, value) => run(`const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true }))`)
  const partOf = ref => JSON.parse(fs.readFileSync(file)).parts.find(part => part.ref === ref)
  const ready = () => until(() => run('const el = document.querySelector("#cvsim"); return Boolean(el) && !el.disabled'), 'the models')

  await go(`${hub.url}/#/design/${encodeURIComponent('~/MyWork/board')}`)
  await until(() => run('return Boolean(document.querySelector(".cv-svg [data-id]"))'), 'the sheet')
  await click('[data-do="simulate"]')
  await until(async () => await run('return document.querySelector(".cv-sim").dataset.state') === 'running', 'the run')
  await click('[data-sim="issues"]')
  await shoot('issues')
  await click('.cv-sim-issue[data-ids*=" "] + [data-fix]')
  await ready()
  assert.equal(await text('.cv-simnote'), 'no model')
  assert.equal(await run('return document.querySelector("#cvsimall").checked'), true)
  await fill('#cvsim', 'resistor')
  assert.equal(await run('return document.querySelectorAll("[data-port]").length'), 2)
  await fill('[data-param="r"]', 'much')
  await click('#ok')
  assert.ok(await run('return Boolean(document.querySelector("#cvsim"))'))
  await fill('[data-param="r"]', '2k')
  await fill('[data-port="p"]', '2')
  await fill('[data-port="n"]', '1')
  await shoot('load')
  await click('#ok')
  await until(() => Boolean(partOf('U2').sim), 'the saved load')
  assert.deepEqual(partOf('U1').sim, { model: 'resistor', params: { r: 2000 }, pins: { p: '2', n: '1' } })
  assert.deepEqual(partOf('U2').sim, partOf('U1').sim)

  const plugId = partOf('J1').id
  await run(`const el = document.querySelector('.cv-svg [data-id="${plugId}"]'); const box = el.getBoundingClientRect(); for (const type of ['pointerdown', 'pointerup']) el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, pointerId: 1 }))`)
  await click('[data-do="edit"]')
  await ready()
  assert.equal(await text('.cv-simnote'), 'nothing plugged in')
  await fill('#cvsim', 'vsource')
  assert.match(await text('.cv-simnote.bad'), /cannot read "BAT IN"/)
  await fill('#cvsimval', '12')
  await fill('[data-port="p"]', '2')
  await fill('[data-port="n"]', '1')
  await shoot('source')
  if (process.env.AION_SHOT) {
    await browser.resize(390, 844)
    await shoot('phone')
    await browser.resize(1200, 800)
  }
  await click('#ok')
  await until(() => Boolean(partOf('J1').sim), 'the saved source')
  await click('[data-sim="again"]')
  await until(async () => await text('.cv-sim-net[data-net="OUT"] b') === '4 V', 'the loaded divider')
  await shoot('done')
})
