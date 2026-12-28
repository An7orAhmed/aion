import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { readWav } from '../core/wav.js'
import { LINES } from '../apps/myvoice/shared/lines.js'

const FAKE = `
  const seconds = 5
  const devices = [['default', 'Default'], ['one', 'MacBook Microphone'], ['two', 'USB <Mic>']].map(([deviceId, label]) => ({ kind: 'audioinput', deviceId, label }))
  const media = window.media = new EventTarget()
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media })
  media.enumerateDevices = async () => window.gone ? devices.slice(0, 2) : window.asked ? devices : devices.map(device => ({ ...device, deviceId: '', label: '' }))
  media.getUserMedia = async ({ audio }) => {
    window.asked = audio
    window.opened = (window.opened || 0) + 1
    const context = window.fake = new AudioContext()
    const tone = new OscillatorNode(context, { frequency: 180 })
    const gate = new GainNode(context, { gain: 0 })
    for (let i = 0; i < 200; i++) gate.gain.setValueAtTime(i % 4 === 3 ? 0.0002 : window.loud ?? 0.3, context.currentTime + i * 0.3)
    const out = context.createMediaStreamDestination()
    tone.connect(gate).connect(out)
    tone.start()
    return window.stream = out.stream
  }`

test('the user reads the script in a Presenter window', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  t.after(() => Promise.all([hub.stop(), browser.stop()]))
  const { run, go, press } = browser
  const call = (path, options = {}) => fetch(`${hub.url}${path}`, { ...options, headers: { 'x-aion': '1' } })
  const click = async selector => {
    const spot = await until(() => run(`const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) return; const { x, y, width, height } = el.getBoundingClientRect(); return [x + width / 2, y + height / 2]`), selector)
    await press(spot, 30)
  }
  const modeIs = mode => until(() => run(`return document.querySelector('.mv')?.dataset.mode === '${mode}'`), mode)
  const text = () => run('return document.querySelector(".mv-text").textContent')

  await go(`${hub.url}/#/studio/~voices`)
  await run(FAKE)
  await click('[data-act=voiceRecord][data-id=me]')
  await until(() => run('return Boolean(document.querySelector(".mv-text"))'), 'the window')
  await new Promise(resolve => setTimeout(resolve, 400))
  assert.equal(await text(), LINES[0].text)
  assert.equal(await run('return document.querySelectorAll(".mv-part:enabled").length'), 1, 'the own voice line comes first')
  if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}/first.png`, await browser.shot())

  await click('.mv-record')
  await modeIs('recording')
  await new Promise(resolve => setTimeout(resolve, 900))
  await click('.mv-record')
  await until(() => run('return document.querySelector(".mv-note")?.textContent.startsWith("Too short")'), 'the problem')
  assert.equal(await text(), LINES[0].text, 'a bad take stays on its line')
  assert.deepEqual(await run('return window.asked'), { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 })

  const choices = () => run('return [...document.querySelectorAll("[data-microphone] option")].map(({ textContent }) => textContent)')
  const chosen = () => run('return document.querySelector("[data-microphone]").selectedOptions[0].textContent')
  assert.deepEqual(await choices(), ['System default', 'MacBook Microphone', 'USB <Mic>'])
  await run('window.before = window.stream; const list = document.querySelector("[data-microphone]"); list.value = "two"; list.dispatchEvent(new Event("change", { bubbles: true }))')
  await until(() => run('return window.asked.deviceId?.exact === "two" && document.querySelector(".mv").dataset.mode === "idle"'), 'the other microphone')
  assert.equal(await run('return window.before.getTracks().every(({ readyState }) => readyState === "ended")'), true, 'the old microphone goes off')
  assert.equal(await chosen(), 'USB <Mic>')

  await click('.mv-record')
  await modeIs('recording')
  await run('window.gone = true; window.stream.getAudioTracks()[0].dispatchEvent(new Event("ended")); window.media.dispatchEvent(new Event("devicechange"))')
  await modeIs('idle')
  await until(async () => (await choices()).length === 2, 'the unplugged microphone leaves the list')
  assert.equal(await chosen(), 'System default')
  await run('window.gone = false; window.media.dispatchEvent(new Event("devicechange"))')
  await until(async () => await chosen() === 'USB <Mic>', 'the choice comes back with the microphone')

  await click('.mv-record')
  await modeIs('recording')
  assert.equal(await run('return window.asked.deviceId.exact'), 'two')
  await new Promise(resolve => setTimeout(resolve, 5000))
  if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}/recording.png`, await browser.shot())
  await click('.mv-record')
  await until(async () => await text() === LINES[1].text, 'the next line')
  const sound = readWav(Buffer.from(await (await call(`/api/myvoice/take?line=${LINES[0].id}`)).arrayBuffer()))
  assert.ok(sound.samples.length / sound.rate > 4.5 && Math.max(...sound.samples.slice(0, sound.rate)) > 0.2)
  assert.equal(await run('return document.querySelectorAll(".mv-part:disabled").length'), 0)

  const bytes = Buffer.from(await (await call(`/api/myvoice/take?line=${LINES[0].id}`)).arrayBuffer())
  for (const { id } of LINES.slice(1, 6)) assert.equal((await (await call(`/api/myvoice/take?line=${id}`, { method: 'POST', body: bytes })).json()).saved, true, id)
  const { voices: [mine] } = await (await call('/api/myvoice/status')).json()
  assert.deepEqual([mine.name, mine.ready, mine.done, mine.takes], ['Me', true, 6, undefined])
  await until(() => run('return document.querySelector(\'[data-voice-card="Me"]\').textContent.includes("6/28")'), 'the page follows the recorder')

  await run('document.querySelector("[data-show=my-voice] [data-act=close]").click()')
  await until(() => run('return !document.querySelector(".mv") && window.stream.getTracks().every(({ readyState }) => readyState === "ended")'), 'the microphone goes off with the window')
  await run('window.asked = null; window.opened = 0; document.querySelector("[data-act=voiceRecord][data-id=me]").click()')
  await click('[data-do=choose]')
  await until(async () => await run('return Boolean(document.querySelector("[data-microphone]"))') && await chosen() === 'USB <Mic>', 'the choice is kept')
  assert.deepEqual(await run('return [window.opened, window.asked.deviceId.exact]'), [2, 'two'], 'names are hidden at first, so it opens again with the kept one')
  if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}/choose.png`, await browser.shot())

  await run('window.isOld = true; location.href = "/?popout=show&id=my-voice"').catch(() => {})
  await until(() => run('return !window.isOld && document.querySelector(".mv-end [data-do=try]")'), 'its own window')
  if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}/ready.png`, await browser.shot())
})
