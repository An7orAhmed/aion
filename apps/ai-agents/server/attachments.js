import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { pipeline } from 'node:stream/promises'
import { DATA_DIR, httpError, isSecret } from '../../../core/files.js'

export const ATTACH_DIR = path.join(DATA_DIR, 'attachments')
const MAX_SIZE = 20 * 1024 * 1024
const MAX_FILES = 10
const KEEP_MS = 30 * 86400000
const MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'application/pdf': '.pdf', 'text/plain': '.txt', 'image/svg+xml': '.svg' }
const EXT_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf', '.svg': 'image/svg+xml' }
export const isImage = p => /\.(png|jpe?g|gif|webp)$/i.test(p)

const cleanName = name => String(name || 'file').replace(/[^\w.-]+/g, '_').replace(/^\.+/, '').slice(-80) || 'file'

export async function saveAttachment({ name, type, data }) {
  const buf = Buffer.from(String(data || ''), 'base64')
  if (!buf.length) throw httpError(400, 'Empty file')
  if (buf.length > MAX_SIZE) throw httpError(413, 'File is over 20 MB')
  const base = cleanName(name)
  const ext = path.extname(base).toLowerCase() || MIME_EXT[type] || ''
  const file = path.join(ATTACH_DIR, `${crypto.randomUUID().slice(0, 8)}-${path.basename(base, path.extname(base))}${ext}`)
  await fsp.mkdir(ATTACH_DIR, { recursive: true })
  await fsp.writeFile(file, buf)
  return { path: file, name: base, size: buf.length, image: isImage(file) }
}

export async function makeFolder({ name }) {
  const folder = path.join(ATTACH_DIR, `${crypto.randomUUID().slice(0, 8)}-${cleanName(name)}`)
  await fsp.mkdir(folder, { recursive: true })
  return { path: folder }
}

export async function saveInFolder(req, folder, rel) {
  if (!/^[\da-f]{8}-[\w.-]+$/.test(folder || '')) throw httpError(400, 'Bad folder')
  const base = path.join(ATTACH_DIR, folder)
  const full = path.resolve(base, String(rel || ''))
  if (!full.startsWith(base + path.sep) || /[\x00-\x1f]/.test(rel)) throw httpError(400, 'Bad path')
  if (isSecret(`/${rel}`)) throw httpError(403, 'Protected file')
  if (Number(req.headers['content-length'] || 0) > MAX_SIZE) throw httpError(413, 'File is over 20 MB')
  if (!(await fsp.stat(base).catch(() => null))?.isDirectory()) throw httpError(404, 'Folder missing')
  await fsp.mkdir(path.dirname(full), { recursive: true })
  let size = 0
  try {
    await pipeline(req, async function* (source) {
      for await (const chunk of source) {
        size += chunk.length
        if (size > MAX_SIZE) throw httpError(413, 'File is over 20 MB')
        yield chunk
      }
    }, fs.createWriteStream(full))
  } catch (error) {
    await fsp.rm(full, { force: true })
    throw error
  }
  return { size }
}

export async function checkAttachments(list) {
  if (!Array.isArray(list) || !list.length) return []
  if (list.length > MAX_FILES) throw httpError(400, `Up to ${MAX_FILES} files`)
  return Promise.all(list.map(async p => {
    const full = path.resolve(String(p))
    if (path.dirname(full) !== ATTACH_DIR) throw httpError(400, 'Bad attachment')
    const stat = await fsp.stat(full).catch(() => null)
    if (!stat?.isFile() && !stat?.isDirectory()) throw httpError(404, 'Attachment missing')
    return { path: full, name: path.basename(full).replace(/^[\da-f]{8}-/, ''), image: stat.isFile() && isImage(full) }
  }))
}

export async function rawAttachment(p) {
  const full = path.resolve(String(p || ''))
  const type = EXT_MIME[path.extname(full).toLowerCase()]
  if (path.dirname(full) !== ATTACH_DIR || !type) throw httpError(403, 'Not an attachment')
  const data = await fsp.readFile(full).catch(() => null)
  if (!data) throw httpError(404, 'Attachment missing')
  return { type, data, sandbox: type === EXT_MIME['.svg'] }
}

export async function pruneAttachments() {
  const files = await fsp.readdir(ATTACH_DIR).catch(() => [])
  const now = Date.now()
  await Promise.all(files.map(async f => {
    const full = path.join(ATTACH_DIR, f)
    const st = await fsp.stat(full).catch(() => null)
    if (st && now - st.mtimeMs > KEEP_MS) await fsp.rm(full, { recursive: true, force: true })
  }))
}
