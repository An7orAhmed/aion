import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { exists, expand, tilde } from '../../../core/files.js'
import { tempDir } from '../../../core/output.js'
import { which } from '../../../core/platform.js'
import { recordings, SAMPLES_DIR, samplePrefix } from '../../myvoice/server/store.js'
import { sameName } from '../../myvoice/shared/voices.js'
import { linesOf, listVoices, perform, tones } from './acting.js'
import { boardName, boardOf, boardPictures, finishBoard, forgetBoard, withNotes } from './board.js'
import { cast } from './cast.js'
import { cleanWork, draftsDir, whileMaking } from './clean.js'
import { check, health, parts, progress, repair } from './health.js'
import { listWorks, newPlace } from './library.js'
import { filmGuide, planFilm, rememberLook } from './film.js'
import { keepThing, savedThings } from './library3d.js'
import { drawWorld, makeFilm, previewFilm, sheetFilm } from './make.js'
import { guide as worldGuide } from '../shared/world/spec.js'

const run = promisify(execFile)
const WAIT_MS = 270 * 1000
const MAX_LOOKS = 4
const MAX_WAIT_S = 90
const MAX_TIMES = 12
const MAX_SILENT_S = 60
const DRAWS = ['jpg', 'jpeg', 'mp4']
const SAMPLES = {
  own: { bn: '[neutral] এটা আমার গলা, কিন্তু কথাগুলো বলছে কম্পিউটার।\n[excited] শুনতে কেমন লাগছে?', en: '[neutral] And this is me, speaking English.' },
  ai: { bn: '[neutral] কেমন আছো? তোমার গল্পটা আমি বলতে পারি।\n[happy] চলো, এখনই শুরু করি!', en: '[neutral] Hi there, I can tell your story.\n[happy] Come on, let us start right now!' }
}
const typeOf = file => path.extname(file).slice(1).toLowerCase()

async function ffmpeg(args) {
  const bin = await which('ffmpeg')
  if (!bin) throw new Error('ffmpeg is missing. Repair it with studio.repair part=ffmpeg')
  await run(bin, ['-v', 'error', '-nostdin', '-y', ...args], { timeout: WAIT_MS, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 }).catch(error => {
    throw new Error(error.killed ? 'This takes longer than 4 minutes, make it shorter' : `The file could not be made: ${(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200)}`)
  })
}

function needNew(file) {
  if (exists(file)) throw new Error(`${tilde(file)} is there already, give another name`)
}

