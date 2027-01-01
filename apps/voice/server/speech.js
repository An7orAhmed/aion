import fsp from 'node:fs/promises'
import path from 'node:path'
import { readWav, writeWav } from '../../../core/wav.js'
import { hasModel, speechFile } from './models.js'
import { inTemp, runProgram } from './programs.js'
import { hearBangla } from './tiny.js'

const SPEECH_RATE = 16000
const PART_SECONDS = 15
const SHORTEST_CUT = 5
const FRAME_SECONDS = 0.03
const PAUSE_FRAMES = 10
const FAINTEST = 0.0003
const FLAT = 2
const VOICE_HERTZ = [250, 1000]
const SURE_ENGLISH = 0.6
const FOUND = /auto-detected language: ([a-z]+) \(p = ([\d.]+)\)/
const NEW_LINE = 10
const isInsideLetter = byte => byte >= 0x80 && byte < 0xc0

function loudnessOf(samples, rate) {
  const size = Math.max(1, Math.round(rate * FRAME_SECONDS))
  return Array.from({ length: Math.ceil(samples.length / size) }, (_, frame) => {
    const part = samples.subarray(frame * size, (frame + 1) * size)
    return Math.sqrt(part.reduce((sum, value) => sum + value * value, 0) / part.length)
  })
}

function pass(samples, rate, hertz, isHigh) {
  const turn = 2 * Math.PI * hertz / rate
  const [cos, width] = [Math.cos(turn), Math.sin(turn) * Math.SQRT1_2]
  const side = (isHigh ? 1 + cos : 1 - cos) / 2 / (1 + width)
  const middle = isHigh ? -2 * side : 2 * side
  const [last, older] = [2 * cos / (1 + width), (width - 1) / (1 + width)]
  let [x1, x2, y1, y2] = [0, 0, 0, 0]
  return samples.map(x => {
    const y = side * (x + x2) + middle * x1 + last * y1 + older * y2
    ;[x2, x1, y2, y1] = [x1, x, y1, y]
    return y
  })
}

const voiceBand = (samples, rate) => pass(pass(samples, rate, VOICE_HERTZ[0], true), rate, VOICE_HERTZ[1], false)

export function hasSpeech(samples, rate) {
  if (!samples.length) return false
  const levels = loudnessOf(voiceBand(samples, rate), rate).sort((a, b) => a - b)
  const at = share => levels[Math.floor(share * (levels.length - 1))]
  return at(0.95) > FAINTEST && at(0.95) > at(0.1) * FLAT
}

export function cutAtPauses(samples, rate, most = PART_SECONDS) {
  const levels = loudnessOf(samples, rate)
  const size = Math.max(1, Math.round(rate * FRAME_SECONDS))
  const [shortest, longest] = [SHORTEST_CUT, most].map(seconds => Math.floor(seconds / FRAME_SECONDS))
  const cuts = [0]
  while (levels.length - cuts.at(-1) > longest) {
    const from = cuts.at(-1)
    let best = { at: from + longest, level: Infinity }
    for (let at = from + shortest; at + PAUSE_FRAMES <= from + longest; at++) {
      const level = levels.slice(at, at + PAUSE_FRAMES).reduce((sum, value) => sum + value, 0)
      if (level <= best.level) best = { at: at + PAUSE_FRAMES / 2, level }
    }
    cuts.push(best.at)
  }
  return cuts.map((at, i) => ({ from: at * size, to: Math.min(samples.length, (cuts[i + 1] ?? levels.length) * size) }))
}

export function decodeLines(bytes) {
  const kept = []
  bytes.forEach((byte, i) => {
    if (byte !== NEW_LINE) kept.push(byte)
    else if (!isInsideLetter(bytes[i + 1])) kept.push(32)
  })
  return Buffer.from(kept).toString('utf8').replaceAll('\ufffd', '')
}

export const tidy = text => text
  .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*/g, ' ')
  .replace(/(^|\s)\p{M}+/gu, '$1')
  .replace(/(^|\s)(?:u+h+m*|u+m+|e+r+m+|h+m+)[,.]?(?=\s|$)/gi, '$1')
  .replace(/\s+/g, ' ')
  .replace(/(^|\s)(\S+(?:\s\S+){0,5}?)(?:\s\2){2,}(?=\s|$)/gu, '$1$2')
  .trim()

async function writeParts(dir, samples, rate, parts) {
  return Promise.all(parts.map(async ({ from, to }, i) => {
    const file = path.join(dir, `part${i}.wav`)
    await fsp.writeFile(file, writeWav(samples.subarray(from, to), rate))
    return file
  }))
}

async function transcribe(files, model, language, prompt) {
  await runProgram('whisper-cli', ['-m', speechFile(model), '-l', language, '-np', '-nt', '-otxt', ...(prompt ? ['--prompt', prompt] : []), ...files.flatMap(file => ['-f', file])])
  return Promise.all(files.map(async file => tidy(decodeLines(await fsp.readFile(`${file}.txt`)))))
}

export const glance = (wav, prompt) => inTemp(async dir => {
  const file = path.join(dir, 'glance.wav')
  await fsp.writeFile(file, wav)
  return (await transcribe([file], 'base', 'en', prompt))[0]
})

async function languageOf(file) {
  if (!hasModel('base')) return 'en'
  const { stdout, stderr } = await runProgram('whisper-cli', ['-m', speechFile('base'), '-f', file, '-l', 'auto', '-dl'])
  const [, language, chance] = FOUND.exec(stdout + stderr) || []
  return language === 'en' && Number(chance) >= SURE_ENGLISH ? 'en' : 'bn'
}

export const findLanguage = samples => inTemp(async dir => {
  const [file] = await writeParts(dir, samples, SPEECH_RATE, [{ from: 0, to: samples.length }])
  return languageOf(file)
})

export async function hear(sound, { language = 'auto' } = {}) {
  const { samples, rate } = readWav(sound)
  if (!hasSpeech(samples, rate)) return { language: null, text: '', parts: [] }
  return inTemp(async dir => {
    const cuts = cutAtPauses(samples, rate)
    const files = await writeParts(dir, samples, rate, cuts)
    const spoken = language === 'auto' ? await languageOf(files[0]) : language
    const model = spoken === 'bn' ? 'bangla' : 'best'
    const texts = model === 'bangla' ? (await hearBangla(cuts.map(({ from, to }) => samples.slice(from, to)), rate)).map(tidy) : await transcribe(files, model, spoken)
    const parts = cuts.map(({ from, to }, i) => ({ from: from / rate, to: to / rate, text: texts[i] })).filter(({ text }) => text)
    return { language: spoken, model, text: tidy(parts.map(({ text }) => text).join(' ')), parts }
  })
}
