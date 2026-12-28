import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { LIBRARY_DIR } from '../../../core/data.js'
import { DATA_DIR, atomicWrite, exists, httpError } from '../../../core/files.js'
import { readWav } from '../../../core/wav.js'
import { LINES, lineOf } from '../shared/lines.js'
import { FIRST, readName, sameName } from '../shared/voices.js'
import { judge } from './judge.js'

const DIR = path.join(DATA_DIR, 'myvoice')
const MORE_DIR = path.join(DIR, 'more')
const LIST = path.join(DIR, 'voices.json')
export const SAMPLES_DIR = path.join(LIBRARY_DIR, 'voice', 'samples')
const MAX_VOICES = 20
const OWN = LINES[0].id
const NEEDED = LINES.filter(({ part }) => part === 'neutral').map(({ id }) => id)
const dirOf = voice => voice === FIRST.id ? DIR : path.join(MORE_DIR, voice)
const takesFile = voice => path.join(dirOf(voice), 'takes.json')
const fileOf = (voice, line) => path.join(dirOf(voice), `${line}.wav`)
let writing = Promise.resolve()

const inTurn = work => (writing = writing.catch(() => {}).then(work))

const readJson = (file, usual) => fsp.readFile(file, 'utf8').then(JSON.parse, error => {
  if (error.code === 'ENOENT') return usual
  throw error
})
const readTakes = voice => readJson(takesFile(voice), {})
const readMore = () => readJson(LIST, [])
const readAll = async () => [FIRST, ...await readMore()]

async function writeMore(list) {
  await fsp.mkdir(DIR, { recursive: true, mode: 0o700 })
  await atomicWrite(LIST, JSON.stringify(list))
}

async function needVoice(id = FIRST.id) {
  const voice = (await readAll()).find(item => item.id === id)
  if (!voice) throw httpError(404, 'This voice is gone')
  return voice
}

export async function voiceNamed(name) {
  const all = await readAll()
  const voice = all.find(item => sameName(item.name, String(name)))
  if (!voice) throw httpError(404, `No own voice "${name}". There is ${all.map(item => item.name).join(', ')}`)
  return voice
}

function needLine(id) {
  const line = lineOf(id)
  if (!line) throw httpError(404, `No line ${id}`)
  return line
}

const isReady = takes => Boolean(takes[OWN]) && NEEDED.every(id => takes[id])

export async function voiceState(id) {
  const voice = await needVoice(id)
  const takes = await readTakes(voice.id)
  return { id: voice.id, name: voice.name, ready: isReady(takes), done: Object.keys(takes).length, lines: LINES.length, seconds: Math.round(Object.values(takes).reduce((sum, { seconds }) => sum + seconds, 0)), takes }
}

export const allVoices = async () => Promise.all((await readAll()).map(async ({ id }) => {
  const { takes, ...voice } = await voiceState(id)
  return voice
}))

const nameFrom = (value, taken) => {
  try {
    return readName(value, taken)
  } catch (error) {
    throw httpError(400, error.message)
  }
}

export const addVoice = name => inTurn(async () => {
  const more = await readMore()
  if (more.length + 1 >= MAX_VOICES) throw httpError(409, `Up to ${MAX_VOICES} own voices`)
  const voice = { id: crypto.randomBytes(5).toString('hex'), name: nameFrom(name, more) }
  await writeMore([...more, voice])
  return voice
})

export const renameVoice = (id, name) => inTurn(async () => {
  if (id === FIRST.id) throw httpError(409, `The voice ${FIRST.name} keeps its name`)
  await needVoice(id)
  const more = await readMore()
  const voice = { id, name: nameFrom(name, more.filter(item => item.id !== id)) }
  await writeMore(more.map(item => item.id === id ? voice : item))
  return voice
})

function soundOf(data) {
  try {
    return readWav(data)
  } catch (error) {
    throw httpError(400, error.message)
  }
}

export function saveTake(id, data, voice = FIRST.id) {
  return inTurn(async () => {
    const line = needLine(id)
    await needVoice(voice)
    const takes = await readTakes(voice)
    if (id !== OWN && !takes[OWN]) throw httpError(409, 'Read the first line first, it says that this is your own voice')
    const { seconds, problem, warning } = judge(soundOf(data), line.seconds)
    if (problem) return { saved: false, seconds, problem }
    const file = fileOf(voice, id)
    await fsp.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
    await fsp.writeFile(`${file}.part`, data, { mode: 0o600 })
    await fsp.rename(`${file}.part`, file)
    takes[id] = { seconds, warning, at: Date.now(), mark: crypto.createHash('sha256').update(data).digest('hex').slice(0, 16) }
    await atomicWrite(takesFile(voice), JSON.stringify(takes))
    return { saved: true, seconds, warning }
  })
}

export async function takeOf(id, voice = FIRST.id) {
  needLine(id)
  await needVoice(voice)
  return fsp.readFile(fileOf(voice, id)).catch(() => {
    throw httpError(404, 'Not recorded yet')
  })
}

export const samplePrefix = id => `${id}-`

async function removeSamples(id) {
  const names = await fsp.readdir(SAMPLES_DIR).catch(() => [])
  await Promise.all(names.filter(name => name.startsWith(samplePrefix(id))).map(name => fsp.rm(path.join(SAMPLES_DIR, name), { force: true })))
}

export const removeVoice = (id = FIRST.id) => inTurn(async () => {
  await needVoice(id)
  if (id === FIRST.id) await Promise.all([takesFile(id), ...LINES.map(line => fileOf(id, line.id))].map(file => fsp.rm(file, { force: true })))
  else {
    await writeMore((await readMore()).filter(item => item.id !== id))
    await fsp.rm(dirOf(id), { recursive: true, force: true })
  }
  await removeSamples(id)
})

export async function recordings(id = FIRST.id) {
  const takes = await readTakes((await needVoice(id)).id)
  if (!isReady(takes)) return null
  const tones = {}
  for (const { id: line, tone, part } of LINES) if (line !== OWN && takes[line] && exists(fileOf(id, line))) (tones[part === 'english' ? part : tone] ??= []).push(fileOf(id, line))
  const mark = crypto.createHash('sha256').update(LINES.map(line => takes[line.id]?.mark ?? '').join()).digest('hex').slice(0, 16)
  return { tones, mark }
}