async function inTemp(work) {
  const dir = await tempDir('studio')
  try {
    return await work(dir)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

async function keep(file, out) {
  await fsp.mkdir(path.dirname(out), { recursive: true })
  await fsp.copyFile(file, out, fsp.constants.COPYFILE_EXCL)
}

async function master({ wav, lift }, dir, ready) {
  const raw = path.join(dir, 'raw.wav')
  await fsp.writeFile(raw, wav)
  await ffmpeg(['-i', raw, '-af', `volume=${lift.toFixed(1)}dB,alimiter=limit=0.84:level=0`, '-ar', '48000', ...(typeOf(ready) === 'wav' ? [] : ['-b:a', '192k']), ready])
}

async function makeSample({ voice: wanted, take }) {
  const voices = await listVoices()
  const found = voices.find(({ name }) => sameName(name, wanted))
  if (!found) throw new Error(`No voice "${wanted}". Use ${voices.map(({ name }) => name).join(', ')}`)
  const { id, name, kind, languages } = found
  if (!found.ready) throw new Error(found.problem || `The voice ${name} is not recorded yet`)
  const script = `[voice ${name}] ${languages.map(language => SAMPLES[kind][language]).join('\n')}`
  const mark = kind === 'own' ? (await recordings(id)).mark : ''
  const file = path.join(SAMPLES_DIR, `${samplePrefix(id)}${crypto.createHash('sha256').update(JSON.stringify([script, take, mark])).digest('hex').slice(0, 24)}.m4a`)
  if (!exists(file)) {
    const made = await perform({ script, take })
    await inTemp(async dir => {
      const ready = path.join(dir, 'ready.m4a')
      await master(made, dir, ready)
      await fsp.mkdir(SAMPLES_DIR, { recursive: true })
      await fsp.copyFile(ready, `${file}.part`)
      await fsp.rename(`${file}.part`, file)
    })
    await dropSamples(id, file)
  }
  return { voice: name, file: tilde(file) }
}

async function dropSamples(id, kept) {
  const old = (await fsp.readdir(SAMPLES_DIR)).filter(name => name.startsWith(samplePrefix(id)) && name !== path.basename(kept))
  await Promise.all(old.map(name => fsp.rm(path.join(SAMPLES_DIR, name), { force: true })))
}

let sampling = Promise.resolve()
const sample = input => (sampling = sampling.catch(() => {}).then(() => makeSample(input)))
const voices = async () => ({ voices: await listVoices() })

async function voice({ script, out, take }, { run: chat } = {}) {
  const spoken = await linesOf(script)
  out ||= await newPlace(spoken[0].text, 'm4a')
  if (!['m4a', 'mp3', 'wav'].includes(typeOf(out))) throw new Error('"out" must end in .m4a or .mp3 or .wav')
  const plan = out.replace(/\.\w+$/, '.json')
  needNew(out)
  needNew(plan)
  const board = boardOf(boardName(out), { run: chat, opens: spoken.at(-1).scene > 0 })
  let ready = 0
  let lastInfo = null
  const onStart = all => {
    lastInfo = { active: true, voices: [...new Set(all.map(({ voice }) => voice))], total: all.length, done: 0, updatedAt: Date.now() }
    board.tell({ step: 'voice', done: false, ask: false, text: 'Speaking', percent: 0, spoken: 0, scenes: [], lines: all.map(({ text, tone, voice, scene }) => ({ text, tone, voice, scene })), info: lastInfo }, {}, ['film', 'voice', ...all.map((_, i) => `line${i + 1}`)])
  }
  const onClip = (i, clip) => {
    ready++
    lastInfo = { ...lastInfo, done: ready, updatedAt: Date.now() }
    board.tell({ spoken: ready, percent: Math.round(ready / spoken.length * 100), info: lastInfo }, { [`line${i + 1}`]: clip })
  }
  const onProgress = info => {
    lastInfo = { ...lastInfo, ...info, done: ready, total: spoken.length }
    board.tell({ info: lastInfo })
  }
  const { wav, lift, seconds, lines } = await perform({ script, take, onStart, onClip, onProgress }).catch(error => board.fail(error))
  return inTemp(async dir => {
    const [ready, times] = [path.join(dir, `ready.${typeOf(out)}`), path.join(dir, 'times.json')]
    await master({ wav, lift }, dir, ready)
    await fsp.writeFile(times, JSON.stringify({ seconds, lines }, null, 2))
    await keep(ready, out)
    await keep(times, plan)
    lastInfo = { ...lastInfo, active: false, done: lines.length, total: lines.length, passes: null, left: 0, eta: 0, updatedAt: Date.now() }
    board.tell({ text: 'How does it sound?', percent: -1, ask: true, lines, info: lastInfo }, { voice: out })
    return withNotes(board, { file: tilde(out), times: tilde(plan), seconds: Math.round(seconds * 10) / 10, lines: lines.length, note: 'Made by a machine, let the user listen. Another "take" gives another performance' })
  })
}

async function preview(film, { run: chat } = {}) {
  const board = boardOf(boardName(film.voice), { run: chat })
  return inTemp(async dir => {
    const made = await previewFilm(film, { dir, ffmpeg, board }).catch(error => board.fail(error))
    return withNotes(board, { ...made, note: 'The user sees one picture of every scene. Ask with studio.feedback before the full video' })
  })
}

async function tell({ name, text, pictures = [] }, { run: chat } = {}) {
  if (pictures.length > MAX_LOOKS) throw new Error(`Up to ${MAX_LOOKS} pictures`)
  const board = boardOf(name, { run: chat })
  board.tell({ step: board.state.step || 'plan', done: false, text, percent: -1, ...(pictures.length ? { looks: pictures.length, at: 0 } : {}) }, Object.fromEntries(pictures.map((file, i) => [`look${i + 1}`, expand(String(file))])))
  return withNotes(board, { shown: text })
}

async function feedback({ name, wait }, { run: chat } = {}) {
  const board = boardOf(name, { run: chat })
  if (!await board.isOpen()) return { feedback: [], approved: false, note: 'No window is open for this video. It closes when the video is ready, then ask in the chat' }
  await board.flush()
  const seconds = Math.min(MAX_WAIT_S, Math.max(0, wait))
  if (seconds) await board.waitUntil(Date.now() + seconds * 1000)
  const notes = await board.notes(seconds).finally(() => seconds && board.waitUntil(0))
  return { feedback: notes, approved: notes.some(({ ok }) => ok), ...(notes.length ? {} : { note: 'Nothing yet' }) }
}

async function video({ out, ...film }, { run: chat } = {}) {
  out ||= await newPlace(path.parse(film.voice).name, 'mp4')
  if (typeOf(out) !== 'mp4') throw new Error('"out" must end in .mp4')
  needNew(out)
  const board = boardOf(boardName(film.voice), { run: chat })
  return inTemp(async dir => {
    const ready = path.join(dir, 'ready.mp4')
    const made = await makeFilm(film, { name: boardName(out), ready, dir, ffmpeg, board }).catch(error => board.fail(error))
    await keep(ready, out)
    const credits = made['must be credited']
    if (credits) await fsp.writeFile(`${out}.credit.json`, JSON.stringify({ credit: credits.join('\n') }, null, 2))
    return finishBoard(boardName(film.voice), board, { file: tilde(out), ...made })
  })
}

const guide = async ({ about }) => about === '3d' ? { guide: worldGuide(), 'own things kept with studio.keep3d': await savedThings() } : { guide: filmGuide() }
const keep3d = input => keepThing(input)

async function film({ film: given, out, size, draft }, { run: chat } = {}) {
  const name = boardName(out)
  const type = typeOf(out)
  if (!draft && type !== 'mp4') throw new Error('"out" must end in .mp4')
  if (!draft) needNew(out)
  const planned = await planFilm(given, { name, size, isDraft: draft })
  const extra = { seconds: Math.round(planned.seconds * 10) / 10, ...(planned.notes.length ? { notes: planned.notes } : {}) }
  const board = boardOf(name, { run: chat })
  return inTemp(async dir => {
    if (draft) {
      const [ready, sheet] = [path.join(dir, 'ready.jpg'), path.join(draftsDir(), `${name}.jpg`)]
      const made = await sheetFilm(planned.film, { dir, ffmpeg, out: ready })
      await fsp.mkdir(draftsDir(), { recursive: true })
      await fsp.copyFile(ready, sheet)
      board.tell({ step: 'plan', done: false, text: 'Draft of all scenes', percent: -1, looks: 1, at: 0 }, { look1: sheet })
      return withNotes(board, { sheet: tilde(sheet), ...made, ...extra })
    }
    const ready = path.join(dir, 'ready.mp4')
    const made = await makeFilm(planned.film, { name, ready, dir, ffmpeg, board }).catch(error => board.fail(error))
    await keep(ready, out)
    const credits = made['must be credited']
    if (credits) await fsp.writeFile(`${out}.credit.json`, JSON.stringify({ credit: credits.join('\n') }, null, 2))
    await rememberLook(given, name)
    return finishBoard(name, board, { file: tilde(out), ...made, ...extra })
  })
}

async function draw3d({ world, seconds, times, size, out }) {
  const type = typeOf(out)
  if (!DRAWS.includes(type)) throw new Error('"out" must end in .jpg for pictures or .mp4 for a video without sound')
  if (!(seconds > 0 && seconds <= MAX_SILENT_S)) throw new Error(`"seconds" must be up to ${MAX_SILENT_S}`)
  const isFilm = type === 'mp4'
  const marks = times?.length ? times.map(Number) : [0.12, 0.37, 0.62, 0.87].map(part => Math.round(part * seconds * 100) / 100)
  if (!isFilm && (marks.length > MAX_TIMES || marks.some(time => !(time >= 0 && time <= seconds)))) throw new Error(`"times" is a list of up to ${MAX_TIMES} seconds from 0 to ${seconds}`)
  if (isFilm) needNew(out)
  return inTemp(async dir => {
    const ready = path.join(dir, `ready.${type}`)
    const made = await drawWorld({ world, seconds, times: isFilm ? null : marks, out: ready, size }, { dir, ffmpeg })
    await fsp.mkdir(path.dirname(out), { recursive: true })
    await fsp.copyFile(ready, out)
    return { file: tilde(out), ...made }
  })
}

const clean = ({ name, look }) => cleanWork(name, { look, pictures: () => boardPictures(name), forget: () => forgetBoard(name) })
const busy = work => (input, context) => whileMaking([input.out, input.voice].filter(file => typeof file === 'string').map(boardName), () => work(input, context))

export const tools = { works: listWorks, guide, film: busy(film), draw3d, keep3d, voices, sample, cast, voice: busy(voice), preview: busy(preview), video: busy(video), clean, tell, feedback, tones, health, check, repair, parts, progress }
