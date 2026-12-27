import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
const { readScript, styleOf, pitchOf, TONES, VOICES } = await import('../apps/studio/server/script.js')
const { joinClips, liftOf } = await import('../apps/studio/server/sound.js')
const { readWav, writeWav } = await import('../core/wav.js')
const { tools: studio } = await import('../apps/studio/server/index.js')
const LIBRARY = process.env.AION_TEST_VOICES

test('script becomes lines with tone, language, pause, voice and scene', () => {
  const { lines } = readScript('[excited] We did it! [pause 0.8] [scared] Wait... what?\n[disappointed] ওহ, শুধু একটা বিড়াল।\n[scene] [voice Aiden] [tired and slow] Good night.')
  assert.deepEqual(lines.map(({ text, tone, language, before, scene }) => [text, tone, language, before, scene]), [
    ['We did it!', 'excited', 'en', 0, 0],
    ['Wait... what?', 'scared', 'en', 0.8, 0],
    ['ওহ, শুধু একটা বিড়াল।', 'disappointed', 'bn', null, 0],
    ['Good night.', 'tired and slow', 'en', null, 1]
  ])
  assert.equal(lines[3].voice, 'Aiden')
  for (const tone of ['happy', 'excited', 'scared', 'sad', 'disappointed', 'upset', 'angry', 'calm', 'whisper']) assert.ok(TONES[tone].en && TONES[tone].bn)
})

test('long text is split at sentence ends, no word is lost', () => {
  const bangla = 'আমি আজ সকালে বাজারে গিয়েছিলাম। সেখানে অনেক মানুষ ছিল। '.repeat(8).trim()
  const endless = 'word '.repeat(100).trim()
  for (const text of [bangla, endless]) {
    const { lines } = readScript(`[sad] ${text} [pause 1] End.`)
    assert.ok(lines.length > 3 && lines.every(line => line.text.length <= 160))
    assert.equal(lines.slice(0, -1).map(line => line.text).join(' '), text)
    assert.equal(lines.at(-1).before, 1)
  }
  assert.ok(readScript(bangla).lines.every(({ text }) => text.endsWith('।')))
})

test('bad scripts are refused', () => {
  assert.throws(() => readScript('[happy]'), /nothing to say/i)
  assert.throws(() => readScript('Hi [pause 99] there'), /pause/)
  assert.throws(() => readScript('Hi [pause soon] there'), /pause/)
  assert.throws(() => readScript('[voice Nobody] Hi'), /Nobody/)
  assert.throws(() => readScript('[happy Hi'), /\]/)
})

test('clips are joined with exact pauses', () => {
  const rate = 24000
  const tone = seconds => Float32Array.from({ length: seconds * rate }, (_, i) => 0.3 * Math.sin(i * 0.1))
  const quiet = new Float32Array(rate / 2)
  const padded = Float32Array.from([...quiet, ...tone(1), ...quiet])
  const { samples, times } = joinClips([{ samples: padded, rate, before: 0 }, { samples: tone(2), rate, before: 0.8 }])
  near(times[0].end - times[0].start, 1, 0.08)
  near(times[1].start - times[0].end, 0.8, 0.001)
  near(samples.length / 48000, times[1].end, 0.1)
  const middle = Math.round((times[0].end + 0.4) * 48000)
  assert.ok(samples.subarray(middle - 9600, middle + 9600).every(value => value === 0))
  const file = inHome('a.wav')
  fs.writeFileSync(file, writeWav(samples, 48000))
  const back = readWav(fs.readFileSync(file))
  assert.equal(back.rate, 48000)
  assert.equal(back.samples.length, samples.length)
})

test('gaps between lines breathe like a person', () => {
  const rate = 48000
  const samples = Float32Array.from({ length: rate }, (_, i) => 0.3 * Math.sin(i * 0.1))
  const gapsOf = lines => {
    const { times } = joinClips(lines.map(line => ({ samples, rate, voice: 'Aditi', scene: 0, tone: 'calm', before: null, ...line })))
    return times.slice(1).map(({ start }, i) => start - times[i].end)
  }
  const [comma, stop, question, trail] = gapsOf([{ text: 'এক,' }, { text: 'দুই।' }, { text: 'তিন?' }, { text: 'চার...' }, { text: 'পাঁচ।' }])
  assert.ok(comma < stop && stop < question && question < trail, `${[comma, stop, question, trail]}`)
  const [same, scene, mood] = gapsOf([{ text: 'এক।' }, { text: 'দুই।' }, { text: 'তিন।', scene: 1 }, { text: 'চার।', scene: 1, tone: 'happy' }])
  assert.ok(scene > same && mood > same)
  for (const gap of [comma, stop, question, trail, scene, mood]) assert.ok(gap >= 0.15 && gap <= 1.2)
})

