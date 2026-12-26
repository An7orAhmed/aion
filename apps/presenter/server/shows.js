import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, httpError } from '../../../core/files.js'
import { build, wrap } from './page.js'

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/
const KEPT = 30
const MAX_REPLIES = 100
const MAX_REPLY = 20000
const MAX_DATA = 1024 * 1024
const MAX_WAIT_S = 90
const SEEN_MS = 6000
const SIZE = { width: [240, 2400], height: [160, 1600] }

const within = (value, [low, high]) => Math.round(Math.min(high, Math.max(low, value)))
const publicShow = ({ id, title, version, width, height, at, isSeen }) => ({ id, title, version, width, height, at, isSeen })

export function createShows({ dir, tell, isWatched, seenMs = SEEN_MS }) {
  const shows = new Map()
  const waiting = new Set()
  let ready
  const fileOf = id => path.join(dir, `${id}.json`)
  const live = show => Object.assign(show, { replies: [], errors: [], isSeen: false })
  const load = () => ready ??= (async () => {
    const names = (await fsp.readdir(dir).catch(() => [])).filter(name => name.endsWith('.json'))
    const list = await Promise.all(names.map(name => fsp.readFile(path.join(dir, name), 'utf8').then(JSON.parse).catch(() => null)))
    list.filter(Boolean).sort((a, b) => a.at - b.at).forEach(show => shows.set(show.id, live(show)))
  })()
  const save = ({ replies, errors, isSeen, ...show }) => atomicWrite(fileOf(show.id), JSON.stringify(show))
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

  async function show({ title, html, file, id, data = {}, files, width = 760, height = 520 }) {
    await load()
    const name = id || `show-${Date.now().toString(36)}`
    if (!ID.test(name)) throw httpError(400, '"id" is small letters, numbers and -')
    checkData(data)
    const page = await build({ html, file, files })
    const old = shows.get(name)
    const made = live({ id: name, title: String(title).slice(0, 80), page, data, width: within(width, SIZE.width), height: within(height, SIZE.height), version: Math.max(Date.now(), (old?.version || 0) + 1), at: Date.now() })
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

  async function send({ id, data }) {
    const show = await get(id)
    Object.assign(show.data, checkData(data))
    checkData(show.data)
    tell({ act: 'data', id, data })
    await save(show)
    return { id, sent: Object.keys(data) }
  }

  async function read({ id, wait = 0 }) {
    const show = await get(id)
    if (Number(wait) > 0) await until(() => show.replies.length || shows.get(id) !== show, Math.min(Number(wait), MAX_WAIT_S) * 1000)
    return { id, answers: show.replies.splice(0), errors: [...show.errors] }
  }

  async function hear({ id, version, ready: isReady, error, reply }) {
    const show = await get(id)
    if (version !== show.version) return { ok: false }
    if (error !== undefined && show.errors.length < 10) show.errors.push(String(error).slice(0, 500))
    if (isReady) show.isSeen = true
    if (reply !== undefined) {
      if (JSON.stringify(reply).length > MAX_REPLY) throw httpError(413, 'The answer is too long')
      show.replies.push({ at: new Date().toISOString(), value: reply })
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

  const meta = async id => publicShow(await get(id))
  const page = async (id, theme) => wrap(await get(id), theme)
  return { show, send, read, hear, close, remove, list, meta, page }
}
