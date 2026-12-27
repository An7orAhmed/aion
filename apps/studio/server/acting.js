import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exists } from '../../../core/files.js'
import { readWav, writeWav } from '../../../core/wav.js'
import { DIR, ENGINES, isReady, placeOf, pythonOf, start } from './engines.js'
import { TONES, VOICES, pitchOf, readScript, styleOf } from './script.js'
import { joinClips, liftOf } from './sound.js'

const CLIPS_DIR = path.join(DIR, 'clips')
const KEEP_CLIPS_MS = 30 * 24 * 3600 * 1000
const ENGINE_VERSION = 6
const TRIES = 4
const LOOK_MS = 1000
const ACT_MS = 265 * 1000

async function dropOldClips() {
  const names = await fsp.readdir(CLIPS_DIR)
  await Promise.all(names.map(async name => {
    const file = path.join(CLIPS_DIR, name)
    const stat = await fsp.stat(file).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > KEEP_CLIPS_MS) await fsp.rm(file, { force: true })
  }))
}

async function watchClips(jobs, onClip) {
  for (const job of jobs.filter(({ isTold }) => !isTold)) {
    if (!exists(job.out)) continue
    job.isTold = true
    await fsp.link(job.out, job.clip).catch(error => {
      if (error.code !== 'EEXIST') throw error
    })
    onClip(job.clip)
  }
}

async function makeClips(language, lines, until, tries, onClip) {
  const engine = ENGINES[language]
  const missing = [...new Map(lines.filter(({ clip }) => !exists(clip)).map(line => [line.clip, line])).values()]
  if (!missing.length) return
  const work = await fsp.mkdtemp(path.join(CLIPS_DIR, 'new-'))
  try {
    const jobs = missing.map((line, i) => ({ ...line, out: path.join(work, `${i}.wav`) }))
    const models = Object.fromEntries(Object.entries(engine.models).map(([key, { folder }]) => [key, placeOf(folder)]))
    const script = fileURLToPath(new URL(`../engine/${engine.script}`, import.meta.url))
    const looking = setInterval(() => watchClips(jobs, onClip).catch(() => {}), LOOK_MS)
    try {
      await start(pythonOf(engine), ['-I', script], { until, offline: true, input: JSON.stringify({ ...models, tries, lines: jobs.map(({ text, style, voice, seed, pitch, clip, out }) => ({ text, style, voice, seed, pitch, tried: clip.replace(/\.wav$/, '.try'), out })) }) })
    } finally {
      clearInterval(looking)
      for (const { out, clip, isTold } of jobs) {
        if (!exists(out)) continue
        await fsp.rename(out, clip)
        if (!isTold) onClip(clip)
      }
    }
  } finally {
    await fsp.rm(work, { recursive: true, force: true })
  }
}

export async function perform({ script, take = 1, isFresh = false, wait = ACT_MS, onStart = () => {}, onClip = () => {} }) {
  if (!(Number.isInteger(take) && take >= 1 && take <= 1000)) throw new Error('"take" is 1 to 1000')
  const salt = isFresh ? crypto.randomUUID() : ''
  const lines = readScript(script).lines.map(line => {
    const style = styleOf(line)
    const revisions = Object.values(ENGINES[line.language].models).map(({ revision }) => revision)
    const key = crypto.createHash('sha256').update(JSON.stringify([ENGINE_VERSION, revisions, line.voice, style, line.text, take, salt])).digest('hex').slice(0, 32)
    return { ...line, style, pitch: pitchOf(line), seed: take, clip: path.join(CLIPS_DIR, `${key}.wav`) }
  })
  const languages = [...new Set(lines.map(({ language }) => language))]
  for (const language of languages) if (!await isReady(language)) throw new Error(`The ${ENGINES[language].name} voice is not ready. See studio.health, then studio.repair`)
  await fsp.mkdir(CLIPS_DIR, { recursive: true })
  const tell = clip => lines.forEach((line, i) => line.clip === clip && onClip(i, clip))
  onStart(lines)
  lines.forEach(({ clip }, i) => exists(clip) && onClip(i, clip))
  const until = Date.now() + wait
  for (const language of languages) await makeClips(language, lines.filter(line => line.language === language), until, isFresh ? 1 : TRIES, tell)
  const { samples, rate, times } = joinClips(await Promise.all(lines.map(async ({ clip, before, voice, text, tone, scene }) => ({ ...readWav(await fsp.readFile(clip)), before, voice, text, tone, scene }))))
  if (isFresh) await Promise.all(lines.map(({ clip }) => fsp.rm(clip, { force: true })))
  await dropOldClips().catch(() => {})
  return { wav: writeWav(samples, rate), lift: liftOf(samples), seconds: samples.length / rate, lines: lines.map(({ text, tone, voice, language, scene }, i) => ({ text, tone, voice, language, scene, ...times[i] })) }
}

export async function tones() {
  const ready = await Promise.all(Object.keys(ENGINES).map(async language => await isReady(language) && ENGINES[language].name))
  return { tones: Object.keys(TONES), 'own tone': 'Any words, like [tired and proud]', voices: VOICES, ready: ready.filter(Boolean) }
}
