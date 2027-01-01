import { inHome } from './home.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import { fakeWasm } from './fake-wasm.js'
import { FAKE_CLAUDE, askedWith, fakeSpeech, says } from './fake-speech.js'
import { startAion, until } from './browser.js'
import { writeWav } from '../core/wav.js'
import { pageCommand } from '../apps/ai-agents/shared/command.js'
import { smallTalk } from '../apps/ai-agents/shared/companion.js'
import { rememberDictated, wasDictated } from '../apps/dictation/shared/dictated.js'
import { withEnglish } from '../apps/dictation/shared/english.js'
import { withSpokenNote } from '../apps/dictation/shared/note.js'
import { MODELS, clearOldModels, hasModel, isWhole, speechFile } from '../apps/voice/server/models.js'
import { withRoom } from '../apps/voice/server/tiny.js'
import { cutAtPauses, decodeLines, hasSpeech, hear, tidy } from '../apps/voice/server/speech.js'

const RATE = 16000
const sound = (seconds, isLoud) => Float32Array.from({ length: seconds * RATE }, (_, i) => isLoud(i / RATE) ? 0.3 * Math.sin(i * 0.8) : 0.0005 * Math.sin(i))

test('cuts long speech only inside its pauses', () => {
  const pauses = [[9, 9.6], [21, 21.6], [30, 30.5]]
  const inPause = at => pauses.some(([from, to]) => at >= from && at <= to)
  const samples = sound(40, at => !inPause(at))
  const parts = cutAtPauses(samples, RATE)
  assert.equal(parts[0].from, 0)
  assert.equal(parts.at(-1).to, samples.length)
  parts.slice(1).forEach(({ from }, i) => {
    assert.equal(from, parts[i].to, 'no sound is lost')
    assert.ok(inPause(from / RATE), `${from / RATE} s is in a pause`)
  })
  assert.ok(parts.every(({ from, to }) => to - from <= 15 * RATE))
  assert.equal(cutAtPauses(sound(8, () => true), RATE).length, 1)
})

test('silence, noise and hum are no speech, a quiet voice is', () => {
  const make = value => Float32Array.from({ length: RATE * 3 }, (_, i) => value(i))
  for (const [name, value] of Object.entries({ silence: () => 0, noise: () => (Math.random() - 0.5) * 0.1, hum: i => 0.1 * Math.sin(i * 2 * Math.PI * 50 / RATE) })) assert.equal(hasSpeech(make(value), RATE), false, name)
  assert.equal(hasSpeech(sound(3, at => at % 1 < 0.6).map(value => value / 100), RATE), true)
  assert.equal(hasSpeech(new Float32Array(0), RATE), false)
})

test('a voice in a loud room is speech, the room alone is not', () => {
  let seed = 7
  const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5
  const voice = i => i / RATE % 1 < 0.6 ? [150, 300, 450, 600, 900].reduce((sum, pitch) => sum + 0.03 * Math.sin(i * 2 * Math.PI * pitch / RATE), 0) : 0
  const room = (loudness, more = () => 0) => Float32Array.from({ length: RATE * 3 }, (_, i) => more(i) + loudness * random())
  for (const loudness of [0.01, 0.05, 0.1]) {
    assert.equal(hasSpeech(room(loudness, voice), RATE), true, `voice, noise ${loudness}`)
    assert.equal(hasSpeech(room(loudness), RATE), false, `only noise ${loudness}`)
  }
})

test('a short command gets silence around it for the Bangla engine, long speech stays as it is', () => {
  const short = new Float32Array(RATE).fill(0.5)
  const roomy = withRoom(short)
  assert.equal(roomy.length, RATE * 2)
  assert.deepEqual([roomy[0], roomy[RATE / 2 - 1], roomy[RATE / 2], roomy[RATE * 1.5 - 1], roomy[RATE * 1.5]], [0, 0, 0.5, 0.5, 0])
  const long = new Float32Array(RATE * 6)
  assert.equal(withRoom(long), long)
})

test('cleans what the engine writes', () => {
  assert.equal(tidy(`া শুরু ${'বে '.repeat(30)}শেষ`), 'শুরু বে শেষ')
  assert.equal(tidy('[BLANK_AUDIO] Um, open the the file (music)'), 'open the the file')
  assert.equal(tidy('go on go on go on go on now'), 'go on now')
  const bytes = Buffer.from('কথা বলি')
  assert.equal(decodeLines(Buffer.concat([bytes.subarray(0, 1), Buffer.from('\n'), bytes.subarray(1), Buffer.from('\n')])).trim(), 'কথা বলি')
})

