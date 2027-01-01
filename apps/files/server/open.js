import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { HOME, DATA_DIR, checkPath, expand, httpError, isSecret, realPlace, tilde, writeText } from '../../../core/files.js'
import { callHost } from '../../../core/host.js'
import { outputRoot } from '../../../core/output.js'
import { saveAs } from '../../../core/platform.js'
import { knownProjectPaths } from '../../projects/server/workspace.js'
import { fileKind } from '../shared/kinds.js'
import { sendFile, sendThumb } from './media.js'
import { launch } from './show.js'
import { canThumb } from './thumbs.js'

const MAX_TEXT = 2 * 1024 * 1024
const SNIFF_BYTES = 8000
const READ_MS = 60000
const PERSONAL = ['Desktop', 'Documents', 'Downloads', 'Movies', 'Music', 'Pictures', 'Public'].map(name => path.join(HOME, name))
const NEEDS_THUMB = /\.(heic|heif|tiff?|arw|cr2|cr3|nef|nrw|dng|raf|orf|rw2|pef|srw)$/i
const LAUNCHABLE = new Set(['image', 'video', 'audio', 'pdf', 'document'])

const isWithin = (file, root) => file === root || file.startsWith(root + path.sep)
const isHidden = (file, root) => path.relative(root, file).split(path.sep).some(part => part.startsWith('.'))
const statOf = file => fsp.stat(file).catch(() => null)

export async function locate(given) {
  const asked = expand(String(given || ''))
  if (!path.isAbsolute(asked) || asked.includes('\0')) throw httpError(400, 'Give the full path of the file')
  const full = path.resolve(asked)
  const real = await realPlace(full)
  if (isSecret(full) || isSecret(real)) throw httpError(403, 'Protected file')
  await knownProjectPaths()
  if (await checkPath(full).catch(() => null)) return { full, real, canCreate: true }
  for (const root of [path.join(DATA_DIR, 'attachments'), outputRoot(), ...PERSONAL]) {
    const realRoot = await realPlace(root)
    if (isWithin(full, root) && isWithin(real, realRoot) && !isHidden(full, root) && !isHidden(real, realRoot)) return { full, real, canCreate: false }
  }
  throw httpError(403, 'This folder is not open to AION. Add it as a project first')
}

async function locateFile(given) {
  const place = await locate(given)
  const stat = await statOf(place.real)
  if (!stat) throw httpError(404, 'File not found')
  if (!stat.isFile()) throw httpError(400, 'This is a folder')
  return { ...place, stat }
}

export async function openInfo(given) {
  const { full, real } = await locate(given)
  const stat = await statOf(real)
  const facts = { path: tilde(full), name: path.basename(full), exists: Boolean(stat) }
  if (!stat) return facts
  return { ...facts, folder: stat.isDirectory(), size: stat.size, mtime: stat.mtimeMs, kind: fileKind(full), thumb: NEEDS_THUMB.test(real) && canThumb(real) }
}

export async function openRaw({ req, res, query }) {
  const { real } = await locateFile(query.get('path'))
  return sendFile(req, res, real, query.get('dl') === '1')
}

export async function openThumb({ req, res, query }) {
  const { real } = await locateFile(query.get('path'))
  return sendThumb(req, res, real, Number(query.get('w')) || 1600)
}

export async function saveOpenAs({ path: given, start } = {}) {
  const { full, real } = await locateFile(given)
  return saveAs({ name: path.basename(full), start: start || path.dirname(full), content: () => fs.createReadStream(real) })
}

export async function openDocument(given) {
  const { full, real } = await locateFile(given)
  if (!['document', 'table'].includes(fileKind(full))) throw httpError(400, 'Not a document')
  return callHost('documents', 'server/index.js', 'show', { file: real }, { part: 'views', timeout: READ_MS })
}

export async function readOpenText(given) {
  const { full, real, canCreate } = await locate(given)
  const stat = await statOf(real)
  if (!stat && !canCreate) throw httpError(404, 'File not found')
  const facts = { path: tilde(full), exists: Boolean(stat) }
  if (!stat) return { ...facts, content: '' }
  if (stat.isDirectory()) throw httpError(400, 'This is a folder')
  Object.assign(facts, { size: stat.size, mtime: stat.mtimeMs })
  if (stat.size > MAX_TEXT) return { ...facts, isTooLarge: true }
  const bytes = await fsp.readFile(real)
  if (bytes.subarray(0, SNIFF_BYTES).includes(0)) return { ...facts, isBinary: true }
  return { ...facts, content: bytes.toString('utf8') }
}

export async function writeOpenText({ path: given, content } = {}) {
  if (typeof content !== 'string') throw httpError(400, 'Content must be text')
  const { full, real, canCreate } = await locate(given)
  const stat = await statOf(real)
  if (stat ? !stat.isFile() : !canCreate) throw httpError(404, 'File not found')
  return { ...await writeText(real, content, { trusted: true }), path: tilde(full) }
}

export async function showOpened({ path: given, how } = {}) {
  if (!['reveal', 'open'].includes(how)) throw httpError(400, '"how" is reveal or open')
  const { full, real } = await locate(given)
  if (!await statOf(real)) throw httpError(404, 'File not found')
  if (how === 'open' && !(LAUNCHABLE.has(fileKind(full)) && LAUNCHABLE.has(fileKind(real)))) throw httpError(400, 'Only pictures, videos, sounds and documents can be opened in another app')
  return launch(real, how)
}
