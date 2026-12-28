import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { inHome } from './home.js'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

test('the canvas zooms sharp and the process badge sits on the card corner', { skip: NO_BROWSER, timeout: 60000 }, async t => {
  const shop = inHome('Work/shop')
  fs.mkdirSync(shop, { recursive: true })
  fs.writeFileSync(`${shop}/package.json`, JSON.stringify({ name: 'shop', scripts: { dev: 'sleep 60' } }))
  const [aion, page] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const post = (url, body) => fetch(`${aion.url}${url}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(res => res.json())
  await post('/api/workspace/pin', { path: shop })
  const proc = await post('/api/procs', { project: '~/Work/shop', commandId: 'script:dev' })
  assert.equal(proc.status, 'running', JSON.stringify(proc))

  await page.go(`${aion.url}/#/home`)
  const card = '[data-node="p:~/Work/shop"]'
  const badge = '[data-pop="~/Work/shop"]'
  await until(() => page.run(`return Boolean(document.querySelector('${badge}'))`), 'the badge')

  const layout = () => page.run(`
    const rect = s => document.querySelector(s).getBoundingClientRect()
    const world = document.querySelector('#world')
    return { card: rect('${card}'), badge: rect('${badge}'), transform: world.style.transform, zoom: world.style.zoom, line: document.querySelectorAll('#edges .edge.sat').length }`)

  const onCorner = async () => {
    const { card: c, badge: b } = await layout()
    const cx = b.left + b.width / 2
    const cy = b.top + b.height / 2
    assert.ok(Math.abs(cx - c.right) < 2 && Math.abs(cy - c.top) < 2, `badge at ${cx},${cy} but corner at ${c.right},${c.top}`)
  }

  await onCorner()
  const first = await layout()
  assert.equal(first.line, 0, 'no line to the badge')

  await page.run(`
    const vp = document.querySelector('#vp').getBoundingClientRect()
    document.querySelector('#vp').dispatchEvent(new WheelEvent('wheel', { deltaY: -300, ctrlKey: true, clientX: vp.left + vp.width / 2, clientY: vp.top + vp.height / 2, bubbles: true, cancelable: true }))`)
  const zoomed = await layout()
  assert.doesNotMatch(zoomed.transform, /scale/, 'no scale transform that WebKit stretches')
  assert.ok(Number(zoomed.zoom) > 1.5, `zoom is ${zoomed.zoom}`)
  assert.ok(Math.abs(zoomed.card.width / first.card.width - Number(zoomed.zoom) / Number(first.zoom || 1)) < 0.02, 'the card grows with the zoom')
  await onCorner()
})
