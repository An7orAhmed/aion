import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { resolve } from './fsbrowse.js'
import { isSecret, httpError, tilde, expand } from '../../../core/files.js'
import { moveToTrash } from '../../../core/trash.js'
import { thumbFor, canThumb } from './thumbs.js'
import { knownProjects } from '../../projects/server/workspace.js'
import { readClipFiles, clearClip } from './clipboard.js'

export const MEDIA_TYPES = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.bmp': 'image/bmp', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.heic': 'image/heic',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska', '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.flac': 'audio/flac', '.opus': 'audio/ogg',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/plain; charset=utf-8', '.csv': 'text/plain; charset=utf-8', '.json': 'text/plain; charset=utf-8'
}
const KINDS = [['image', /^image\//], ['video', /^video\//], ['audio', /^audio\//], ['pdf', /pdf$/], ['text', /^text\//]]
const RAW = /\.(arw|cr2|cr3|nef|nrw|dng|raf|orf|rw2|pef|srw|heic|heif|tif|tiff)$/i
export const kindOf = name => {
  if (RAW.test(name)) return 'image'
  const type = MEDIA_TYPES[path.extname(name).toLowerCase()]
  return type ? KINDS.find(([, re]) => re.test(type))[0] : 'file'
}

const MAX_UPLOAD = 8 * 1024 ** 3
const SKIP = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])

export async function mediaList(project, rel) {
  const { target, rel: clean, root } = await resolve(project, rel)
  const entries = await fsp.readdir(target, { withFileTypes: true }).catch(() => {
    throw httpError(404, 'Folder not found')
  })
  const items = await Promise.all(entries.filter(e => !SKIP.has(e.name) && !e.name.startsWith('.')).map(async e => {
    const full = path.join(target, e.name)
    const st = await fsp.stat(full).catch(() => null)
    if (!st) return null
    if (st.isDirectory()) {
      const kids = await fsp.readdir(full).catch(() => [])
      const visible = kids.filter(k => !k.startsWith('.'))
      const cover = visible.find(k => kindOf(k) === 'image' && (canThumb(k) || !RAW.test(k)))
      return { name: e.name, dir: true, count: visible.length, mtime: st.mtimeMs, cover: cover ? path.posix.join(clean, e.name, cover) : null }
    }
    return { name: e.name, dir: false, size: st.size, mtime: st.mtimeMs, kind: kindOf(e.name), raw: RAW.test(e.name) || undefined, thumb: canThumb(e.name) || undefined, secret: isSecret(full) }
  }))
  return { root: tilde(root), path: clean, items: items.filter(Boolean) }
}

const HEADERS = type => ({
  'content-type': type,
  'cache-control': 'private, max-age=60',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'accept-ranges': 'bytes',
  'content-security-policy': type === 'application/pdf' ? "default-src 'none'; object-src 'self'" : "sandbox; default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'"
})

export async function streamThumb(req, res, project, rel, w) {
  const { target } = await resolve(project, rel)
  return sendThumb(req, res, target, w)
}

export async function sendThumb(req, res, target, w) {
  if (isSecret(target)) throw httpError(403, 'Protected file')
  if (!canThumb(target)) return sendFile(req, res, target, false)
  const ac = new AbortController()
  res.on('close', () => !res.writableEnded && ac.abort())
  const file = await thumbFor(target, w, ac.signal).catch(e => {
    throw httpError(e.message === 'aborted' ? 499 : 404, 'No thumbnail')
  })
  const st = await fsp.stat(file)
  res.writeHead(200, { ...HEADERS('image/jpeg'), 'cache-control': 'private, max-age=31536000, immutable', 'content-length': st.size })
  return pipeline(fs.createReadStream(file), res).catch(() => {})
}

export async function streamMedia(req, res, project, rel, download) {
  const { target } = await resolve(project, rel)
  return sendFile(req, res, target, download)
}

export async function sendFile(req, res, target, download) {
  if (isSecret(target)) throw httpError(403, 'Protected file')
  const st = await fsp.stat(target).catch(() => null)
  if (!st?.isFile()) throw httpError(404, 'File not found')
  const name = path.basename(target)
  const type = download ? 'application/octet-stream' : MEDIA_TYPES[path.extname(target).toLowerCase()] || 'application/octet-stream'
  const headers = HEADERS(type)
  if (download || type === 'application/octet-stream') headers['content-disposition'] = `attachment; filename*=UTF-8''${encodeURIComponent(name)}`
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
  if (range && st.size) {
    let start = range[1] ? Number(range[1]) : st.size - Number(range[2])
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1
    start = Math.max(0, start)
    end = Math.min(st.size - 1, end)
    if (start > end) {
      res.writeHead(416, { 'content-range': `bytes */${st.size}` })
      return res.end()
    }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 })
    return pipeline(fs.createReadStream(target, { start, end }), res).catch(() => {})
  }
  res.writeHead(200, { ...headers, 'content-length': st.size })
  if (req.method === 'HEAD') return res.end()
  return pipeline(fs.createReadStream(target), res).catch(() => {})
}

const cleanName = name => {
  const base = path.basename(String(name || '').replace(/\\/g, '/')).replace(/[\x00-\x1f]/g, '').trim()
  if (!base || base === '.' || base === '..') throw httpError(400, 'Bad name')
  return base.slice(0, 200)
}

async function freeName(dir, name) {
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? name : `${stem} (${i})${ext}`
    if (!fs.existsSync(path.join(dir, candidate))) return candidate
  }
  throw httpError(409, 'Too many files with this name')
}

