import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { childEnv } = await import('../core/platform.js')
const { tryProgress } = await import('../apps/studio/server/acting.js')
const { createShows } = await import('../apps/presenter/server/shows.js')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

test('tryProgress counts remaining passes per pending clip', () => {
  const dir = inHome('tries')
  fs.mkdirSync(dir, { recursive: true })
  const makeJob = (name, isTold = false) => ({ clip: path.join(dir, `${name}.wav`), isTold })
  const jobs = [makeJob('a'), makeJob('b'), makeJob('c'), makeJob('done', true)]
  for (const name of ['a.try0.wav', 'b.try0.wav', 'c.try0.wav', 'a.try1.wav', 'b.try1.wav', 'a.try2.wav']) fs.writeFileSync(path.join(dir, name), 'w')
  assert.equal(tryProgress(jobs, 1), null)
  assert.equal(tryProgress([makeJob('done', true)], 4), null)
  assert.deepEqual(tryProgress(jobs, 4), {
    remaining: 3,
    doneTries: 6,
    totalTries: 12,
    passes: [
      { pass: 1, done: 3, total: 3 },
      { pass: 2, done: 2, total: 3 },
      { pass: 3, done: 1, total: 3 },
      { pass: 4, done: 0, total: 3 }
    ]
  })
})

