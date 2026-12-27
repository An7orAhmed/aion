import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { createShows } = await import('../apps/presenter/server/shows.js')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

test('a note goes to the chat, or waits for the agent', async () => {
  const chat = []
  let isChatThere = true
  const shows = createShows({ dir: inHome('shows'), tell: () => {}, isWatched: () => false, tellChat: async (run, text) => isChatThere ? chat.push([run, text]) : Promise.reject(new Error('gone')) })
  await shows.show({ id: 'a', title: 'Tale', html: 'x', run: 'abc123def' })
  const [{ version }] = await shows.list()
  const say = reply => shows.hear({ id: 'a', version, reply })
  await say({ say: 'Scene 2: too dark' })
  assert.deepEqual(chat, [['abc123def', '[Tale] Scene 2: too dark']])
  assert.equal((await shows.read({ id: 'a' })).answers.length, 0)
  const waiting = shows.read({ id: 'a', wait: 5 })
  await new Promise(resolve => setTimeout(resolve, 20))
  await say({ say: 'to the waiting agent' })
  assert.equal((await waiting).answers[0].value.say, 'to the waiting agent')
  await say({ pick: 'no text' })
  isChatThere = false
  await say({ say: 'kept' })
  assert.deepEqual([chat.length, (await shows.read({ id: 'a' })).answers.length], [1, 2])
  await assert.rejects(shows.show({ title: 'b', html: 'b', run: '../x' }), /run/)
})

test('media is checked', async () => {
  const shows = createShows({ dir: inHome('shows2'), tell: () => {}, isWatched: () => false })
  fs.writeFileSync(inHome('a.mp4'), 'film')
  fs.writeFileSync(inHome('.env'), 'KEY=1')
  fs.symlinkSync(inHome('.env'), inHome('trick.png'))
  await shows.show({ id: 'm', title: 'M', html: 'x', media: { film: inHome('a.mp4') } })
  assert.equal((await shows.media('m', 'film')).type, 'video/mp4')
  await assert.rejects(shows.send({ id: 'm', media: { film: inHome('trick.png') } }), /Protected/)
  await assert.rejects(shows.send({ id: 'm', media: { 'a b': inHome('a.mp4') } }), /name/)
  await assert.rejects(shows.send({ id: 'm', media: { a: '/etc/hosts' } }), /video, sound or picture/)
  await assert.rejects(shows.media('m', 'constructor'), /No media/)
})