test('Bangla goes to its own engine, which reaches nothing outside and fails in words', { timeout: 30000 }, async () => {
  const speech = writeWav(sound(32, at => at % 4 < 3), RATE)
  const engine = speechFile('banglaEngine')
  const swap = (said, options) => fs.writeFileSync(engine, fakeWasm(said, options))
  fakeSpeech()
  says('পানি দাও।')
  const { language, model, text, parts } = await hear(speech, { language: 'bn' })
  assert.deepEqual([language, model, parts.length], ['bn', 'bangla', 3])
  assert.equal(text, tidy('পানি দাও। '.repeat(3)))
  assert.equal(parts.at(-1).to, 32)
  await assert.rejects(hear(writeWav(sound(3, at => at % 1 < 0.6), 8000), { language: 'bn' }), /16000/)
  swap('x', { asks: 'readFile' })
  await assert.rejects(hear(speech, { language: 'bn' }), /engine failed.*readFile/)
  swap('x', { isBroken: true })
  await assert.rejects(hear(speech, { language: 'bn' }), /engine failed/)
  assert.equal(await isWhole('bangla'), false)
  says('ok')
  assert.equal(await isWhole('bangla'), true)
  fs.writeFileSync(speechFile('bangla'), 'no model')
  await assert.rejects(hear(speech, { language: 'bn' }), /engine failed/)
  fs.rmSync(speechFile('bangla'))
  assert.equal(hasModel('bangla'), false)
  await assert.rejects(hear(speech, { language: 'bn' }), /Press Repair/, 'never written by an engine that does not know Bangla')
  const old = inHome('.aion/libraries/speech/ggml-bengaliai-whisper-medium-q5_0.bin')
  const own = inHome('.aion/libraries/speech/my-own-model.bin')
  for (const file of [old, own]) fs.writeFileSync(file, '')
  await clearOldModels()
  assert.deepEqual([old, own].map(file => fs.existsSync(file)), [false, true], 'only the replaced model goes')
  fs.rmSync(own)
  for (const { file, hash, from = '' } of Object.values(MODELS)) assert.ok(/^[0-9a-f]{64}$/.test(hash) && !/main\/$/.test(from), file)
})

test('the note goes only with dictated Bangla', () => {
  assert.equal(withSpokenNote('Fix the build', true), 'Fix the build')
  assert.equal(withSpokenNote('ঠিক করো', false), 'ঠিক করো')
  assert.match(withSpokenNote('ঠিক করো', true), /^ঠিক করো\n\n\[Dictated.*\]$/)
  rememberDictated('সেটিংস পেজটা ঠিক করো')
  assert.equal(wasDictated('সেটিংস পেজটা একটু ঠিক করো please'), true)
  assert.equal(wasDictated('আমি নিজে লিখেছি এই বাক্য'), false)
  assert.equal(wasDictated('Fix the build'), false)
})

test('English words inside Bangla speech stay English', () => {
  for (const [heard, wanted] of [
    ['গিটহাবে কোডটা পুশ করো, আর একটা নতুন ব্রাঞ্চ খোলো।', 'GitHub এ code টা push করো, আর একটা নতুন branch খোলো।'],
    ['ক্রোমে ওয়েবসাইটটা খুলে লগইন বাটনে ক্লিক করো।', 'Chrome এ website টা খুলে login button এ click করো।'],
    ['ফাইলগুলোর নাম বদলাও, সার্ভারের এররটা ফিক্স করো', 'file গুলোর নাম বদলাও, server এর error টা fix করো'],
    ['প্রজেক্টের অ্যাপটাকে ডিপ্লয় করো', 'project এর app টাকে deploy করো'],
    ['লগ ইন বাটনে ক্লিক করো, ডক থিম দাও', 'login button এ click করো, dark theme দাও'],
    ['GitHub এ push করো', 'GitHub এ push করো']
  ]) {
    assert.equal(withEnglish(heard), wanted)
    assert.equal(withEnglish(heard.normalize('NFD')).normalize('NFC'), wanted.normalize('NFC'))
  }
  for (const text of ['আজকে আবহাওয়া কেমন হবে আমাকে জানাও', 'টেবিলে কলম রাখো, আমার কাছে টাকা নেই, তার বাড়ি পাবনায়', 'কারা আসবে, কাটা ফল খাও, মা ভাত রান্না করে', '']) assert.equal(withEnglish(text), text)
})

