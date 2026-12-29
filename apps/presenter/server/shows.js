import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, httpError } from '../../../core/files.js'
import { build, mediaAt, wrap } from './page.js'

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/
const NAME = /^[a-zA-Z][a-zA-Z0-9]{0,40}$/
const RUN = /^[a-z0-9]{6,40}$/
const MAX_MEDIA = 300
const KEPT = 30
const MAX_REPLIES = 100
const MAX_REPLY = 20000
const MAX_NOTES = 50
const MAX_DATA = 1024 * 1024
const MAX_WAIT_S = 90
const SEEN_MS = 6000
const SIZE = { width: [240, 2400], height: [160, 1600] }

const within = (value, [low, high]) => Math.round(Math.min(high, Math.max(low, value)))
const publicShow = ({ id, title, view, data, version, width, height, at, isSeen, media = {} }) => ({ id, title, ...(view ? { view, data } : {}), version, width, height, at, isSeen, media: Object.keys(media) })

export function createShows({ dir, tell, isWatched, tellChat, seenMs = SEEN_MS }) {
  const shows = new Map()
  const waiting = new Set()
  let ready
  const fileOf = id => path.join(dir(), `${id}.json`)
  const live = show => Object.assign(show, { replies: [], errors: [], isSeen: Boolean(show.isSeen), readers: 0 })
  const load = () => ready ??= (async () => {
    const names = (await fsp.readdir(dir()).catch(() => [])).filter(name => name.endsWith('.json'))
    const list = await Promise.all(names.map(name => fsp.readFile(path.join(dir(), name), 'utf8').then(JSON.parse).catch(() => null)))
    list.filter(Boolean).sort((a, b) => a.at - b.at).forEach(show => shows.set(show.id, live(show)))
  })()
  const save = ({ replies, errors, readers, ...show }) => atomicWrite(fileOf(show.id), JSON.stringify(show))
  const get = async id => {
    await load()
    const show = shows.get(id)
    if (!show) throw httpError(404, `No window ${id}`)
    return show
  }
  const wake = () => [...waiting].forEach(check => check())
  const until = (check, ms) => new Promise(resolve => {
    const done = () => {
      clearTimeout(timer)
      waiting.delete(look)
      resolve()
    }
    const look = () => check() && done()
    const timer = setTimeout(done, ms)
    waiting.add(look)
    look()
  })
  const checkData = data => {
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw httpError(400, '"data" must be like {"count": 1}')
    if (JSON.stringify(data).length > MAX_DATA) throw httpError(413, '"data" is above 1 MB')
    return data
  }

  const checkMedia = async (media = {}) => {
    if (!media || typeof media !== 'object' || Array.isArray(media)) throw httpError(400, '"media" must be like {"clip": "~/Movies/a.mp4"}')
    for (const [name, file] of Object.entries(media)) {
      if (!NAME.test(name)) throw httpError(400, `The media name "${name}" is letters and numbers`)
      await mediaAt(String(file))
    }
    return media
  }

  async function show({ title, html, file, view, id, data = {}, files, media, run, width = 760, height = 520 }) {
    await load()
    const name = id || `show-${Date.now().toString(36)}`
    if (!ID.test(name)) throw httpError(400, '"id" is small letters, numbers and -')
    checkData(data)
    if (run !== undefined && !RUN.test(run)) throw httpError(400, 'Bad "run"')
    await checkMedia(media)
    if (view !== undefined && !ID.test(view)) throw httpError(400, 'Bad "view"')
    const page = view ? '' : await build({ html, file, files })
    const old = shows.get(name)
    const made = live({ id: name, title: String(title).slice(0, 80), ...(view ? { view } : {}), page, data, media: media || {}, run, width: within(width, SIZE.width), height: within(height, SIZE.height), version: Math.max(Date.now(), (old?.version || 0) + 1), at: Date.now() })
    shows.delete(name)
    shows.set(name, made)
    await save(made)
    for (const { id: oldest } of [...shows.values()].slice(0, Math.max(0, shows.size - KEPT))) {
      shows.delete(oldest)
      await fsp.rm(fileOf(oldest), { force: true })
    }
    if (isWatched()) {
      tell({ act: 'show', show: publicShow(made) })
      await until(() => made.isSeen, seenMs)
    }
    const problem = made.isSeen ? null : isWatched() ? 'AION is open but the page did not load' : 'AION is closed. The window opens when the user opens AION'
    return { id: name, works: made.isSeen && !made.errors.length, ...(problem ? { problem } : {}), errors: [...made.errors] }
  }

  async function send({ id, data = {}, media, drop = [], run, open }) {
    const show = await get(id)
    if (!Array.isArray(drop)) throw httpError(400, '"drop" is a list of media names')
    Object.assign(show.data, checkData(data))
    checkData(show.data)
    await checkMedia(media)
    const gone = drop.filter(name => Object.hasOwn(show.media || {}, name))
    gone.forEach(name => delete show.media[name])
    const news = { ...data, ...Object.fromEntries(gone.map(name => [name, null])) }
    if (Object.keys({ ...show.media, ...media }).length > MAX_MEDIA) throw httpError(413, `A window holds up to ${MAX_MEDIA} media`)
    show.media = { ...show.media, ...media }
    if (run && RUN.test(run)) show.run = run
    if (Object.keys(news).length) tell({ act: 'data', id, data: news })
    if (open) tell({ act: 'open', show: publicShow(show) })
    if (media) tell({ act: 'media', id, names: Object.keys(media) })
    await save(show)
    return { id, sent: [...Object.keys(data), ...Object.keys(media || {})] }
  }

  async function read({ id, wait = 0 }) {
    const show = await get(id)
    if (Number(wait) > 0) {
      show.readers++
      await until(() => show.replies.length || shows.get(id) !== show, Math.min(Number(wait), MAX_WAIT_S) * 1000)
      show.readers--
    }
    const replies = show.replies.splice(0)
    await markHeard(show, replies.map(({ note }) => note).filter(Boolean))
    return { id, answers: replies.map(({ at, value }) => ({ at, value })), errors: [...show.errors] }
  }

  const tellNotes = show => {
    tell({ act: 'data', id: show.id, data: { notes: show.data.notes } })
    return save(show)
  }

  async function markHeard(show, notes) {
    if (!notes.length) return
    notes.forEach(note => (note.isHeard = true))
    await tellNotes(show)
  }

  async function keepNote(show, reply) {
    if (!Array.isArray(show.data.notes) || typeof reply?.say !== 'string') return
    const note = { say: reply.say, isHeard: false }
    show.data.notes = [...show.data.notes, note].slice(-MAX_NOTES)
    await tellNotes(show)
    return note
  }

  const reachedChat = async (show, reply) => {
    if (!tellChat || !show.run || show.readers || typeof reply?.say !== 'string' || !reply.say.trim()) return false
    return tellChat(show.run, `[${show.title}] ${reply.say.trim()}`).then(() => true, () => false)
  }

  async function hear({ id, version, ready: isReady, error, reply }) {
    const show = await get(id)
    if (version !== show.version) return { ok: false }
    if (error !== undefined && show.errors.length < 10) show.errors.push(String(error).slice(0, 500))
    if (isReady && !show.isSeen) {
      show.isSeen = true
      await save(show)
    }
    if (reply !== undefined) {
      if (JSON.stringify(reply).length > MAX_REPLY) throw httpError(413, 'The answer is too long')
      const note = await keepNote(show, reply)
      if (await reachedChat(show, reply)) {
        await markHeard(show, note ? [note] : [])
        return { ok: true, chat: true }
      }
      show.replies.push({ at: new Date().toISOString(), value: reply, note })
      if (show.replies.length > MAX_REPLIES) show.replies.shift()
    }
    wake()
    return { ok: true }
  }

  async function close({ id }) {
    await get(id)
    tell({ act: 'close', id })
    return { closed: id }
  }

  async function remove({ id }) {
    await get(id)
    await fsp.rm(fileOf(id), { force: true })
    shows.delete(id)
    tell({ act: 'delete', id })
    wake()
    return { deleted: id }
  }

  async function list() {
    await load()
    return [...shows.values()].reverse().map(publicShow)
  }

  async function media(id, name) {
    const { media: all = {} } = await get(id)
    if (!Object.hasOwn(all, name)) throw httpError(404, `No media ${name}`)
    return mediaAt(all[name])
  }

  const meta = async id => publicShow(await get(id))
  const page = async (id, theme) => wrap(await get(id), theme)
  return { show, send, read, hear, close, remove, list, meta, page, media }
}
