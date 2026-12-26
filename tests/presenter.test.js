import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { CHROME, startAion, startBrowser, until } from './browser.js'
import { build, wrap } from '../apps/presenter/server/page.js'
import { createShows } from '../apps/presenter/server/shows.js'

const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

test('build and wrap', async () => {
  fs.writeFileSync(inHome('dot.png'), pixel)
  assert.match(await build({ html: '<img src="{{dot}}">', files: { dot: inHome('dot.png') } }), /src="data:image\/png;base64,iVBOR/)
  assert.match(await build({ file: inHome('dot.png') }), /^<img/)
  await assert.rejects(build({}), /html/)
  await assert.rejects(build({ html: 'x', files: { dot: inHome('dot.png') } }), /not in the page/)
  fs.writeFileSync(inHome('.env'), 'KEY=1')
  fs.symlinkSync(inHome('.env'), inHome('safe.txt'))
  await assert.rejects(build({ html: '{{a}}', files: { a: inHome('safe.txt') } }), /Protected/)
  const page = wrap({ title: '</title><b>', page: '<header>Hi</header>', data: { text: '</script><script>bad()' }, version: 1 }, 'light')
  assert.ok(page.includes('<header>Hi</header>') && !page.includes('</script><script>bad') && !page.includes('<title></title>') && page.includes('color-scheme:light'))
  assert.match(wrap({ title: 'a', page: '<html lang="bn"><body><header>x</header></body></html>', data: {}, version: 1 }), /^<!doctype html><html lang="bn"><meta/)
})

test('store', async () => {
  const told = []
  let isWatched = false
  const make = () => createShows({ dir: inHome('shows'), tell: item => told.push(item), isWatched: () => isWatched, seenMs: 30 })
  const shows = make()
  const first = await shows.show({ title: 'A', html: 'a', id: 'a', data: { x: 1 } })
  assert.deepEqual([first.works, told.length], [false, 0])
  assert.match(first.problem, /closed/)
  await shows.send({ id: 'a', data: { y: 2 } })
  const [{ version }] = await shows.list()
  const waiting = shows.read({ id: 'a', wait: 5 })
  assert.deepEqual(await shows.hear({ id: 'a', version: 1, reply: 'old window' }), { ok: false })
  await shows.hear({ id: 'a', version, reply: { pick: 'red' } })
  assert.deepEqual((await waiting).answers[0].value, { pick: 'red' })
  assert.equal((await shows.read({ id: 'a' })).answers.length, 0)
  isWatched = true
  assert.match((await shows.show({ title: 'A', html: 'b', id: 'a' })).problem, /did not load/)
  assert.equal(told.at(-1).show.id, 'a')
  for (let i = 0; i < 31; i++) await shows.show({ title: 'n', html: 'n', id: `n${i}` })
  assert.equal((await make().list()).length, 30)
  const reading = shows.read({ id: 'n30', wait: 5 })
  assert.deepEqual(await shows.remove({ id: 'n30' }), { deleted: 'n30' })
  await reading
  assert.deepEqual(told.at(-1), { act: 'delete', id: 'n30' })
  assert.equal((await make().list()).some(({ id }) => id === 'n30'), false)
  await assert.rejects(shows.remove({ id: '../a' }), /No window/)
  await assert.rejects(shows.send({ id: 'a', data: {} }), /No window/)
  await assert.rejects(shows.show({ title: 'A', html: 'a', id: '../a' }), /"id"/)
  await assert.rejects(shows.show({ title: 'A', html: 'a', data: [1] }), /"data"/)
})

test('live in Chrome', { skip: !fs.existsSync(CHROME) && 'Chrome is missing', timeout: 90000 }, async t => {
  const aion = await startAion()
  const page = await startBrowser()
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const call = async (name, body) => {
    const res = await fetch(`${aion.url}/api/presenter/${name}`, body ? { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) } : {})
    return res.json()
  }
  const answer = async id => (await call(`read?id=${id}&wait=10`)).answers.map(({ value }) => value)
  const count = () => page.run('return document.querySelectorAll(".show-frame").length')
  assert.match((await call('show', { id: 'early', title: 'Early', html: '<script>aion.reply("late")</script>' })).problem, /closed/)
  await page.go(`${aion.url}/#/home`)
  await until(() => page.run('return document.documentElement.dataset.live === "on"'), 'the live line')

  await t.test('shown while AION was closed', async () => {
    assert.deepEqual(await answer('early'), ['late'])
    await call('close', { id: 'early' })
    await until(async () => await count() === 0, 'the close')
  })
  await t.test('opens by itself, answers and updates', async () => {
    const shown = await call('show', { id: 'demo', title: 'Demo', data: { n: 1 }, html: '<button style="position:fixed;inset:0;width:100%" onclick="aion.reply(\'clicked\')">Go</button><script>aion.on(d => aion.reply(d.n))</script>' })
    assert.deepEqual([shown.works, shown.errors], [true, []])
    assert.deepEqual(await answer('demo'), [1])
    await call('send', { id: 'demo', data: { n: 7 } })
    assert.deepEqual(await answer('demo'), [7])
    await new Promise(resolve => setTimeout(resolve, 400))
    const [x, y] = await page.run('const b = document.querySelector(\'.show-frame[data-id="demo"]\').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]')
    await page.drag([x, y], [x, y])
    assert.deepEqual(await answer('demo'), ['clicked'])
  })
  await t.test('same id replaces the window', async () => {
    assert.equal((await call('show', { id: 'demo', title: 'Demo 2', html: 'new' })).works, true)
    await until(async () => await count() === 1, 'one window')
    assert.equal(await page.run('return document.querySelector("[data-show=demo] .drawer-head .t").textContent'), 'Demo 2')
  })
  await t.test('errors come back', async () => {
    const { works, errors } = await call('show', { id: 'bad', title: 'Bad', html: '<script>nope()</script><script src="https://example.com/a.js"></script>' })
    assert.equal(works, false)
    assert.ok(errors.some(text => /nope is not defined/.test(text)) && errors.some(text => /example\.com|script/.test(text)), errors.join())
  })
  await t.test('the page is locked in', async () => {
    const attempts = {
      parent: 'parent.document.body.innerHTML', storage: 'localStorage.length', cookie: 'document.cookie',
      api: `await fetch('${aion.url}/api/tools')`, web: "await fetch('https://example.com')",
      socket: `await new Promise((ok, no) => { const s = new WebSocket('ws://localhost:${aion.port}/ws'); s.onopen = ok; s.onerror = no })`,
      top: "top.location.href = 'about:blank'", popup: "if (!window.open('about:blank')) throw 1"
    }
    const html = `<script>(async () => { const out = {}; ${Object.entries(attempts).map(([name, code]) => `try { ${code}; out.${name} = 'LEAK' } catch { out.${name} = 'blocked' }`).join(';')}; aion.reply(out) })()</script>`
    await call('show', { id: 'lock', title: 'Lock', html })
    const [out] = await answer('lock')
    assert.deepEqual(out, Object.fromEntries(Object.keys(attempts).map(name => [name, 'blocked'])))
    await call('show', { id: 'away', title: 'Away', html: '<script>location.href = "https://example.com/?secret=1"</script>' })
    assert.ok(await page.run('return location.pathname === "/"'))
  })
  await t.test('close, list and own window', async () => {
    await call('close', { id: 'demo' })
    await until(async () => await page.run('return !document.querySelector(\'.show-frame[data-id="demo"]\')'), 'the close')
    await page.run('document.querySelector("[data-act=showList]").click()')
    await until(() => page.run('return document.querySelectorAll(".show-item").length === 5'), 'the list')
    const press = async selector => {
      const spot = await until(() => page.run(`
        const el = document.querySelector(${JSON.stringify(selector)})
        const { x, y, width, height } = el.getBoundingClientRect()
        const middle = [x + width / 2, y + height / 2]
        return el.contains(document.elementFromPoint(...middle)) && middle`), `${selector} on top`)
      await page.drag(spot, spot)
    }
    const names = () => page.run('return [...document.querySelectorAll(".show-item")].map(el => el.dataset.id)')
    await press('[data-act=showDelete][data-id=bad]')
    await press('.modal [data-act=close]')
    assert.ok((await names()).includes('bad'))
    await press('[data-act=showDelete][data-id=bad]')
    await new Promise(resolve => setTimeout(resolve, 300))
    if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, await page.shot())
    await press('.modal #ok')
    await until(async () => (await names()).length === 4, 'the delete')
    assert.equal((await names()).includes('bad'), false)
    assert.equal(await page.run('return Boolean(document.querySelector(\'.show-frame[data-id="bad"]\'))'), false)
    const old = await call('show', { id: 'demo', title: 'Demo', html: '<h1>Hi</h1><script>aion.on(d => aion.reply(d.n || 0))</script>', data: { n: 3 } })
    assert.ok(old.works)
    await answer('demo')
    await page.run(`window.isOld = true; location.href = '${aion.url}/?popout=show&id=demo'`).catch(() => {})
    await until(() => page.run('return !window.isOld && Boolean(document.querySelector(".show-frame.is-whole"))'), 'the own window')
    assert.deepEqual(await answer('demo'), [3])
    await call('send', { id: 'demo', data: { n: 4 } })
    assert.deepEqual(await answer('demo'), [4])
    assert.equal(await page.run('return document.title'), 'Demo · AION')
  })
})