test('opens a page by voice without an AI', () => {
  const pages = ['home', 'ai', 'settings', 'studio']
  for (const [said, page] of [['Open settings.', 'settings'], ['Hey AION, go to the studio page', 'studio'], ['সেটিংস খোলো', 'settings'], ['আইওন হোম পেজটা ওপেন করো', 'home'], ['settings খোলো', 'settings'], ['home page টা open করো', 'home'], ['settings এ যাও', 'settings'], ['স্টুডিওতে কী আছে', null], ['open the backups', null], ['open the settings file and fix it', null], ['', null]]) assert.equal(pageCommand(said, pages), page, said)
  assert.deepEqual(['ধন্যবাদ', 'কেমন আছো?', 'কী খবর।', 'হ্যালো আইওন'].map(smallTalk), ['thanks', 'mood', 'news', 'hello'])
})

test('finds the engine when the Mac app starts AION with the short system path', { timeout: 60000 }, async t => {
  fakeSpeech()
  const aion = await startAion(undefined, { PATH: '/usr/bin:/bin:/usr/sbin:/sbin' })
  t.after(aion.stop)
  const call = (method, body) => fetch(`${aion.url}/api/dictation`, { method, headers: { 'x-aion': '1' }, body: body && JSON.stringify(body) }).then(res => res.json())
  await call('POST', { on: true })
  const state = await until(async () => {
    const now = await call('GET')
    return !now.working && now
  }, 'the switch')
  assert.deepEqual([state.on, state.parts.find(({ id }) => id === 'engine').ok], [true, true])
  await call('POST', { on: false })
})

test('optional, off by default, and the agent gets the note while the chat shows the clean words', { timeout: 60000 }, async t => {
  fakeSpeech({ models: ['base', 'best'] })
  fs.writeFileSync(inHome('.local/bin/claude'), FAKE_CLAUDE, { mode: 0o755 })
  const aion = await startAion()
  t.after(aion.stop)
  const call = async (path, method = 'GET', body) => {
    const res = await fetch(`${aion.url}/api/${path}`, { method, headers: { 'x-aion': '1' }, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) })
    return { status: res.status, ...await res.json() }
  }
  const speech = writeWav(sound(2, at => at % 1 < 0.6), RATE)
  assert.equal((await call('dictation')).on, false)
  assert.equal((await call('dictation/write', 'POST', speech)).status, 409)
  await call('settings', 'PUT', { dictationEnabled: true })
  assert.equal((await call('dictation')).on, false, 'only the health check may switch it on')

  fakeSpeech()
  await call('dictation', 'POST', { on: true })
  const state = await until(async () => {
    const now = await call('dictation')
    return !now.working && now
  }, 'the switch')
  assert.deepEqual([state.on, state.ok, state.language, state.parts.map(({ ok }) => ok)], [true, true, 'auto', [true, true, true, true]])

  assert.deepEqual(await call('dictation/write', 'POST', speech), { status: 200, text: 'Hello there', language: 'en' })
  assert.match(askedWith(), /large-v3-turbo.*-l en/)
  says('বিল্ড ঠিক করো', 'hi (p = 0.7)')
  assert.deepEqual(await call('dictation/write', 'POST', speech), { status: 200, text: 'build ঠিক করো', language: 'bn' })
  assert.doesNotMatch(askedWith(), /-l bn/, 'Bangla has its own engine')
  assert.deepEqual(await call('dictation/write', 'POST', writeWav(new Float32Array(RATE), RATE)), { status: 200, text: '', language: null })
  assert.equal((await call('dictation/write', 'POST', Buffer.from('no sound'))).status, 400)
  assert.equal((await call('settings', 'PUT', { dictationLanguage: 'en' })).dictationLanguage, 'en')
  assert.equal((await call('settings', 'PUT', { dictationLanguage: 'xx' })).dictationLanguage, 'en')
  assert.equal((await call('dictation/write', 'POST', speech)).language, 'en')

  fs.mkdirSync(inHome('Work/garden'), { recursive: true })
  const [run] = Object.values(await call('runs', 'POST', { project: '~/Work/garden', prompt: 'বিল্ড ঠিক করো', spoken: true, agents: [{ agent: 'claude' }] })).filter(item => item?.id)
  await until(() => fs.existsSync(inHome('.local/bin/prompts')) && fs.readFileSync(inHome('.local/bin/prompts'), 'utf8').includes('Dictated in Bangla'), 'the note')
  const { events } = await call(`runs/${run.id}`)
  assert.equal(events.find(({ kind }) => kind === 'user').text, 'বিল্ড ঠিক করো')

  assert.equal((await call('dictation', 'POST', { on: false })).on, false)
  assert.equal((await call('dictation/write', 'POST', speech)).status, 409)
})