test('the user watches a video being made and answers', { skip, timeout: 120000 }, async t => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  const voice = inHome('ছোট গল্প.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=6', voice])
  const line = (text, scene, start, end) => ({ text, scene, start, end, tone: 'happy', voice: 'Riya' })
  fs.writeFileSync(inHome('ছোট গল্প.json'), JSON.stringify({ seconds: 6, lines: [line('এক', 0, 0, 2.5), line('দুই', 1, 3, 4), line('তিন', 1, 4.2, 6)] }))
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const tool = async (name, input) => {
    const res = await fetch(`${hub.url}/api/tools/studio.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ input }) })
    const out = await res.json()
    if (!res.ok) throw new Error(out.error)
    return out.result
  }
  await browser.go(`${hub.url}/#/home`)
  await until(() => browser.run('return document.documentElement.dataset.live === "on"'), 'the live line')
  const probe = `<script>
    const facts = () => ({ pictures: [...document.querySelectorAll('.scene img')].filter(i => i.naturalWidth > 0).length, lines: document.querySelectorAll('.line:not(.off)').length, text: $('text').textContent, video: document.querySelector('#stage video')?.videoWidth || 0, sound: $('sound').duration || 0, canApprove: !$('fine').hidden, scenes: document.querySelectorAll('.scene.ready').length })
    setInterval(() => aion.reply({ facts: facts() }), 300)
  </script>`
  const page = new URL('../apps/studio/server/board.html', import.meta.url)
  const scenes = [{ html: '<style>body{background:#c33}</style>' }, { html: '<style>body{background:#36c}</style>' }]
  const film = { voice, scenes, size: '640x360', captions: false }
  const windowId = async () => (await fetch(`${hub.url}/api/presenter`).then(res => res.json()))[0]
  const shot = async name => process.env.SHOT && fs.writeFileSync(path.join(process.env.SHOT, `${name}.png`), await browser.shot())
  const click = async (dx, dy) => {
    const { x, y, width, height } = await browser.run('const { x, y, width, height } = document.querySelector(".show-frame").getBoundingClientRect(); return { x, y, width, height }')
    const spot = [dx < 0 ? x + width + dx : x + dx, dy < 0 ? y + height + dy : y + dy]
    await browser.drag(spot, spot)
  }

  await t.test('it says what happens before there is a voice', async () => {
    await tool('tell', { name: 'ছোট গল্প', text: 'Drawing the doctor' })
    await until(() => browser.run('return document.querySelectorAll(".show-frame").length === 1'), 'the window')
    assert.equal((await windowId()).title, 'ছোট গল্প')
  })
  await t.test('every scene is shown, and a written note comes back', async () => {
    const made = await tool('preview', film)
    assert.equal(made.scenes, 2)
    assert.equal((await windowId()).media.filter(name => /^scene\d$/.test(name)).length, 2)
    await new Promise(resolve => setTimeout(resolve, 1200))
    await shot('preview')
    await click(300, -32)
    await browser.type('Make it brighter')
    const waiting = tool('feedback', { name: 'ছোট গল্প', wait: 10 })
    await new Promise(resolve => setTimeout(resolve, 300))
    await click(-182, -32)
    const { feedback, approved } = await waiting
    assert.deepEqual([feedback, approved], [[{ say: 'Make it brighter' }], false])
    const answer = tool('feedback', { name: 'ছোট গল্প', wait: 10 })
    await new Promise(resolve => setTimeout(resolve, 300))
    await click(-70, -32)
    assert.equal((await answer).approved, true)
  })
  await t.test('the film arrives, a note left before is in the result', async () => {
    await click(230, 530)
    await click(300, -32)
    await browser.type('Slower please')
    await click(-42, -32)
    const out = inHome('film.mp4')
    const made = await tool('video', { ...film, out })
    assert.deepEqual(made.feedback, [{ say: 'Scene 2: Slower please', scene: 2 }])
    const { media } = await windowId()
    for (const name of ['clip1', 'clip2', 'film', 'voice']) assert.ok(media.includes(name), name)
    const { size } = fs.statSync(out)
    const { id } = await windowId()
    assert.equal((await fetch(`${hub.url}/api/presenter/media?id=${id}&name=film`).then(res => res.arrayBuffer())).byteLength, size)
    await new Promise(resolve => setTimeout(resolve, 1500))
    await shot('film')
  })
  await t.test('the page itself plays what it gets', async () => {
    const res = await fetch(`${hub.url}/api/presenter/show`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ id: 'probe', title: 'Probe', html: fs.readFileSync(page, 'utf8') + probe, width: 1000, height: 700, data: { step: 'film', done: true, text: 'Ready', lines: [line('এক', 0, 0, 2.5)], scenes: [{ state: 'ready', percent: 100 }] }, media: { voice, film: inHome('film.mp4'), scene1: path.join(inHome('.aion/cache/board'), fs.readdirSync(inHome('.aion/cache/board')).find(name => name.endsWith('scene1.jpg'))) } }) }).then(res => res.json())
    assert.deepEqual([res.works, res.errors], [true, []])
    const facts = await until(async () => (await fetch(`${hub.url}/api/presenter/read?id=probe&wait=2`).then(res => res.json())).answers.map(({ value }) => value.facts).filter(Boolean).find(({ video, pictures, sound }) => video && pictures && sound), 'film, picture and sound')
    assert.deepEqual([facts.video, facts.pictures, Math.round(facts.sound), facts.canApprove], [640, 1, 6, false])
  })
})

test('feedback wakes the chat that makes the video', { timeout: 60000 }, async () => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  fs.mkdirSync(inHome('.local/bin'), { recursive: true })
  const hub = await startAion()
  open.push(hub)
  const heard = inHome('heard.txt')
  const aion = path.resolve(import.meta.dirname, '../bin/aion.js')
  fs.writeFileSync(inHome('.local/bin/claude'), `#!${process.execPath}
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
require('node:readline').createInterface({ input: process.stdin }).once('line', line => {
  const isFirst = !fs.existsSync(${JSON.stringify(heard)})
  fs.appendFileSync(${JSON.stringify(heard)}, line + '\\n')
  console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: '11111111-1111-4111-8111-111111111111' }))
  if (isFirst) execFileSync(process.execPath, [${JSON.stringify(aion)}, 'studio.tell', 'name=tale', 'text=Hi'], { env: { ...process.env, AION_PORT: '${hub.port}' } })
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'ok', session_id: '11111111-1111-4111-8111-111111111111' }))
  process.exit(0)
})`, { mode: 0o755 })
  const call = async (place, body) => {
    const res = await fetch(`${hub.url}${place}`, body && { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) })
    const out = await res.json()
    assert.ok(res.ok, out.error)
    return out
  }
  await call('/api/runs', { agent: 'claude', project: process.env.HOME, cwd: process.env.HOME, prompt: 'Make a video', permission: 'auto' })
  const show = await until(async () => (await call('/api/presenter')).find(({ title }) => title === 'Tale'), 'the window')
  await until(async () => (await call('/api/runs')).every(({ status }) => status === 'done'), 'the end of the turn')
  const { chat } = await call('/api/presenter/hear', { id: show.id, version: show.version, reply: { say: 'Scene 3: slower' } })
  assert.equal(chat, true)
  await until(() => /\[Tale\] Scene 3: slower/.test(fs.readFileSync(heard, 'utf8')), 'the note in the chat')
})
