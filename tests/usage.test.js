import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import './home.js'
import { CHROME, startAion, startBrowser, until } from './browser.js'
import { busyShare, cpuMeter, macMemoryUsed } from '../apps/projects/server/usage.js'

const core = (busy, idle) => ({ times: { user: busy, nice: 0, sys: 0, irq: 0, idle } })
const burn = ms => {
  const end = Date.now() + ms
  while (Date.now() < end);
}

test('CPU share counts busy time of all cores', () => {
  assert.equal(busyShare([core(0, 0), core(0, 0)], [core(100, 0), core(50, 50)]), 0.75)
  assert.equal(busyShare([core(10, 10)], [core(110, 10)]), 1)
  assert.equal(busyShare([core(10, 10)], [core(10, 110)]), 0)
  assert.equal(busyShare([core(10, 10)], [core(10, 10)]), null)
  assert.equal(busyShare([core(500, 500)], [core(1, 1)]), null)
})

test('CPU meter follows the last window and starts again after a long pause', async () => {
  let time = 0
  let cores = [core(0, 0)]
  const waits = []
  const wait = async ms => {
    waits.push(ms)
    cores = [core(cores[0].times.user + 30, cores[0].times.idle + 70)]
    time += ms
  }
  const read = cpuMeter({ cpus: () => cores, now: () => time, wait })
  assert.equal(await read(), 0.3)
  assert.equal(waits.length, 1)
  time += 10000
  cores = [core(cores[0].times.user + 80, cores[0].times.idle + 20)]
  assert.equal(await read(), 0.8)
  assert.equal(waits.length, 1)
  time += 3600000
  assert.equal(await read(), 0.3)
  assert.equal(waits.length, 2)
})

test('CPU meter on this computer stays between 0 and 1', async () => {
  const read = cpuMeter()
  await read()
  burn(600)
  const used = await read()
  assert.ok(used >= 0.5 / os.cpus().length && used <= 1, String(used))
})

test('Mac memory is app, wired and compressed memory', () => {
  const report = 'Mach Virtual Memory Statistics: (page size of 16384 bytes)\nPages active:  900.\nPages wired down:  100.\nPages purgeable:  20.\nAnonymous pages:  400.\nPages occupied by compressor:  50.\n'
  assert.equal(macMemoryUsed(report), 530 * 16384)
  assert.equal(macMemoryUsed(''), null)
})

test('usage in the page', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 90000 }, async t => {
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const values = selector => page.run(`return [...document.querySelectorAll(${JSON.stringify(selector)})].map(el => el.textContent.trim())`)
  const valuesAfter = (change, selector) => page.run(`
    const live = await import('/apps/shell/ui/live.js')
    const RealSocket = window.WebSocket
    let socket
    window.WebSocket = class { constructor() { socket = this } }
    live.connect()
    window.WebSocket = RealSocket
    const system = { ...live.getSystem(), battery: { pct: 0.9, charging: true }, ...${JSON.stringify(change)} }
    socket.onmessage({ data: JSON.stringify({ type: 'system', system }) })
    return [...document.querySelectorAll(${JSON.stringify(selector)})].map(el => el.textContent.trim())`)

  await t.test('two readers at once get the same true value', async () => {
    const read = () => fetch(`${aion.url}/api/system`).then(res => res.json())
    const [first, second] = await Promise.all([read(), read()])
    assert.equal(first.load, second.load)
    assert.ok(first.load >= 0 && first.load <= 1 && first.memUsed > 0 && first.memUsed <= 1)
  })
  await t.test('the card shows a number for each meter', async () => {
    await page.go(`${aion.url}/#/home`)
    await until(async () => (await values('.cnode .cm b')).length >= 3, 'the card')
    assert.deepEqual(await valuesAfter({ load: 0.34, memUsed: 0.59, disk: { total: 1000, free: 300 } }, '.cnode .cm b'), ['34%', '59%', '70%', '90%'])
    assert.equal(await page.run('return [...document.querySelectorAll(".cnode .cm")].some(el => el.scrollWidth > el.clientWidth)'), false)
  })
  await t.test('the details window follows new values', async () => {
    await page.run(`const { openHomePanel } = await import('/apps/projects/ui/home.js'); openHomePanel(null)`)
    await until(async () => (await values('#ppanel .kpis .v')).length >= 3, 'the details')
    assert.deepEqual((await valuesAfter({ load: 1, memUsed: 0.5 }, '#ppanel .kpis .v')).slice(0, 2), ['100%', '50%'])
  })
  if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, await page.shot())
})
