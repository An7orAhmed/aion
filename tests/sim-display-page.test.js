import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test, { after } from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { avr, chipBoard, draw, wallClock } from './sim-boards.js'

const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

async function start(name, design, firmware) {
  fs.mkdirSync(inHome('MyWork'), { recursive: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  await fetch(`${hub.url}/api/circuit/projects`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify({ name, parent: '~/MyWork', kind: 'sch' }) })
  fs.writeFileSync(inHome(`MyWork/${name}/${name}.ahsch`), JSON.stringify(design))
  if (firmware) fs.writeFileSync(inHome(`MyWork/${name}/main.hex`), firmware)
  const { run } = browser
  await browser.go(`${hub.url}/#/design/${encodeURIComponent(`~/MyWork/${name}`)}`)
  await until(() => run('return Boolean(document.querySelector(".cv-svg [data-id]"))'), 'the sheet')
  await run('document.querySelector("[data-do=simulate]").click()')
  const brightAt = (ref, spots) => run(`const c = document.querySelector('.cv-faces [data-screen="${ref}"] canvas'); if (!c?.width) return []; const x = c.getContext('2d'); return ${JSON.stringify(spots)}.map(([px, py]) => { const [r, g, b, a] = x.getImageData(px, py, 1, 1).data; return Math.max(r, g, b) * a / 255 })`)
  const shoot = async () => {
    if (!process.env.AION_SHOT) return
    await run('document.querySelector("[data-logclose]")?.click()')
    await new Promise(resolve => setTimeout(resolve, 600))
    fs.writeFileSync(process.env.AION_SHOT.replace('.png', `-${name}.png`), await browser.shot())
  }
  const problems = () => run('return [...document.querySelectorAll(".cv-sim-issue.cv-sim-error")].map(el => el.textContent)')
  return { run, brightAt, shoot, problems }
}
const options = { skip: NO_BROWSER, timeout: 90000 }
const DOT = 5
const dot = ([x, y]) => [x * DOT + 2, y * DOT + 2]

test('a graphic LCD draws the frame of its firmware', options, async () => {
  const page = await start('glcd', chipBoard('glcd', { firmware: 'main.hex' }), avr('glcd_demo.hex'))
  await until(async () => (await page.brightAt('LCD1', [[0, 0], [127, 63], [64, 29]])).filter(value => value > 240).length === 3, 'the frame', 30)
  await page.shoot()
  assert.ok((await page.brightAt('LCD1', [[10, 10], [64, 40]])).every(value => value < 240))
  assert.deepEqual(await page.problems(), [])
})

test('a MAX7219 matrix shows the clock of its firmware, in its own size', options, async () => {
  const design = chipBoard('max7219', { firmware: 'main.hex' })
  design.parts.find(({ ref }) => ref === 'DS1').sim = { model: 'dot_matrix', params: { cols: 5, rows: 1 } }
  const page = await start('dots', design, avr('matrix_clock.hex'))
  const [on, off] = [[[16, 2], [16, 4], [30, 2], [16, 15], [30, 15]], [[16, 3], [16, 14]]].map(list => list.map(dot))
  await until(async () => {
    const values = await page.brightAt('DS1', on)
    return values.length === 5 && values.every(value => value > 80)
  }, 'the clock', 30)
  await page.shoot()
  assert.ok((await page.brightAt('DS1', off)).every(value => value < 40))
  assert.equal(await page.run('return document.querySelector(".cv-faces canvas").width'), 48 * DOT)
  assert.deepEqual(await page.problems(), [])
})

test('an ESP32 drives a HUB75 panel', options, async () => {
  const page = await start('panel', wallClock(), avr('esp32_wall_clock.hex', 'xtensa'))
  const all = Array.from({ length: 16 * 32 }, (_, index) => dot([index % 32, Math.floor(index / 32)]).map(value => value - 1))
  await until(async () => (await page.brightAt('DS1', all)).filter(value => value > 100).length > 30, 'the picture', 60)
  await page.shoot()
  assert.deepEqual(await page.problems(), [])
})

test('the tiles of a big LED matrix stand side by side and one under the other', options, async () => {
  const design = draw([
    ['kitsim:VoltageSource', 'V1', '5', 25.4, 50.8, { P: 'VCC', N: 'GND' }], ['basic:R', 'R1', '220', 50.8, 50.8, { 1: 'VCC', 2: 'ROW' }],
    ['kitsim:LEDMatrix32x16', 'DS1', '', 127, 76.2, { R10: 'ROW', C20: 'GND' }]
  ])
  const page = await start('matrix', design)
  const tiles = () => page.run('return [...document.querySelectorAll(".cv-faces .cv-screen")].map(el => { const { x, y, width, height } = el.getBoundingClientRect(); return [x, y, width, height] })')
  await until(async () => (await tiles()).length === 8 && (await page.brightAt('DS1 G', [dot([3, 1])]))[0] > 100, 'the lit dot')
  await page.shoot()
  const boxes = await tiles()
  const [x, y, width, height] = boxes[0]
  boxes.forEach(([left, top], index) => {
    assert.ok(Math.abs(left - x - index % 4 * width) < 1, `tile ${index}`)
    assert.ok(Math.abs(top - y - Math.floor(index / 4) * height) < 1, `tile ${index}`)
  })
  for (const [tile, spot] of [['A', [3, 1]], ['G', [4, 1]], ['G', [3, 2]], ['E', [0, 1]]]) assert.ok((await page.brightAt(`DS1 ${tile}`, [dot(spot)]))[0] < 60, `${tile} ${spot}`)
})
