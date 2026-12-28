import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
import { readWav } from '../core/wav.js'
import { LINES } from '../apps/myvoice/shared/lines.js'

const FAKE = `
  const seconds = 5
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async ({ audio }) => {
    window.asked = audio
    const context = window.fake = new AudioContext()
    const tone = new OscillatorNode(context, { frequency: 180 })
    const gate = new GainNode(context, { gain: 0 })
    for (let i = 0; i < 200; i++) gate.gain.setValueAtTime(i % 4 === 3 ? 0.0002 : window.loud ?? 0.3, context.currentTime + i * 0.3)
    const out = context.createMediaStreamDestination()
    tone.connect(gate).connect(out)
    tone.start()
    return window.stream = out.stream
  } } })`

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

  await go(`${hub.url}/#/studio`)
  await run(FAKE)
  await click('[data-act=workVoice]')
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

  await click('.mv-record')
  await modeIs('recording')
  await new Promise(resolve => setTimeout(resolve, 5000))
  if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}/recording.png`, await browser.shot())
  await click('.mv-record')
  await until(async () => await text() === LINES[1].text, 'the next line')
  const sound = readWav(Buffer.from(await (await call(`/api/myvoice/take?line=${LINES[0].id}`)).arrayBuffer()))
  assert.ok(sound.samples.length / sound.rate > 4.5 && Math.max(...sound.samples.slice(0, sound.rate)) > 0.2)
  assert.equal(await run('return document.querySelectorAll(".mv-part:disabled").length'), 0)

  const bytes = Buffer.from(await (await call(`/api/myvoice/take?line=${LINES[0].id}`)).arrayBuffer())
  for (const { id } of LINES.slice(1, 6)) assert.equal((await (await call(`/api/myvoice/take?line=${id}`, { method: 'POST', body: bytes })).json()).saved, true, id)
  const status = await (await call('/api/myvoice/status')).json()
  assert.deepEqual([status.ready, status.done, status.takes], [true, 6, undefined])

  await run('document.querySelector("[data-show=my-voice] [data-act=close]").click()')
  await until(() => run('return !document.querySelector(".mv") && window.stream.getTracks().every(({ readyState }) => readyState === "ended")'), 'the microphone goes off with the window')
  await run('window.isOld = true; location.href = "/?popout=show&id=my-voice"').catch(() => {})
  await until(() => run('return !window.isOld && document.querySelector(".mv-end [data-do=try]")'), 'its own window')
  if (process.env.SHOT) fs.writeFileSync(`${process.env.SHOT}/ready.png`, await browser.shot())
})
