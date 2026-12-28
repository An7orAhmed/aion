import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { exists, expand, tilde } from '../../../core/files.js'
import { which } from '../../../core/platform.js'
import { perform, tones } from './acting.js'
import { boardName, boardOf, withNotes } from './board.js'
import { check, health, parts, progress, repair } from './health.js'
import { newPlace } from './library.js'
import { makeFilm, previewFilm } from './make.js'
import { readScript } from './script.js'

const run = promisify(execFile)
const WAIT_MS = 270 * 1000
const MAX_LOOKS = 4
const MAX_WAIT_S = 90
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
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'studio-'))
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

async function voice({ script, out, take }, { run: chat } = {}) {
  const { lines: spoken } = readScript(script)
  out ||= await newPlace(spoken[0].text, 'm4a')
  if (!['m4a', 'mp3', 'wav'].includes(typeOf(out))) throw new Error('"out" must end in .m4a or .mp3 or .wav')
  const plan = out.replace(/\.\w+$/, '.json')
  needNew(out)
  needNew(plan)
  const board = boardOf(boardName(out), { run: chat, opens: spoken.at(-1).scene > 0 })
  let ready = 0
  const onStart = all => board.tell({ step: 'voice', done: false, ask: false, text: 'Speaking', percent: 0, scenes: [], lines: all.map(({ text, tone, voice, scene }) => ({ text, tone, voice, scene })) }, {}, ['film', 'voice', ...all.map((_, i) => `line${i + 1}`)])
  const onClip = (i, clip) => board.tell({ percent: Math.round(++ready / spoken.length * 100) }, { [`line${i + 1}`]: clip })
  const { wav, lift, seconds, lines } = await perform({ script, take, onStart, onClip }).catch(error => board.fail(error))
  return inTemp(async dir => {
    const [raw, ready, times] = [path.join(dir, 'raw.wav'), path.join(dir, `ready.${typeOf(out)}`), path.join(dir, 'times.json')]
    await fsp.writeFile(raw, wav)
    await ffmpeg(['-i', raw, '-af', `volume=${lift.toFixed(1)}dB,alimiter=limit=0.84:level=0`, '-ar', '48000', ...(typeOf(out) === 'wav' ? [] : ['-b:a', '192k']), ready])
    await fsp.writeFile(times, JSON.stringify({ seconds, lines }, null, 2))
    await keep(ready, out)
    await keep(times, plan)
    board.tell({ text: 'How does it sound?', percent: -1, ask: true, lines }, { voice: out })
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
  await board.flush()
  const notes = await board.notes(Math.min(MAX_WAIT_S, Math.max(0, wait)))
  return { feedback: notes, approved: notes.some(({ ok }) => ok), ...(notes.length ? {} : { note: 'Nothing yet' }) }
}

async function video({ out, ...film }, { run: chat } = {}) {
  out ||= await newPlace(path.parse(film.voice).name, 'mp4')
  if (typeOf(out) !== 'mp4') throw new Error('"out" must end in .mp4')
  needNew(out)
  const board = boardOf(boardName(film.voice), { run: chat })
  return inTemp(async dir => {
    const ready = path.join(dir, 'ready.mp4')
    const made = await makeFilm(film, { ready, dir, ffmpeg, board }).catch(error => board.fail(error))
    await keep(ready, out)
    const credits = made['must be credited']
    if (credits) await fsp.writeFile(`${out}.credit.json`, JSON.stringify({ credit: credits.join('\n') }, null, 2))
    board.tell({ step: 'film', done: true, text: 'Ready', ask: false }, { film: out })
    return withNotes(board, { file: tilde(out), ...made })
  })
}

export const tools = { voice, preview, video, tell, feedback, tones, health, check, repair, parts, progress }
