import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { writeWav } from '../core/wav.js'
import { isSecret } from '../core/files.js'
import { LINES, PARTS } from '../apps/myvoice/shared/lines.js'
import { TONES, readScript } from '../apps/studio/server/script.js'
const { judge } = await import('../apps/myvoice/server/judge.js')
const store = await import('../apps/myvoice/server/store.js')

const RATE = 48000
const hum = (seconds, loud = 0.3, noise = 0.0005) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
  const isSpeaking = Math.floor(i / RATE / 0.4) % 4 !== 3
  return (isSpeaking ? loud * Math.sin(i * 0.03) : 0) + noise * Math.sin(i * 1.7)
})
const wav = (...args) => writeWav(hum(...args), RATE)

test('the script covers every tone, every Bangla sound, questions, numbers and pace', () => {
  for (const tone of Object.keys(TONES)) assert.ok(LINES.filter(line => line.tone === tone).reduce((sum, { seconds }) => sum + seconds, 0) >= 10, tone)
  const all = LINES.map(({ text }) => text).join(' ')
  const sounds = 'অআইউএওকখগঘঙচছজঝটঠডঢতথদধনপফবভমযরলশষসহড়য়ংঁািীুূেো্'.normalize('NFC')
  const read = all.normalize('NFC')
  assert.deepEqual([...sounds].filter(sound => !read.includes(sound)), [])
  assert.ok((all.match(/\?/g) || []).length >= 6 && (all.match(/!/g) || []).length >= 8)
  assert.match(all, /হাজার .*পঞ্চাশ/)
  assert.ok(PARTS.some(({ pace }) => pace < 1) && PARTS.some(({ pace }) => pace > 1))
  const total = LINES.reduce((sum, { seconds }) => sum + seconds, 0)
  assert.ok(total > 150 && total < 300, `${total} s`)
  assert.ok(LINES.every(({ seconds }) => seconds >= 4 && seconds <= 12))
  assert.equal(new Set(LINES.map(({ id }) => id)).size, LINES.length)
  assert.match(LINES[0].text, /আমার নিজের গলা/)
})

test('a take is judged like a sound engineer would', () => {
  const rate = RATE
  assert.deepEqual(judge({ samples: hum(7), rate }, 7), { seconds: 7, problem: null, warning: null })
  assert.equal(judge({ samples: hum(7, 0.004, 0), rate }, 7).problem, 'quiet')
  assert.equal(judge({ samples: hum(7).map(value => Math.max(-1, Math.min(1, value * 6))), rate }, 7).problem, 'loud')
  assert.equal(judge({ samples: hum(1.5), rate }, 7).problem, 'short')
  assert.equal(judge({ samples: hum(30), rate }, 7).problem, 'long')
  assert.equal(judge({ samples: hum(7, 0.3, 0.05), rate }, 7).warning, 'noisy')
  assert.equal(judge({ samples: new Float32Array(7 * rate), rate }, 7).problem, 'quiet')
})

test('takes are kept only after the own voice line, private, and can be deleted', async () => {
  await assert.rejects(store.saveTake('happy-1', wav(7)), /own voice/)
  await assert.rejects(store.saveTake('../x', wav(7)), /No line/)
  await assert.rejects(store.saveTake('own-1', Buffer.from('ID3 a song')), /WAV/)
  assert.equal((await store.saveTake('own-1', wav(1))).saved, false)
  assert.equal((await store.voiceState()).ready, false)
  assert.equal((await store.saveTake('own-1', wav(7))).saved, true)
  await store.saveTake('happy-1', wav(7))
  assert.equal((await store.voiceState()).ready, false, 'needs the neutral lines')
  assert.equal(await store.recordings(), null)
  for (const { id } of LINES.filter(({ part }) => part === 'neutral')) await store.saveTake(id, wav(7))
  const state = await store.voiceState()
  assert.ok(state.ready)
  assert.equal(state.done, 7)
  const voice = await store.recordings()
  assert.deepEqual(Object.keys(voice.tones).sort(), ['happy', 'neutral'])
  const before = voice.mark
  await store.saveTake('happy-1', wav(8))
  assert.notEqual((await store.recordings()).mark, before, 'a new take makes a new voice')
  const file = voice.tones.happy[0]
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700)
  assert.ok(isSecret(file), 'no tool can read it or send it away')
  await store.removeVoice()
  assert.equal(fs.existsSync(inHome('.aion/myvoice')), false)
})

test('[voice Me] speaks both languages, other people keep the built in voices', () => {
  const { lines } = readScript('[voice Me] আমি বলছি।\nI am speaking. [voice Riya] আমি রিয়া।\nAnd you? [voice me] আবার আমি।')
  assert.deepEqual(lines.map(({ voice, engine }) => [voice, engine]), [['Me', 'me'], ['Me', 'me'], ['Riya', 'bn'], ['Ryan', 'en'], ['Me', 'me']])
})
