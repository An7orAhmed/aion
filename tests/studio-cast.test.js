import { inHome } from './home.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { readChoice, readRoles } = await import('../apps/studio/server/cast.js')
const { SAMPLES_DIR } = await import('../apps/myvoice/server/store.js')

const VOICES = [
  { id: 'me', name: 'Me', kind: 'own', languages: ['bn', 'en'], ready: true, done: 28, lines: 28 },
  { id: 'tapan', name: 'Tapan', kind: 'ai', who: 'man', languages: ['bn'], ready: true },
  { id: 'riya', name: 'Riya', kind: 'ai', who: 'woman', languages: ['bn'], ready: true },
  { id: 'ryan', name: 'Ryan', kind: 'ai', who: 'man', languages: ['en'], ready: true },
  { id: 'aiden', name: 'Aiden', kind: 'ai', who: 'man', languages: ['en'], ready: false }
]

test('speakers are read, bad ones are refused', () => {
  const roles = readRoles(['Storyteller', { role: 'Rahim', about: 'old  farmer', language: 'bn', suggest: 'tapan' }, { role: 'Bob', suggest: 'Aiden' }], VOICES)
  assert.deepEqual(roles.map(({ role, about, language, suggest }) => [role, about, language, suggest]), [['Storyteller', '', '', ''], ['Rahim', 'old farmer', 'bn', 'Tapan'], ['Bob', '', '', '']])
  for (const bad of [[], [{}], ['A', 'a'], Array.from({ length: 13 }, (_, i) => `R${i}`)]) assert.throws(() => readRoles(bad, VOICES))
  assert.equal(readChoice([], roles), null)
  assert.equal(readChoice([{ value: { cast: { Storyteller: 'Me' } } }], roles), null, 'every speaker needs a voice')
  assert.deepEqual(readChoice([{ value: { cast: { Storyteller: 'Me', Rahim: 'Tapan', Bob: 'Ryan', more: 'x' } } }], roles), { Storyteller: '[voice Me]', Rahim: '[voice Tapan]', Bob: '[voice Ryan]' })
})

test('the user makes voices, listens and picks one for each speaker', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([hub.stop(), browser.stop()]))
  const { run, go } = browser
  const tool = async (name, input) => (await (await fetch(`${hub.url}/api/tools/studio.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ input }) })).json()).result
  const click = selector => until(() => run(`const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return false; el.click(); return true`), selector)
  const cards = () => run('return [...document.querySelectorAll("[data-voice-card]")].map(el => el.dataset.voiceCard)')
  const shot = async name => process.env.SHOT && fs.writeFileSync(`${process.env.SHOT}/${name}.png`, await browser.shot())

  assert.deepEqual((await tool('voices', {})).voices.filter(({ ready }) => ready), [], 'no engine in the test home')
  await go(`${hub.url}/#/studio`)
  await click('.studio-chips a[href="#/studio/~voices"]')
  await until(async () => (await cards()).length === 11, 'all voices')
  await click('[data-act=voiceNew]')
  await run('document.querySelector("#voice-name").value = "Story <b>"')
  await click('.modal #ok')
  await until(() => run('return document.querySelector(".toast")?.textContent.includes("letters")'), 'a bad name is refused')
  await run('document.querySelector("#voice-name").value = "গল্পকার"')
  await click('.modal #ok')
  await until(async () => (await cards())[1] === 'গল্পকার', 'the new voice')
  await until(() => run('return document.querySelector(".mv-text")?.lang === "bn"'), 'its recorder')
  assert.match(await run('return document.querySelector(".show-drawer").textContent'), /গল্পকার/)
  await run('document.querySelector(".show-drawer [data-act=close]").click()')
  await click('[data-voice-card="গল্পকার"] [data-act=voiceRename]')
  await run('document.querySelector("#voice-name").value = "News"')
  await click('.modal #ok')
  await until(async () => (await cards())[1] === 'News', 'the new name')

  fs.mkdirSync(SAMPLES_DIR, { recursive: true })
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=20', '-c:a', 'aac', path.join(SAMPLES_DIR, 'riya-abc.m4a')])
  assert.equal((await fetch(`${hub.url}/api/myvoice/sample?file=..%2F..%2Fsettings.json`)).status, 400)
  await run(`
    const real = window.fetch
    window.asked = []
    window.Audio = class extends Audio { constructor(src) { super(src); window.audio = this } }
    const answer = result => Promise.resolve(new Response(JSON.stringify({ result }), { headers: { 'content-type': 'application/json' } }))
    window.fetch = (url, options) => {
      if (url === '/api/tools/studio.voices') return answer({ voices: ${JSON.stringify(VOICES)} })
      if (url === '/api/tools/studio.sample') { window.asked.push(JSON.parse(options.body).input.voice); return answer({ file: '~/x/riya-abc.m4a' }) }
      return real(url, options)
    }`)

  const roles = [{ role: 'Storyteller', about: 'calm guide', language: 'bn', suggest: 'Me' }, { role: 'Rina', about: 'little sister', language: 'bn' }, { role: 'Bob', about: 'tourist', language: 'en' }]
  const first = await tool('cast', { name: 'my-story', roles, wait: 0 })
  assert.equal(first.chosen, null)
  await until(() => run('return document.querySelectorAll(".cast section").length === 3'), 'the speakers')
  const options = await run('return [...document.querySelectorAll(".cast section")].map(el => [...el.querySelectorAll("[data-pick]")].map(({ dataset }) => dataset.pick))')
  assert.deepEqual(options, [['Me', 'Tapan', 'Riya'], ['Me', 'Tapan', 'Riya'], ['Me', 'Ryan']], 'only ready voices of the right language')
  await click('.cast [data-act=voiceSample][data-voice=Riya]')
  await until(() => run('return window.audio?.currentTime > 0 && !window.audio.paused && document.querySelector(".cast [data-voice=Riya]").dataset.state === "playing"'), 'the sample')
  await run('window.audio.dispatchEvent(new Event("ended"))')
  assert.equal(await run('return document.querySelector(".cast [data-voice=Riya]").dataset.state'), 'idle')
  await click('.cast [data-role=Storyteller][data-pick=Me]')
  await click('.cast [data-role=Rina][data-pick=Riya]')
  await click('.cast [data-role=Bob][data-pick=Ryan]')
  await shot('cast')

  const second = tool('cast', { name: 'my-story', roles, wait: 20 })
  await new Promise(resolve => setTimeout(resolve, 600))
  await click('.cast [data-send]')
  assert.deepEqual((await second).chosen, { Storyteller: '[voice Me]', Rina: '[voice Riya]', Bob: '[voice Ryan]' })
  await until(() => run('return !document.querySelector(".cast")'), 'the window closes')
  assert.deepEqual(await run('return window.asked'), ['Riya'])

  await tool('cast', { name: 'my-story', roles: ['Guide'], wait: 0 })
  await click('.cast [data-pick=Tapan]')
  await click('.cast [data-send]')
  await until(() => run('return !document.querySelector(".cast")'), 'the window closes again')
  assert.deepEqual((await tool('cast', { name: 'my-story', roles: ['Guide'], wait: 0 })).chosen, { Guide: '[voice Tapan]' }, 'an early answer is not lost')
  await go(`${hub.url}/?again#/studio/~voices`)
  await until(async () => (await cards()).length === 12, 'the page again')
  await shot('voices')
})
