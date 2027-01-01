import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { avr, chipBoard } from './sim-boards.js'

const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

async function openBoard(name, design, firmware) {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name, parent: '~/MyWork', kind: 'sch' }) })
  const file = inHome(`MyWork/${name}/${name}.ahsch`)
  fs.writeFileSync(file, JSON.stringify(design))
  fs.writeFileSync(inHome(`MyWork/${name}/main.hex`), avr(firmware))
  const { run, go } = browser
  await go(`${hub.url}/#/design/${encodeURIComponent(`~/MyWork/${name}`)}`)
  await until(() => run('return Boolean(document.querySelector(".cv-svg [data-id]"))'), 'the sheet')
  return {
    idOf: ref => design.parts.find(part => part.ref === ref).id,
    file, run, resize: browser.resize,
    click: selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`),
    text: selector => run(`return document.querySelector(${JSON.stringify(selector)})?.textContent`),
    fill: (selector, value) => run(`const el = document.querySelector(${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('change', { bubbles: true }))`),
    async shoot(shot) {
      if (!process.env.AION_SHOT) return
      await new Promise(resolve => setTimeout(resolve, 600))
      fs.writeFileSync(process.env.AION_SHOT.replace('.png', `-${shot}.png`), await browser.shot())
    }
  }
}
const isShown = ({ run }, selector) => run(`return document.querySelector(${JSON.stringify(selector)}).offsetParent !== null`)

test('firmware set in Properties runs: the LED glows, serial talks both ways, logic shows the pins', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  const page = await openBoard('blinker', chipBoard('blink'), 'blink.hex')
  const { file, run, click, text, fill, shoot } = page
  fs.writeFileSync(inHome('MyWork/blinker/echo.hex'), avr('serial_echo.hex'))
  const chip = () => JSON.parse(fs.readFileSync(file)).parts.find(({ ref }) => ref === 'U1')
  await click('[data-do="simulate"]')
  await until(async () => await run('return document.querySelector(".cv-sim").dataset.state') === 'running', 'the run without firmware')
  await click('[data-winopen="serial"]')
  assert.equal(await run('return document.querySelector(".cv-serial-text").dataset.empty'), 'No firmware in a chip')
  const setFirmware = async name => {
    await run(`const el = document.querySelector('.cv-svg [data-id="${chip().id}"]'); const box = el.getBoundingClientRect(); for (const [type, target] of [['pointerdown', el], ['pointerup', el.ownerSVGElement]]) target.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX: box.x + box.width / 2, clientY: box.y + box.height / 2, pointerId: 1 }))`)
    await click('[data-do="edit"]')
    await until(() => run('const el = document.querySelector("#cvsim"); return Boolean(el) && !el.disabled'), 'the models')
    await until(() => run('return document.querySelectorAll("#cvsimfws option").length === 2'), 'the firmware list')
    await fill('#cvsimfw', name)
  }
  await setFirmware('notes.txt')
  assert.match(await text('.cv-simnote.bad'), /must be a .hex/)
  await fill('#cvsimfw', 'main.hex')
  await shoot('firmware')
  await until(() => chip().sim?.firmware === 'main.hex', 'the saved firmware')
  await click('[data-sim="again"]')
  const glow = () => run('return Number(document.querySelector("[data-glow=D1]")?.style.opacity || 0)')
  await until(async () => await glow() > 0.3, 'the LED on')
  await shoot('glow')
  await until(async () => await glow() < 0.02, 'the LED off')
  await click('.cv-sim-net[data-net="LED"]:not(.on)').catch(() => {})
  await fill('[data-sim="span"]', '5')
  await click('[data-winopen="logic"]')
  await until(async () => /^[\d.]+ m?Hz \d+%$/.test(await text('[data-win="logic"] .cv-sim-net[data-net="LED"] b')), 'the blink rate', 25)
  await shoot('logic')

  await setFirmware('echo.hex')
  await until(() => chip().sim?.firmware === 'echo.hex', 'the other firmware')
  await click('[data-sim="again"]')
  await until(async () => /Hello from AVR/.test(await text('.cv-serial-text')), 'the greeting')
  await run('const el = document.querySelector(".cv-serial input"); el.value = "<b>k"; el.form.requestSubmit()')
  await until(async () => /Got <\nGot b\nGot >\nGot k/.test(await text('.cv-serial-text')), 'the answer')
  assert.equal(await run('return document.querySelector(".cv-serial-text b")'), null)
  await shoot('serial')
  await click('[data-clear]')
  assert.equal(await text('.cv-serial-text'), '')
  fs.rmSync(inHome('MyWork/blinker/echo.hex'))
  await click('[data-sim="again"]')
  await until(async () => /U1: No firmware at echo.hex/.test(await text('.cv-sim-issue.cv-sim-error')), 'the missing file')
})

test('an LCD shows its text on its own symbol, and moves with the sheet', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  const page = await openBoard('lcd', chipBoard('lcd', { firmware: 'main.hex' }), 'lcd_hello.hex')
  await page.click('[data-do="simulate"]')
  await until(async () => /^Hello, KitSim!  \nUp \d+ s/.test(await page.text('.cv-lcd')), 'the text', 25)
  assert.equal(await isShown(page, '.cv-screens'), false)
  assert.equal(await isShown(page, '[data-winopen="screen"]'), false)
  const inside = () => page.run(`const [face, part] = ['.cv-faces .cv-lcd', '.cv-svg [data-id="${page.idOf('LCD1')}"] .cv-hit'].map(selector => document.querySelector(selector).getBoundingClientRect()); return face.width > 20 && face.left >= part.left && face.right <= part.right + 1 && face.top >= part.top && face.bottom <= part.bottom`)
  assert.equal(await inside(), true)
  const before = await page.run('return document.querySelector(".cv-lcd").getBoundingClientRect().width')
  await page.run('const svg = document.querySelector(".cv-svg"); const [x, y, w, h] = svg.getAttribute("viewBox").split(" ").map(Number); svg.setAttribute("viewBox", [x + 20, y, w / 1.5, h / 1.5].join(" "))')
  await until(async () => await page.run('return document.querySelector(".cv-lcd").getBoundingClientRect().width') > before * 1.3, 'the bigger display')
  assert.equal(await inside(), true)
  await page.shoot('lcd')
  if (!process.env.AION_SHOT) return
  await page.resize(390, 844)
  await page.shoot('lcd-phone')
})

test('a color display is drawn in its own colors and a digit lights only its driven segments', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  const page = await openBoard('tft', chipBoard('tft', { firmware: 'main.hex' }), 'tft_demo.hex')
  await page.click('[data-do="simulate"]')
  const pixel = (x, y) => page.run(`const c = document.querySelector('[data-screen=TFT1] canvas'); return c?.width === 128 ? Array.from(c.getContext('2d').getImageData(${x}, ${y}, 1, 1).data).join() : ''`)
  await until(async () => await pixel(120, 20) === '255,255,255,255', 'the white bar', 25)
  const colors = [await pixel(8, 20), await pixel(80, 20), await pixel(64, 70)]
  await page.shoot('tft')
  assert.deepEqual(colors, ['255,0,0,255', '0,0,255,255', '0,0,0,255'])
  const lit = await page.run('return Array.from(document.querySelectorAll("[data-screen=DS1] path")).filter(el => el.style.stroke).map(el => el.dataset.seg).join("")')
  assert.equal(lit, 'bc')
})

test('a display on a header keeps its window, the sheet stays free', { skip: NO_BROWSER, timeout: 90000 }, async () => {
  const design = chipBoard('lcd', { firmware: 'main.hex' })
  const plug = design.parts.find(({ ref }) => ref === 'LCD1')
  const pins = Object.fromEntries(['vss', 'vdd', 'v0', 'rs', 'rw', 'e', 'd0', 'd1', 'd2', 'd3', 'd4', 'd5', 'd6', 'd7', 'bla', 'blk'].map((port, index) => [port, String(index + 1)]))
  Object.assign(plug, { ref: 'J5', sim: { model: 'lcd_char', params: {}, pins } })
  const page = await openBoard('header', design, 'lcd_hello.hex')
  await page.click('[data-do="simulate"]')
  await until(async () => /^Hello, KitSim!/.test(await page.text('.cv-screens .cv-lcd')), 'the text', 25)
  assert.equal(await isShown(page, '.cv-screens'), true)
  assert.equal(await page.run('return document.querySelectorAll(".cv-faces .cv-screen").length'), 0)
  await page.click('[data-win="screen"] [data-winclose]')
  assert.equal(await isShown(page, '.cv-screens'), false)
})