async function folder(project, rel) {
  const r = await resolve(project, rel)
  if (!(await fsp.stat(r.target).catch(() => null))?.isDirectory()) throw httpError(404, 'Folder not found')
  return r
}

export async function uploadMedia(req, project, rel, name) {
  const { target } = await folder(project, rel)
  const size = Number(req.headers['content-length'] || 0)
  if (size > MAX_UPLOAD) throw httpError(413, 'File too large')
  const final = await freeName(target, cleanName(name))
  if (isSecret(path.join(target, final))) throw httpError(403, 'Protected name')
  const tmp = path.join(target, `.${final}.uploading`)
  let seen = 0
  try {
    await pipeline(req, async function* (src) {
      for await (const chunk of src) {
        seen += chunk.length
        if (seen > MAX_UPLOAD) throw httpError(413, 'File too large')
        yield chunk
      }
    }, fs.createWriteStream(tmp, { flags: 'wx' }))
    await fsp.rename(tmp, path.join(target, final))
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw e
  }
  return { name: final, size: seen }
}

async function moveItem(from, to) {
  try {
    await fsp.rename(from, to)
  } catch (e) {
    if (e.code !== 'EXDEV') throw e
    await fsp.cp(from, to, { recursive: true, errorOnExist: true, force: false })
    await fsp.rm(from, { recursive: true, force: true })
  }
}

async function projectRoots() {
  const { list } = await knownProjects()
  return Promise.all(list.map(p => fsp.realpath(expand(p.path)).catch(() => null)))
}

async function pasteClip(body) {
  const { target: dest } = await folder(body.project, body.dest)
  const clip = await readClipFiles()
  if (!clip.paths.length) throw httpError(400, 'Clipboard has no files')
  const roots = (await projectRoots()).filter(Boolean)
  const inProject = p => roots.some(r => p === r || p.startsWith(r + path.sep))
  const sources = await Promise.all(clip.paths.map(p => fsp.realpath(p)))
  const move = Boolean(body.cut) && body.cut === clip.change && sources.every(inProject)
  let done = 0
  for (const src of sources) {
    if (dest === src || dest.startsWith(src + path.sep)) throw httpError(400, 'Cannot put a folder inside itself')
    if (move && path.dirname(src) === dest) continue
    const name = await freeName(dest, path.basename(src))
    if (move) await moveItem(src, path.join(dest, name))
    else await fsp.cp(src, path.join(dest, name), { recursive: true, errorOnExist: true, force: false })
    done++
  }
  const change = move ? await clearClip() : clip.change
  return { done, moved: move, change }
}

export async function mediaOp(body) {
  const op = body?.op
  if (op === 'paste') return pasteClip(body)
  if (op === 'mkdir') {
    const { target } = await folder(body.project, body.path)
    const name = await freeName(target, cleanName(body.name || 'New folder'))
    await fsp.mkdir(path.join(target, name))
    return { name }
  }
  if (op === 'mkfile') {
    const { target } = await folder(body.project, body.path)
    const name = await freeName(target, cleanName(body.name || 'New file.txt'))
    await fsp.writeFile(path.join(target, name), '', { flag: 'wx' })
    return { name }
  }
  if (op === 'rename') {
    const { target, root } = await resolve(body.project, body.path)
    if (target === root) throw httpError(400, 'Cannot rename the project folder')
    const name = cleanName(body.name)
    const dest = path.join(path.dirname(target), name)
    if (dest === target) return { name }
    if (fs.existsSync(dest)) throw httpError(409, `${name} already exists`)
    await fsp.rename(target, dest)
    return { name }
  }
  const items = await Promise.all((Array.isArray(body?.items) ? body.items : []).slice(0, 2000).map(async i => {
    const r = await resolve(i.project, i.path)
    if (r.target === r.root) throw httpError(400, 'Cannot use the project folder itself')
    if (!fs.existsSync(r.target)) throw httpError(404, `${i.path} not found`)
    return r.target
  }))
  if (!items.length) throw httpError(400, 'Nothing selected')
  if (op === 'delete') {
    const out = await moveToTrash(items, `${body.from === 'Files' ? 'Files' : 'Media'}: ${items.length} item${items.length > 1 ? 's' : ''}`)
    return { trashed: out.items.length }
  }
  if (op !== 'copy' && op !== 'move') throw httpError(400, 'Unknown action')
  const { target: dest } = await folder(body.project, body.dest)
  let done = 0
  for (const src of items) {
    if (dest === src || dest.startsWith(src + path.sep)) throw httpError(400, 'Cannot put a folder inside itself')
    if (op === 'move' && path.dirname(src) === dest) continue
    const name = await freeName(dest, path.basename(src))
    if (op === 'copy') await fsp.cp(src, path.join(dest, name), { recursive: true, errorOnExist: true, force: false })
    else await moveItem(src, path.join(dest, name))
    done++
  }
  return { done }
}

export function looksLikeMedia(dir, names) {
  const files = names.filter(n => !n.startsWith('.'))
  if (!files.length) return false
  const media = files.filter(n => ['image', 'video', 'audio'].includes(kindOf(n))).length
  if (media >= 3 && media / files.length >= 0.5) return true
  if (!/^(photos?|pictures|images|videos?|movies|media|music|audio|assets|resources|gallery|camera|screenshots|recordings)$/i.test(path.basename(dir))) return false
  return media > 0 || files.some(n => fs.statSync(path.join(dir, n), { throwIfNoEntry: false })?.isDirectory())
}
