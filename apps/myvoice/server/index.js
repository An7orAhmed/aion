import fsp from 'node:fs/promises'
import path from 'node:path'
import { httpError } from '../../../core/files.js'
import { readBytes } from '../../../core/http.js'
import { broadcast } from '../../../core/ws.js'
import { shows } from '../../presenter/server/index.js'
import { FIRST } from '../shared/voices.js'
import { SAMPLES_DIR, addVoice, allVoices, removeVoice, renameVoice, saveTake, takeOf, voiceNamed, voiceState } from './store.js'

const MAX_TAKE = 12 * 1024 * 1024
const WINDOW = { view: 'myvoice', width: 960, height: 660 }
const SAMPLE = /^[a-z0-9]+-[a-f0-9]+\.m4a$/
const windowOf = id => id === FIRST.id ? 'my-voice' : `my-voice-${id}`

const changed = () => broadcast({ type: 'myvoice' })

const briefOf = ({ name, ready, done, lines, seconds }) => ({ name, ready, done, lines, seconds })
const status = async () => ({ voices: (await allVoices()).map(briefOf) })

async function openWindow({ id, name }) {
  await shows.show({ ...WINDOW, id: windowOf(id), title: id === FIRST.id ? 'My voice' : name, data: { voice: id } })
  return { opened: true, ...briefOf(await voiceState(id)) }
}

async function add({ name }) {
  const voice = await addVoice(name)
  changed()
  return openWindow(voice)
}

async function rename({ id, name }) {
  const voice = await renameVoice(id, name)
  changed()
  return voice
}

async function remove({ id }) {
  await removeVoice(id)
  if (id !== FIRST.id) await shows.remove({ id: windowOf(id) }).catch(() => {})
  changed()
  return { removed: true }
}

async function save({ req, query }) {
  const saved = await saveTake(query.get('line'), await readBytes(req, MAX_TAKE), query.get('voice') || FIRST.id)
  if (saved.saved) changed()
  return saved
}

async function sample({ query }) {
  const file = query.get('file') || ''
  if (!SAMPLE.test(file)) throw httpError(400, 'Bad sample name')
  const data = await fsp.readFile(path.join(SAMPLES_DIR, file)).catch(() => {
    throw httpError(404, 'This sample is gone')
  })
  return { __raw: { data, type: 'audio/mp4' } }
}

const wanted = async ({ id, voice }) => id ? { id } : voiceNamed(voice || FIRST.name)

export function routes(route) {
  route('GET', '/api/myvoice', ({ query }) => voiceState(query.get('voice') || FIRST.id))
  route('GET', '/api/myvoice/status', status)
  route('GET', '/api/myvoice/sample', sample)
  route('GET', '/api/myvoice/take', async ({ query }) => ({ __raw: { data: await takeOf(query.get('line'), query.get('voice') || FIRST.id), type: 'audio/wav' } }))
  route('POST', '/api/myvoice/take', save, { rawBody: true })
  route('POST', '/api/myvoice/add', ({ body }) => add(body))
  route('POST', '/api/myvoice/rename', ({ body }) => rename(body))
  route('POST', '/api/myvoice/open', async ({ body }) => openWindow(await voiceState((await wanted(body)).id)))
  route('POST', '/api/myvoice/remove', async ({ body }) => remove(await wanted(body)))
}
