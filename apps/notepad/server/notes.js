import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, backup, httpError } from '../../../core/files.js'
import { placeOf } from '../../../core/output.js'
import { moveToTrash } from '../../../core/trash.js'

const notesDir = () => placeOf('notes')
const NOTE_NAME = /^[^./\\\0][^/\\\0]*\.(md|markdown|txt)$/i
const MAX_SIZE = 2 * 1024 * 1024
const EXCERPT_LENGTH = 90
const BACKUP_EVERY_MS = 10 * 60 * 1000
const lastBackup = new Map()

export const ensureNotesDir = () => fsp.mkdir(notesDir(), { recursive: true })

function fileOf(id) {
  if (!NOTE_NAME.test(id)) throw httpError(400, 'Bad note name')
  return path.join(notesDir(), id)
}

const statNote = async file => {
  const stat = await fsp.lstat(file).catch(() => null)
  return stat?.isFile() ? stat : null
}

const plainLine = line => line.replace(/^[\s>#*+-]+/, '').replace(/^\[[ xX]\]\s*/, '').replace(/[*_`~]{1,3}/g, '').trim()

function summary(id, content, mtime) {
  const [title = '', ...rest] = content.split('\n').map(plainLine).filter(Boolean)
  return { id, title: title.slice(0, EXCERPT_LENGTH), excerpt: rest.join(' ').slice(0, EXCERPT_LENGTH), mtime }
}

export async function listNotes(query) {
  const wanted = String(query || '').trim().toLowerCase()
  const names = (await fsp.readdir(notesDir()).catch(() => [])).filter(name => NOTE_NAME.test(name))
  const notes = await Promise.all(names.map(async name => {
    const file = path.join(notesDir(), name)
    const stat = await statNote(file)
    if (!stat || stat.size > MAX_SIZE) return null
    const content = await fsp.readFile(file, 'utf8').catch(() => null)
    if (content == null || !content.toLowerCase().includes(wanted)) return null
    return summary(name, content, stat.mtimeMs)
  }))
  return { notes: notes.filter(Boolean).sort((a, b) => b.mtime - a.mtime) }
}

export async function readNote(id) {
  const file = fileOf(id)
  const stat = await statNote(file)
  if (!stat) throw httpError(404, 'Note not found')
  if (stat.size > MAX_SIZE) throw httpError(413, 'Note too large')
  return { id, content: await fsp.readFile(file, 'utf8'), mtime: stat.mtimeMs }
}

export async function saveNote(id, { content, mtime }) {
  if (typeof content !== 'string') throw httpError(400, 'Content must be text')
  if (Buffer.byteLength(content) > MAX_SIZE) throw httpError(413, 'Note too large')
  const file = fileOf(id)
  const before = await statNote(file)
  const changedElsewhere = before?.mtimeMs !== mtime
  if (before && (changedElsewhere || Date.now() - (lastBackup.get(id) || 0) > BACKUP_EVERY_MS)) {
    await backup(file)
    lastBackup.set(id, Date.now())
  }
  await atomicWrite(file, content)
  const { mtimeMs } = await fsp.stat(file)
  return summary(id, content, mtimeMs)
}

export async function deleteNote(id) {
  const file = fileOf(id)
  if (!await statNote(file)) throw httpError(404, 'Note not found')
  await moveToTrash([file], `Note: ${id}`)
  return { id }
}