test('live words: only while it is on, one recording at a time, bad pieces are refused', { timeout: 60000 }, async t => {
  fakeSpeech()
  const aion = await startAion()
  t.after(aion.stop)
  const call = async (path, method = 'GET', body, headers = { 'x-aion': '1' }) => {
    const res = await fetch(`${aion.url}/api/dictation${path}`, { method, headers, body: Buffer.isBuffer(body) ? body : body && JSON.stringify(body) })
    return { status: res.status, ...await res.json() }
  }
  const pieceOf = samples => Buffer.from(Int16Array.from(samples, value => value * 32767).buffer)
  const voice = pieceOf(sound(2, at => at % 1 < 0.6))
  const start = async () => (await call('/live', 'POST')).id
  assert.equal((await call('/live', 'POST')).status, 409, 'off')
  await call('', 'POST', { on: true })
  await until(async () => (await call('')).on, 'the switch')

  await fetch(`${aion.url}/api/settings`, { method: 'PUT', headers: { 'x-aion': '1' }, body: JSON.stringify({ dictationLanguage: 'auto' }) })
  says('বিল্ড ঠিক করো।', 'hi (p = 0.7)')
  const first = await start()
  assert.deepEqual(await call(`/live/${first}`, 'POST', pieceOf(new Float32Array(RATE * 3))), { status: 200, text: '', language: null })
  assert.deepEqual(await call(`/live/${first}`, 'POST', voice), { status: 200, text: 'build ঠিক করো', language: 'bn' })
  for (const bad of [Buffer.alloc(0), Buffer.alloc(3)]) assert.equal((await call(`/live/${first}`, 'POST', bad)).status, 400)
  const tooBig = await new Promise(resolve => {
    const req = http.request(`${aion.url}/api/dictation/live/${first}`, { method: 'POST', headers: { 'x-aion': '1' }, agent: false }, res => resolve(res.resume().statusCode))
    req.on('error', ({ code }) => resolve(code)).end(Buffer.alloc(3 * 1024 * 1024))
  })
  assert.ok([413, 'ECONNRESET', 'EPIPE'].includes(tooBig), `${tooBig}`)
  for (const headers of [{}, { 'x-aion': '1', origin: 'https://evil.example' }]) assert.equal((await call(`/live/${first}`, 'POST', undefined, headers)).status, 403)
  const both = await Promise.all([call(`/live/${first}`, 'POST', voice), call(`/live/${first}`, 'POST', voice)])
  assert.ok(both.some(({ status }) => status === 200) && both.every(({ status }) => [200, 409].includes(status)))

  const second = await start()
  assert.equal((await call(`/live/${first}`, 'POST', voice)).status, 404, 'a new recording ends the old one')
  says('Water the garden')
  const third = await start()
  assert.deepEqual(await call(`/live/${third}`, 'POST', voice), { status: 200, text: 'Water the garden', language: 'en' })
  assert.match(askedWith(), /ggml-base/)
  assert.equal((await call(`/live/${second}`, 'DELETE')).ok, false, 'an old page cannot stop it')
  assert.equal((await call(`/live/${third}`, 'DELETE')).ok, true)

  says('x', 'bn (p = 0.9)')
  fs.writeFileSync(speechFile('banglaEngine'), fakeWasm('x', { isBroken: true }))
  const broken = await start()
  const answer = await call(`/live/${broken}`, 'POST', voice)
  assert.deepEqual([answer.status, /engine failed/.test(answer.error)], [503, true])
  assert.equal((await call(`/live/${broken}`, 'POST', voice)).status, 404)

  const last = await start()
  await call('/mute', 'POST', { on: true })
  assert.equal((await call(`/live/${last}`, 'POST', voice)).status, 404, 'mute ends it')
  assert.equal((await call('/live', 'POST')).status, 409, 'muted')
})
