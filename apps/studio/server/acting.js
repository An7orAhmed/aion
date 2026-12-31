import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { exists } from '../../../core/files.js'
import { readWav, writeWav } from '../../../core/wav.js'
import { which } from '../../../core/platform.js'
import { speechFile } from '../../voice/server/models.js'
import { allVoices, recordings } from '../../myvoice/server/store.js'
import { AI_VOICES } from '../../myvoice/shared/voices.js'
import { DIR, ENGINES, isReady, placeOf, pythonOf, start } from './engines.js'
import { TONES, pitchOf, readScript, styleOf } from './script.js'
import { joinClips, liftOf } from './sound.js'

const CLIPS_DIR = path.join(DIR, 'clips')
const KEEP_CLIPS_MS = 30 * 24 * 3600 * 1000
const ENGINE_VERSION = 6
const TRIES = 4
const OWN_TRIES = 10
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

export function tryProgress(jobs, tries) {
  const pending = jobs.filter(({ isTold }) => !isTold)
  if (!pending.length || tries <= 1) return null
  const passes = Array.from({ length: tries }, (_, turn) => ({
    pass: turn + 1,
    done: pending.filter(({ clip }) => exists(`${clip.replace(/\.wav$/, '.try')}${turn}.wav`)).length,
    total: pending.length
  }))
  const doneTries = passes.reduce((sum, { done }) => sum + done, 0)
  return { remaining: pending.length, passes, doneTries, totalTries: pending.length * tries }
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

const refsOf = ({ tone, language }, tones) => (language === 'en' && tone === 'neutral' && tones.english) || (Object.hasOwn(tones, tone) ? tones[tone] : tones.neutral)

const EARS = { bn: ['best', 'small'], en: ['best', 'small', 'base'] }

async function earsOf() {
  const bin = await which('whisper-cli')
  const modelOf = names => names.map(speechFile).find(exists)
  return bin ? Object.fromEntries(Object.entries(EARS).map(([language, names]) => [language, modelOf(names)]).filter(([, model]) => model).map(([language, model]) => [language, { bin, model }])) : {}
}

async function makeClips(id, lines, until, tries, onClip, onProgress = () => {}) {
  const engine = ENGINES[id]
  const missing = [...new Map(lines.filter(({ clip }) => !exists(clip)).map(line => [line.clip, line])).values()]
  if (!missing.length) return
  const work = await fsp.mkdtemp(path.join(CLIPS_DIR, 'new-'))
  try {
    const jobs = missing.map((line, i) => ({ ...line, out: path.join(work, `${i}.wav`) }))
    const voices = [...new Set(lines.map(({ voice }) => voice))]
    const useTries = id === 'bn' && tries > 1
    const measure = () => {
      const done = jobs.filter(({ isTold }) => isTold).length
      const tp = useTries ? tryProgress(jobs, tries) : null
      const completed = useTries ? done * tries + (tp ? tp.doneTries : 0) : done
      const total = useTries ? jobs.length * tries : jobs.length
      return { completed, left: Math.max(0, total - completed), passes: tp?.passes || null }
    }
    const startedAt = Date.now()
    const startUnits = measure().completed
    let lastUnits = startUnits
    let lastAt = startedAt
    let sentKey = ''
    const report = active => {
      const { completed, left, passes } = measure()
      if (completed > lastUnits) {
        lastUnits = completed
        lastAt = Date.now()
      }
      const gained = completed - startUnits
      const elapsedS = (Date.now() - startedAt) / 1000
      const rate = gained >= 2 && elapsedS >= 5 ? Math.round(gained / (elapsedS / 60) * 10) / 10 : null
      const eta = rate && left > 0 ? Math.round(left / (rate / 60)) : null
      const key = `${active}:${completed}:${left}:${rate}:${eta}`
      if (key === sentKey) return
      sentKey = key
      onProgress({ active, engine: engine.name, voices, passes, left, rate, eta, updatedAt: lastAt })
    }
    const models = Object.fromEntries(Object.entries(engine.models).map(([key, { folder }]) => [key, placeOf(folder)]))
    const script = fileURLToPath(new URL(`../engine/${engine.script}`, import.meta.url))
    report(true)
    const looking = setInterval(() => watchClips(jobs, onClip).then(() => report(true)).catch(() => {}), LOOK_MS)
    try {
      await start(pythonOf(engine), ['-I', script], { until, offline: true, input: JSON.stringify({ ...models, tries, ...(id === 'me' ? { ears: await earsOf() } : {}), lines: jobs.map(({ text, language, style, voice, refs, home, seed, pitch, clip, out }) => ({ text, language, style, voice, refs, home, seed, pitch, tried: clip.replace(/\.wav$/, '.try'), out })) }) })
    } finally {
      clearInterval(looking)
      for (const { out, clip, isTold } of jobs) {
        if (!exists(out)) continue
        await fsp.rename(out, clip)
        if (!isTold) onClip(clip)
      }
      report(false)
    }
  } finally {
    await fsp.rm(work, { recursive: true, force: true })
  }
}

export async function linesOf(script) {
  const own = await allVoices()
  return readScript(script, own.map(({ name }) => name)).lines
}

async function ownOf(lines) {
  const wanted = new Set(lines.filter(({ engine }) => engine === 'me').map(({ voice }) => voice))
  if (!wanted.size) return {}
  const own = (await allVoices()).filter(({ name }) => wanted.has(name))
  return Object.fromEntries(await Promise.all(own.map(async ({ id, name }) => {
    const recorded = await recordings(id)
    if (!recorded) throw new Error(`The voice ${name} is not recorded yet. Open the recorder with myvoice.open voice="${name}", the user reads the lines there`)
    return [name, recorded]
  })))
}

export async function perform({ script, take = 1, isFresh = false, wait = ACT_MS, onStart = () => {}, onClip = () => {}, onProgress = () => {} }) {
  if (!(Number.isInteger(take) && take >= 1 && take <= 1000)) throw new Error('"take" is 1 to 1000')
  const salt = isFresh ? crypto.randomUUID() : ''
  const read = await linesOf(script)
  const recorded = await ownOf(read)
  const lines = read.map(line => {
    const own = line.engine === 'me' ? recorded[line.voice] : null
    const style = styleOf(line)
    const revisions = Object.values(ENGINES[line.engine].models).map(({ revision }) => revision)
    const key = crypto.createHash('sha256').update(JSON.stringify([ENGINE_VERSION, revisions, line.voice, style, line.text, take, salt, ...(own ? [own.mark, line.language] : [])])).digest('hex').slice(0, 32)
    return { ...line, style, ...(own ? { refs: refsOf(line, own.tones), home: (line.language === 'en' && own.tones.english) || own.tones.neutral } : {}), pitch: pitchOf(line), seed: take, clip: path.join(CLIPS_DIR, `${key}.wav`) }
  })
  const engines = [...new Set(lines.map(({ engine }) => engine))]
  for (const id of engines) if (!await isReady(id)) throw new Error(`The ${ENGINES[id].name} voice is not ready. See studio.health, then studio.repair`)
  await fsp.mkdir(CLIPS_DIR, { recursive: true })
  const tell = clip => lines.forEach((line, i) => line.clip === clip && onClip(i, clip))
  onStart(lines)
  lines.forEach(({ clip }, i) => exists(clip) && onClip(i, clip))
  const until = Date.now() + wait
  for (const id of engines) await makeClips(id, lines.filter(({ engine }) => engine === id), until, isFresh ? 1 : id === 'me' ? OWN_TRIES : TRIES, tell, onProgress)
  const { samples, rate, times } = joinClips(await Promise.all(lines.map(async ({ clip, before, voice, text, tone, scene }) => ({ ...readWav(await fsp.readFile(clip)), before, voice, text, tone, scene }))))
  if (isFresh) await Promise.all(lines.map(({ clip }) => fsp.rm(clip, { force: true })))
  await dropOldClips().catch(() => {})
  return { wav: writeWav(samples, rate), lift: liftOf(samples), seconds: samples.length / rate, lines: lines.map(({ text, tone, voice, language, scene }, i) => ({ text, tone, voice, language, scene, ...times[i] })) }
}

export async function listVoices() {
  const [own, me, ...builtIn] = await Promise.all([allVoices(), isReady('me'), isReady('bn'), isReady('en')])
  const ready = { bn: builtIn[0], en: builtIn[1] }
  return [
    ...own.map(({ id, name, ready: isRecorded, done, lines }) => ({ id, name, kind: 'own', languages: ['bn', 'en'], ready: isRecorded && me, done, lines, ...(isRecorded && !me ? { problem: 'own-model is missing, see studio.repair' } : {}) })),
    ...AI_VOICES.map(({ name, language, who }) => ({ id: name.toLowerCase(), name, kind: 'ai', who, languages: [language], ready: ready[language], ...(ready[language] ? {} : { problem: `${ENGINES[language].name} voice is missing, see studio.health` }) }))
  ]
}

export async function tones() {
  const voices = await listVoices()
  const names = wanted => voices.filter(wanted).map(({ name }) => name)
  return { tones: Object.keys(TONES), 'own tone': 'Any words, like [tired and proud]', voices: { bn: names(({ kind, languages }) => kind === 'ai' && languages[0] === 'bn'), en: names(({ kind, languages }) => kind === 'ai' && languages[0] === 'en'), own: names(({ kind, ready }) => kind === 'own' && ready) }, 'not ready': names(({ ready }) => !ready) }
}
