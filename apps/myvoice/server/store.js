import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR, atomicWrite, exists, httpError } from '../../../core/files.js'
import { readWav } from '../../../core/wav.js'
import { LINES, lineOf } from '../shared/lines.js'
import { judge } from './judge.js'

const DIR = path.join(DATA_DIR, 'myvoice')
const LIST = path.join(DIR, 'takes.json')
const OWN = LINES[0].id
const NEEDED = LINES.filter(({ part }) => part === 'neutral').map(({ id }) => id)
const fileOf = id => path.join(DIR, `${id}.wav`)
let writing = Promise.resolve()

const inTurn = work => (writing = writing.catch(() => {}).then(work))

const readTakes = () => fsp.readFile(LIST, 'utf8').then(JSON.parse, error => {
  if (error.code === 'ENOENT') return {}
  throw error
})

function needLine(id) {
  const line = lineOf(id)
  if (!line) throw httpError(404, `No line ${id}`)
  return line
}

const isReady = takes => Boolean(takes[OWN]) && NEEDED.every(id => takes[id])

export async function voiceState() {
  const takes = await readTakes()
  return { ready: isReady(takes), done: Object.keys(takes).length, lines: LINES.length, seconds: Math.round(Object.values(takes).reduce((sum, { seconds }) => sum + seconds, 0)), takes }
}

function soundOf(data) {
  try {
    return readWav(data)
  } catch (error) {
    throw httpError(400, error.message)
  }
}

export function saveTake(id, data) {
  return inTurn(async () => {
    const line = needLine(id)
    const takes = await readTakes()
    if (id !== OWN && !takes[OWN]) throw httpError(409, 'Read the first line first, it says that this is your own voice')
    const { seconds, problem, warning } = judge(soundOf(data), line.seconds)
    if (problem) return { saved: false, seconds, problem }
    await fsp.mkdir(DIR, { recursive: true, mode: 0o700 })
    await fsp.writeFile(`${fileOf(id)}.part`, data, { mode: 0o600 })
    await fsp.rename(`${fileOf(id)}.part`, fileOf(id))
    takes[id] = { seconds, warning, at: Date.now(), mark: crypto.createHash('sha256').update(data).digest('hex').slice(0, 16) }
    await atomicWrite(LIST, JSON.stringify(takes))
    return { saved: true, seconds, warning }
  })
}

export async function takeOf(id) {
  needLine(id)
  return fsp.readFile(fileOf(id)).catch(() => {
    throw httpError(404, 'Not recorded yet')
  })
}

export const removeVoice = () => inTurn(() => fsp.rm(DIR, { recursive: true, force: true }))

export async function recordings() {
  const takes = await readTakes()
  if (!isReady(takes)) return null
  const tones = {}
  for (const { id, tone, part } of LINES) if (id !== OWN && takes[id] && exists(fileOf(id))) (tones[part === 'english' ? part : tone] ??= []).push(fileOf(id))
  const mark = crypto.createHash('sha256').update(LINES.map(({ id }) => takes[id]?.mark ?? '').join()).digest('hex').slice(0, 16)
  return { tones, mark }
}
