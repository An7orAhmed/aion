import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { placeOf } from '../../../core/output.js'
import { PORT, hub } from './hub.js'

const PAGE = fileURLToPath(new URL('./board.html', import.meta.url))
export const boardDir = () => placeOf('board')
const GAP_MS = 700
const SAME_WORK_MS = 6 * 3600 * 1000
const PAUSE_MS = 2 * 60 * 1000
const KEEP_MS = 7 * 24 * 3600 * 1000
const SIZE = { width: 1040, height: 760 }
const NO_WINDOW = /^No window/
const LATE = /too long for one call/
const boards = new Map()

export const boardName = file => path.parse(file).name
const idOf = name => `studio-${crypto.createHash('sha1').update(name.normalize('NFC').toLowerCase()).digest('hex').slice(0, 12)}`
export const boardPrefix = name => `${idOf(name)}-`
export const titleOf = name => name.replaceAll('-', ' ').replace(/^./u, first => first.toUpperCase())

async function dropOldPictures() {
  for (const name of await fsp.readdir(boardDir()).catch(() => [])) {
    const file = path.join(boardDir(), name)
    const stat = await fsp.stat(file).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > KEEP_MS) await fsp.rm(file, { force: true })
  }
}

function createBoard(name) {
  const id = idOf(name)
  const state = { notes: [] }
  const files = {}
  let waiting = { data: {}, media: {}, drop: [] }
  let run
  let work
  let timer
  let toldAt = 0
  let isThere = false
  let shouldOpen = false
  let mayOpen = false
  let isClosed = false

  async function deliver() {
    if (isClosed) return
    const { data, media, drop } = waiting
    waiting = { data: {}, media: {}, drop: [] }
    const isOpening = shouldOpen
    shouldOpen = false
    isThere ||= await hub('GET', 'meta', { id }).then(({ at }) => Date.now() - at < SAME_WORK_MS, () => false)
    if (!isThere) {
      if (!mayOpen) return
      await hub('POST', 'show', { id, title: titleOf(name), html: await fsp.readFile(PAGE, 'utf8'), data: state, media: files, run, ...SIZE })
      isThere = true
    } else if (isOpening || Object.keys(data).length || Object.keys(media).length || drop.length) await hub('POST', 'send', { id, data, media, drop, run, open: isOpening })
  }
  const push = () => {
    clearTimeout(timer)
    timer = null
    work = Promise.resolve(work).then(deliver).catch(error => {
      isThere = false
      console.error(`Studio window: ${error.message}`)
    })
    return work
  }

  return {
    state,
    start(chat, opens) {
      run = chat || run
      mayOpen ||= opens
      shouldOpen ||= opens && Date.now() - toldAt > PAUSE_MS
    },
    tell(told, media = {}, drop = []) {
      if (isClosed) return
      const data = { failed: false, updatedAt: Date.now(), ...told }
      toldAt = Date.now()
      for (const name of drop) {
        delete files[name]
        delete waiting.media[name]
      }
      waiting.drop.push(...drop)
      Object.assign(state, data)
      Object.assign(files, media)
      Object.assign(waiting.data, data)
      Object.assign(waiting.media, media)
      timer ??= setTimeout(push, GAP_MS)
    },
    flush: push,
    isOpen: () => hub('GET', 'meta', { id }).then(() => true, () => false),
    waitUntil: at => hub('POST', 'send', { id, data: { waitUntil: at } }).catch(() => {}),
    async close() {
      isClosed = true
      clearTimeout(timer)
      await work
      await hub('POST', 'delete', { id })
    },
    async picture(key, bytes) {
      await fsp.mkdir(boardDir(), { recursive: true })
      const file = path.join(boardDir(), `${id}-${key}.jpg`)
      await fsp.writeFile(`${file}.part`, bytes)
      await fsp.rename(`${file}.part`, file)
      this.tell({}, { [key]: file })
    },
    async fail(error) {
      const isLate = LATE.test(error.message)
      mayOpen &&= isThere
      const info = state.info ? { ...state.info, active: false, retrying: isLate } : undefined
      this.tell({ text: isLate ? 'Still working' : error.message, failed: !isLate, ...(info ? { info } : {}) })
      await push()
      throw error
    },
    async notes(wait = 0) {
      const { answers } = await hub('GET', 'read', { id, wait }, (wait + 15) * 1000)
      return answers.map(({ value }) => value).filter(value => value && typeof value.say === 'string').map(({ say, scene, line, ok }) => ({ say, ...(scene ? { scene } : {}), ...(line ? { line } : {}), ...(ok ? { ok } : {}) }))
    }
  }
}

const quiet = { state: {}, tell() {}, fail: async error => { throw error }, flush: async () => {}, isOpen: async () => false, waitUntil: async () => {}, picture: async () => {}, notes: async () => [] }

export function boardOf(name, { run, opens = true } = {}) {
  if (!PORT) return quiet
  if (!boards.has(name)) {
    boards.set(name, createBoard(name))
    dropOldPictures().catch(() => {})
  }
  const board = boards.get(name)
  board.start(run, opens)
  return board
}

export async function boardPictures(name) {
  const own = boardPrefix(name)
  return (await fsp.readdir(boardDir()).catch(() => [])).filter(file => file.startsWith(own)).map(file => path.join(boardDir(), file))
}

export async function forgetBoard(name) {
  if (!PORT) return
  const board = boards.get(name) || createBoard(name)
  boards.delete(name)
  await board.close().catch(error => {
    if (!NO_WINDOW.test(error.message)) console.error(`Studio window: ${error.message}`)
  })
}

export async function withNotes(board, result) {
  await board.flush()
  const feedback = await board.notes().catch(() => [])
  return feedback.length ? { ...result, feedback, 'feedback note': 'The user wrote this in the live window. Act on it before you go on' } : result
}

export async function finishBoard(name, board, result) {
  const last = await withNotes(board, result)
  await forgetBoard(name)
  return last
}
