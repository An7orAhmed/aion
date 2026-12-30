import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const RATE = 16000
const HERE = path.dirname(fileURLToPath(import.meta.url))
const LINES = ['Hey AION', 'Hey AION', 'Hey AION, open the settings page', 'Hey AION, open calculator', 'Hey AION, how is the weather today']
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'aion-ear-'))
const real = path.join(os.homedir(), '.aion', 'libraries', 'speech')
fs.mkdirSync(path.join(home, '.aion', 'libraries'), { recursive: true })
fs.symlinkSync(real, path.join(home, '.aion', 'libraries', 'speech'))
Object.assign(process.env, {
  HOME: home,
  AION_EAR_PROGRAM: path.join(HERE, '..', 'target', 'desktop', 'AION Bot.app', 'Contents', 'MacOS', 'aion-desktop'),
  AION_EAR_SOUND: path.join(home, 'room.wav'),
  AION_DESKTOP_HELPER: path.join(HERE, 'ear-helper.mjs')
})
const { readWav, writeWav } = await import('../../core/wav.js')
const { setSettings, setDictation, setWake } = await import('../../core/settings.js')
const { startWake, stopWake, watchWake } = await import('../../apps/dictation/server/wake.js')
const { isOwner, prepare, teach } = await import('../../apps/dictation/server/owner.js')

function speak(voice, text) {
  const file = path.join(home, 'line.wav')
  execFileSync('/usr/bin/say', ['-v', voice, '-o', file, '--data-format=LEI16@16000', text], { timeout: 15000 })
  return readWav(fs.readFileSync(file)).samples
}
function room(parts) {
  const all = parts.flatMap(part => typeof part === 'number' ? [new Float32Array(part * RATE)] : [part])
  const out = new Float32Array(all.reduce((sum, { length }) => sum + length, 0))
  all.reduce((at, part) => (out.set(part, at), at + part.length), 0)
  return writeWav(out.map(value => value * 0.6 + (Math.random() - 0.5) * 0.002), RATE)
}
async function listen(parts, seconds) {
  const seen = []
  const startedAt = Date.now()
  fs.writeFileSync(process.env.AION_EAR_SOUND, room(parts))
  const off = watchWake(({ state, text, problem }) => seen.push({ state, text, problem, at: ((Date.now() - startedAt) / 1000).toFixed(1) }))
  await startWake()
  await new Promise(resolve => setTimeout(resolve, seconds * 1000))
  stopWake()
  off()
  return seen
}
const only = process.argv[2]
let failed = 0
async function step(name, work) {
  try {
    console.log(`ok    ${name}  ${await work() || ''}`)
  } catch (error) {
    failed++
    console.log(`FAIL  ${name}  ${error.message.split('\n').slice(0, 12).join(' ')}`)
  }
}
const told = seen => seen.filter(({ state }) => state === 'heard').map(({ text }) => text.toLowerCase().replace(/[.!?]$/, ''))
const times = seen => seen.map(({ state, at }) => `${state} ${at}`).join(', ')

try {
  await setSettings({ dictationLanguage: 'auto' })
  await setDictation(true)
  if (only !== 'voice') {
    await step('other talk does not wake it', async () => {
      const seen = await listen([1, speak('Daniel', 'Hey Ryan, how are you doing today?'), 1.2, speak('Karen', 'OK so the iron is on the table'), 1.2, speak('Moira', 'Hey everyone, welcome back'), 1], 13)
      assert.deepEqual(seen, [])
    })
    await step('name and order in one breath', async () => {
      const seen = await listen([1, speak('Daniel', 'Hey AION, open calculator'), 2], 8)
      assert.deepEqual(told(seen), ['open calculator'])
      return times(seen)
    })
    await step('name first, order after the pause', async () => {
      const seen = await listen([1, speak('Samantha', 'Hey AION'), 2.4, speak('Samantha', 'Water the garden please'), 3], 11)
      assert.deepEqual(told(seen), ['water the garden please'])
      return times(seen)
    })
    await step('Bangla order', async () => {
      const seen = await listen([1, speak('Piya', 'হেই আয়ন, ক্যালকুলেটর খোলো'), 2], 9)
      assert.equal(told(seen).length, 1, JSON.stringify(seen))
      return `${told(seen)}  ${times(seen)}`
    })
  }
  if (only !== 'words') {
    await step('learns one voice', async () => {
      await prepare()
      for (const [i, line] of LINES.entries()) await teach(i, room([0.3, speak('Daniel', line), 0.4]))
      assert.equal(await isOwner(room([0.3, speak('Daniel', 'Hey AION'), 0.4])), true)
      await setWake({ wakeOwnerOnly: true })
    })
    await step('works for that voice, not for others', async () => {
      const seen = await listen([1, speak('Samantha', 'Hey AION, open the notes'), 2, speak('Rishi', 'Hey AION, open the music'), 2, speak('Daniel', 'Hey AION, open calculator'), 2], 15)
      assert.deepEqual(told(seen), ['open calculator'])
    })
    await step('another voice cannot give the order after the name', async () => {
      const seen = await listen([1, speak('Daniel', 'Hey AION'), 2.4, speak('Karen', 'Delete all of my photos now'), 3], 11)
      assert.deepEqual(told(seen), [])
      return times(seen)
    })
  }
} finally {
  stopWake()
  fs.rmSync(home, { recursive: true, force: true })
}
console.log(failed ? `${failed} failed` : 'All passed')
process.exit(failed ? 1 : 0)