test('a line that came out too quiet moves closer to the others, a whisper stays quiet', () => {
  const rate = 48000
  const clip = (loud, tone) => ({ samples: Float32Array.from({ length: rate }, (_, i) => loud * Math.sin(i * 0.1)), rate, voice: 'Aditi', text: 'এক।', tone, scene: 0, before: 0.5 })
  const loudness = (samples, { start, end }) => Math.max(...samples.slice(start * rate, end * rate))
  const ratio = tone => {
    const { samples, times } = joinClips([clip(0.4, 'calm'), clip(0.1, tone)])
    return loudness(samples, times[1]) / loudness(samples, times[0])
  }
  assert.ok(ratio('calm') > 0.4 && ratio('calm') < 0.8, `${ratio('calm')}`)
  near(ratio('whisper'), 0.25, 0.08)
})

test('a quiet voice is lifted to web loudness, a loud one is left alone', () => {
  const hum = loud => Float32Array.from({ length: 48000 }, (_, i) => loud * Math.sin(i * 0.1))
  near(liftOf(hum(0.1)), 6.5, 0.1)
  assert.equal(liftOf(hum(0.5)), 0)
  assert.equal(liftOf(hum(0.0001)), 14)
  assert.equal(liftOf(new Float32Array(100)), 0)
})

test('every Bangla voice has a home pitch, tones move it only a little', () => {
  for (const voice of VOICES.bn) {
    const home = pitchOf({ voice, tone: 'neutral', language: 'bn' })
    assert.ok(home > 80 && home < 400)
    for (const tone of Object.keys(TONES).filter(name => name !== 'whisper')) {
      const steps = 12 * Math.log2(pitchOf({ voice, tone, language: 'bn' }) / home)
      assert.ok(Math.abs(steps) <= 4, `${tone} ${steps}`)
    }
  }
  assert.equal(pitchOf({ voice: 'Aditi', tone: 'whisper', language: 'bn' }), null)
  assert.equal(pitchOf({ voice: 'Aditi', tone: 'tired and proud', language: 'bn' }), null)
  assert.equal(pitchOf({ voice: 'Ryan', tone: 'happy', language: 'en' }), null)
  for (const tone of Object.keys(TONES)) assert.doesNotMatch(styleOf({ voice: 'Aditi', tone, language: 'bn' }), /monotone/)
})

test('says how to get a missing voice', { skip: Boolean(LIBRARY) }, async () => {
  await assert.rejects(studio.voice({ script: 'Hi', out: inHome('b.m4a'), take: 1 }), /studio\.repair/)
})

test('real voices act', { skip: !LIBRARY && 'set AION_TEST_VOICES to the voice library', timeout: 280000 }, async () => {
  fs.mkdirSync(inHome('.aion/libraries'), { recursive: true })
  fs.symlinkSync(path.resolve(LIBRARY), inHome('.aion/libraries/voice'))
  const out = inHome('real.m4a')
  const made = await studio.voice({ script: '[excited] We did it, the rocket is flying! [pause 1.2] [sad] But nobody came to see it. [whisper] Who is there?', out, take: 1 })
  const { lines } = JSON.parse(fs.readFileSync(inHome('real.json'), 'utf8'))
  near(lines[1].start - lines[0].end, 1.2, 0.01)
  near(made.seconds, lines[2].end, 0.1)
  for (const { text, start, end } of lines) assert.ok(end - start < 2.5 + text.length / 4.5, `"${text}" takes ${end - start} s`)
})

test('real Bangla and English voices act together', { skip: !LIBRARY && 'set AION_TEST_VOICES to the voice library', timeout: 280000 }, async () => {
  const out = inHome('both.m4a')
  await studio.voice({ script: '[happy] আমরা পেরেছি! [pause 0.8] [excited] It really works! [voice Aditi] [sad] কিন্তু কেউ দেখতে এলো না।', out, take: 1 })
  const { lines } = JSON.parse(fs.readFileSync(inHome('both.json'), 'utf8'))
  assert.deepEqual(lines.map(({ language, voice: name }) => [language, name]), [['bn', 'Arjun'], ['en', 'Ryan'], ['bn', 'Aditi']])
  near(lines[1].start - lines[0].end, 0.8, 0.01)
})