test('a note goes to the chat, or waits for the agent', async () => {
  const chat = []
  let isChatThere = true
  const shows = createShows({ dir: () => inHome('shows'), tell: () => {}, isWatched: () => false, tellChat: async (run, text) => isChatThere ? chat.push([run, text]) : Promise.reject(new Error('gone')) })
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

test('notes stay in the window and say when they were read', async () => {
  const told = []
  const make = () => createShows({ dir: () => inHome('shows3'), tell: item => told.push(item), isWatched: () => false })
  const shows = make()
  await shows.show({ id: 'n', title: 'N', html: 'x', data: { notes: [] } })
  const [{ version }] = await shows.list()
  await shows.hear({ id: 'n', version, ready: true, reply: { say: 'Slower' } })
  assert.deepEqual(told.at(-1).data.notes, [{ say: 'Slower', isHeard: false }])
  assert.deepEqual((await shows.read({ id: 'n' })).answers.map(({ value }) => value), [{ say: 'Slower' }])
  assert.deepEqual(told.at(-1).data.notes, [{ say: 'Slower', isHeard: true }])
  assert.match(await make().page('n', 'dark'), /"isHeard":true/)
  assert.equal((await make().meta('n')).isSeen, true)
})

test('old pictures and films leave the window', async () => {
  const told = []
  const shows = createShows({ dir: () => inHome('shows4'), tell: item => told.push(item), isWatched: () => false })
  for (const name of ['old.mp4', 'new.mp4']) fs.writeFileSync(inHome(name), name)
  await shows.show({ id: 'd', title: 'D', html: 'x', media: { film: inHome('old.mp4'), clip1: inHome('old.mp4') } })
  await shows.send({ id: 'd', drop: ['film', 'clip1', 'clip9'], media: { clip1: inHome('new.mp4') } })
  assert.deepEqual(told[0], { act: 'data', id: 'd', data: { film: null, clip1: null } })
  assert.deepEqual((await shows.meta('d')).media, ['clip1'])
  assert.match((await shows.media('d', 'clip1')).file, /new\.mp4$/)
  await assert.rejects(shows.send({ id: 'd', drop: 'film' }), /drop/)
})

test('a program started by an app does not reach the AION of the user', () => {
  process.env.AION_HOST_PORT = '1'
  assert.equal('AION_HOST_PORT' in childEnv(), false)
  assert.equal(childEnv({ AION_HOST_PORT: '2' }).AION_HOST_PORT, '2')
  delete process.env.AION_HOST_PORT
})

test('media is checked', async () => {
  const shows = createShows({ dir: () => inHome('shows2'), tell: () => {}, isWatched: () => false })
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
    const facts = () => ({ pictures: [...document.querySelectorAll('.scene img')].filter(i => i.naturalWidth > 0).length, lines: document.querySelectorAll('.line:not(.off)').length, text: $('text').textContent, video: $('film').videoWidth, sound: $('sound').duration || 0, canApprove: !$('fine').hidden, scenes: document.querySelectorAll('.scene.ready').length })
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

  await t.test('no window for a plain voice or a failed call', async () => {
    await assert.rejects(tool('voice', { script: 'Hi there', out: inHome('plain.m4a') }), /studio\.repair/)
    await assert.rejects(tool('voice', { script: 'Hi there [scene] Bye', out: inHome('scenes.m4a') }), /studio\.repair/)
    await assert.rejects(tool('video', { ...film, voice: inHome('none.wav') }), /No file/)
    await new Promise(resolve => setTimeout(resolve, 900))
    assert.deepEqual(await fetch(`${hub.url}/api/presenter`).then(res => res.json()), [])
  })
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
    const waitUntil = async () => JSON.parse(fs.readFileSync(path.join(inHome('Public/AION/Presenter'), `${(await windowId()).id}.json`), 'utf8')).data.waitUntil
    await until(async () => await waitUntil() > Date.now() + 5000, 'the countdown')
    await new Promise(resolve => setTimeout(resolve, 300))
    await click(-182, -32)
    const { feedback, approved } = await waiting
    assert.deepEqual([feedback, approved], [[{ say: 'Make it brighter' }], false])
    assert.equal(await waitUntil(), 0, 'the countdown ends with the answer')
    const answer = tool('feedback', { name: 'ছোট গল্প', wait: 10 })
    await new Promise(resolve => setTimeout(resolve, 300))
    await click(-70, -32)
    assert.equal((await answer).approved, true)
  })
  await t.test('the film is made, a note left before is in the result, the window goes', async () => {
    await click(200, 530)
    await click(300, -32)
    await browser.type('Slower please')
    await click(-42, -32)
    const out = inHome('film.mp4')
    const made = await tool('video', { ...film, out })
    assert.deepEqual(made.feedback, [{ say: 'Scene 2: Slower please', scene: 2 }])
    assert.ok(fs.statSync(out).size > 0)
    assert.equal(await windowId(), undefined, 'the finished video leaves Presenter')
    await until(() => browser.run('return document.querySelectorAll(".show-frame").length === 0'), 'the closed window')
    const late = await tool('feedback', { name: 'ছোট গল্প', wait: 5 })
    assert.deepEqual([late.feedback, late.approved], [[], false])
    assert.match(late.note, /No window/)
    await new Promise(resolve => setTimeout(resolve, 900))
    assert.equal(await windowId(), undefined, 'nothing brings it back')
  })
  await t.test('the page itself plays what it gets', async () => {
    const res = await fetch(`${hub.url}/api/presenter/show`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ id: 'probe', title: 'Probe', html: fs.readFileSync(page, 'utf8') + probe, width: 1000, height: 700, data: { step: 'film', done: true, text: 'Ready', lines: [line('এক', 0, 0, 2.5)], scenes: [{ state: 'ready', percent: 100 }] }, media: { voice, film: inHome('film.mp4'), scene1: path.join(inHome('Public/AION/Cache/Board'), fs.readdirSync(inHome('Public/AION/Cache/Board')).find(name => name.endsWith('scene1.jpg'))) } }) }).then(res => res.json())
    assert.deepEqual([res.works, res.errors], [true, []])
    const facts = await until(async () => (await fetch(`${hub.url}/api/presenter/read?id=probe&wait=2`).then(res => res.json())).answers.map(({ value }) => value.facts).filter(Boolean).find(({ video, pictures, sound }) => video && pictures && sound), 'film, picture and sound')
    assert.deepEqual([facts.video, facts.pictures, Math.round(facts.sound), facts.canApprove], [640, 1, 6, false])
  })
  await t.test('it counts the spoken lines and the time left for feedback', async () => {
    const call = (name, body) => fetch(`${hub.url}/api/presenter/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) }).then(res => res.json())
    const watch = `<script>setInterval(() => aion.reply({ count: $('count').textContent, wait: $('wait').hidden ? '' : $('wait').textContent }), 100)</script>`
    const lines = [line('এক', 0, 0, 2.5), line('দুই', 1, 3, 4), line('তিন', 1, 4.2, 6)]
    const res = await call('show', { id: 'counts', title: 'Counts', html: fs.readFileSync(page, 'utf8') + watch, width: 1000, height: 700, data: { step: 'voice', text: 'Speaking', percent: 0, spoken: 0, lines } })
    assert.deepEqual([res.works, res.errors], [true, []])
    const seen = check => until(async () => (await fetch(`${hub.url}/api/presenter/read?id=counts&wait=2`).then(res => res.json())).answers.map(({ value }) => value).findLast(check), String(check))
    await seen(({ count, wait }) => count === '0 / 3' && !wait)
    await call('send', { id: 'counts', data: { spoken: 2, percent: 67 } })
    await seen(({ count }) => count === '2 / 3')
    await shot('count')
    await call('send', { id: 'counts', data: { percent: -1, ask: true, text: 'How does it sound?', waitUntil: Date.now() + 65000 } })
    await seen(({ count, wait }) => !count && wait === '1:05')
    await seen(({ wait }) => wait === '1:03')
    await shot('wait')
    await call('send', { id: 'counts', data: { waitUntil: Date.now() + 1000 } })
    await seen(({ wait }) => wait === '0:01')
    await seen(({ wait }) => !wait)
    await call('delete', { id: 'counts' })
  })
  await t.test('the info icon shows live engine and pass details on hover or click', async () => {
    const call = (name, body) => fetch(`${hub.url}/api/presenter/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) }).then(res => res.json())
    const watch = `<script>
      setInterval(() => {
        const tip = $('info-tip')
        const box = tip.getBoundingClientRect()
        const btn = $('info-btn').getBoundingClientRect()
        aion.reply({
          infoView: {
            pulse: !$('info-pulse').hidden,
            visible: getComputedStyle(tip).visibility === 'visible',
            text: tip.textContent,
            fits: box.left >= 0 && box.right <= innerWidth,
            btn: [btn.x + btn.width / 2, btn.y + btn.height / 2]
          }
        })
      }, 150)
    </script>`
    const lines = [line('এক', 0, 0, 2.5), line('দুই', 1, 3, 4), line('তিন', 1, 4.2, 6)]
    const info = {
      active: true,
      engine: 'Bangla',
      voices: ['Arjun'],
      total: 165,
      done: 40,
      passes: [
        { pass: 1, done: 125, total: 125 },
        { pass: 2, done: 125, total: 125 },
        { pass: 3, done: 125, total: 125 },
        { pass: 4, done: 82, total: 125 }
      ],
      left: 43,
      rate: 3.8,
      eta: 680,
      updatedAt: Date.now() - 8000
    }
    const res = await call('show', { id: 'info', title: 'Info', html: fs.readFileSync(page, 'utf8') + watch, width: 1000, height: 700, data: { step: 'voice', text: 'Speaking', percent: 24, spoken: 40, lines, info } })
    assert.deepEqual([res.works, res.errors], [true, []])
    const seen = check => until(async () => (await fetch(`${hub.url}/api/presenter/read?id=info&wait=2`).then(res => res.json())).answers.map(({ value }) => value.infoView).filter(Boolean).findLast(check), String(check))
    const initial = await seen(v => v.pulse && !v.visible && v.text.includes('Active · Bangla (Arjun)'))
    assert.ok(initial.text.includes('40 / 165 (125 left)'))
    assert.ok(initial.text.includes('Pass 4') && initial.text.includes('82/125'))
    assert.ok(initial.text.includes('43 clips left') && initial.text.includes('3.8/min'))
    const framePos = await browser.run('const { x, y } = document.querySelector(".show-frame[data-id=info]").getBoundingClientRect(); return [x, y]')
    await browser.drag([framePos[0] + initial.btn[0], framePos[1] + initial.btn[1]], [framePos[0] + initial.btn[0], framePos[1] + initial.btn[1]])
    const opened = await seen(v => v.visible && v.fits)
    assert.equal(opened.fits, true)
    await shot('info')
    await call('send', { id: 'info', data: { text: 'Still working', info: { ...info, active: false, retrying: true } } })
    await seen(v => !v.pulse && v.text.includes('Resuming · Bangla (Arjun)'))
    await call('delete', { id: 'info' })
  })
  await t.test('the draft plays with its voice, scene by scene', async () => {
    const call = (name, body) => fetch(`${hub.url}/api/presenter/${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) }).then(res => res.json())
    await call('close', { id: 'probe' })
    const pictures = fs.readdirSync(inHome('Public/AION/Cache/Board'))
    const pictureOf = number => path.join(inHome('Public/AION/Cache/Board'), pictures.find(name => name.endsWith(`scene${number}.jpg`)))
    const watch = `<script>
      const spot = el => { const { x, y, width, height } = el.getBoundingClientRect(); return [x + width / 2, y + height / 2] }
      setInterval(() => $('player').hidden || aion.reply({ look: { time: sound.currentTime, isPlaying: !sound.paused, tag: $('tag').textContent, line: [...$('lines').children].findIndex(el => el.classList.contains('playing')), picked, marks: $('marks').children.length, looks: $('looks').children.length, play: spot($('play')), scene2: $('scenes').children[1] && spot($('scenes').children[1]), chip: $('chips').firstChild && spot($('chips').firstChild), text: $('text').textContent, isVideoGone: film.hidden } }), 150)
    </script>`
    const lines = [line('এক', 0, 0, 2.5), line('দুই', 1, 3, 4), line('তিন', 1, 4.2, 6)]
    const res = await call('show', { id: 'draft', title: 'Draft', html: fs.readFileSync(page, 'utf8') + watch, width: 1000, height: 700, data: { step: 'scenes', ask: true, text: 'How do they look?', at: 1, notes: [], width: 640, height: 360, lines, scenes: [{ state: 'waiting' }, { state: 'waiting' }] }, media: { voice, scene1: pictureOf(1), scene2: pictureOf(2) } })
    assert.deepEqual([res.works, res.errors], [true, []])
    const seen = check => until(async () => (await fetch(`${hub.url}/api/presenter/read?id=draft&wait=2`).then(res => res.json())).answers.map(({ value }) => value).filter(({ look, say }) => look || say).findLast(check), String(check))
    const press = async ([x, y]) => {
      const box = await browser.run('const { x, y } = document.querySelector(".show-frame[data-id=draft]").getBoundingClientRect(); return [x, y]')
      await browser.drag([box[0] + x, box[1] + y], [box[0] + x, box[1] + y])
    }
    const { look: first } = await seen(({ look }) => look?.marks === 1 && look.scene2)
    assert.deepEqual([first.tag, first.isPlaying], ['Scene 1', false])
    await press(first.scene2)
    const { look: moved } = await seen(({ look }) => look?.picked?.scene === 2 && look.chip)
    assert.deepEqual([Math.round(moved.time), moved.tag], [3, 'Scene 2'])
    await shot('picked')
    await press(moved.chip)
    assert.deepEqual(await seen(({ say }) => say), { say: 'Scene 2: Slower', scene: 2 })
    const { look: again } = await seen(({ look }) => look)
    await press(again.play)
    await seen(({ look }) => look?.isPlaying && look.line === 1)
    await shot('playing')
    await seen(({ look }) => look?.isPlaying && look.line === 2 && look.time > 4.2)
    await seen(({ look }) => look && !look.isPlaying)
    await call('send', { id: 'draft', data: { step: 'plan', ask: false, text: 'Two drafts', looks: 2, at: 0 }, media: { look1: pictureOf(1), look2: pictureOf(2) } })
    await seen(({ look }) => look?.tag === 'Draft' && look.looks === 2)
    const { errors } = await fetch(`${hub.url}/api/presenter/read?id=draft`).then(res => res.json())
    assert.deepEqual(errors, [])
    await shot('drafts')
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
