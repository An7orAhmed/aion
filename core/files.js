import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

export const HOME = os.homedir()
export const DATA_DIR = path.join(HOME, '.aion')
export const BACKUP_DIR = path.join(DATA_DIR, 'backups')
const OUTSIDE_HOME = '_root'
const MAX_SIZE = 2 * 1024 * 1024
const MAX_LINKS = 20

const SECRET_PATTERNS = [
  /auth\.json$/i,
  /credentials/i,
  /oauth/i,
  /token/i,
  /\.pem$/i,
  /\.key$/i,
  /\.env$/i,
  /\/\.env\.(?!(example|sample|template)$)[^/]+$/i,
  /\.(p12|pfx|jks|keystore)$/i,
  /\/\.(ssh|gnupg|aws|kube)(\/|$)/,
  /\/\.docker\/config\.json$/,
  /\/\.(netrc|pgpass)$/,
  /\/id_(rsa|dsa|ecdsa|ed25519)$/,
  /\/\.claude\.json$/,
  /\/\.aion\/myvoice(\/|$)/,
  /\/\.aion\/voiceprint/
]

const TEXT_EXT = new Set(['.json', '.jsonc', '.toml', '.yaml', '.yml', '.md', '.txt', '.ts', '.js', '.mjs', '.sh', '.py', ''])

let allowedRoots = []
let projectRoots = []

export function setProjectRoots(roots) {
  projectRoots = roots.map(r => path.resolve(expand(r)))
}

export const expand = p => p.startsWith('~') ? path.join(HOME, p.slice(1)) : p
export const tilde = p => p.startsWith(HOME) ? '~' + p.slice(HOME.length) : p

export function setAllowedRoots(roots) {
  allowedRoots = [...new Set(roots.map(r => path.resolve(expand(r))))]
}

export function isSecret(p) {
  return SECRET_PATTERNS.some(rx => rx.test(p))
}

export async function realPlace(p, links = MAX_LINKS) {
  const real = await fsp.realpath(p).catch(() => null)
  if (real) return real
  const target = await fsp.readlink(p).catch(() => null)
  if (target !== null) {
    if (!links) throw httpError(400, 'Too many links')
    return realPlace(path.resolve(path.dirname(p), target), links - 1)
  }
  const parent = path.dirname(p)
  return parent === p ? p : path.join(await realPlace(parent, links), path.basename(p))
}

export async function checkPath(p) {
  const full = path.resolve(expand(p))
  if (isSecret(full)) throw httpError(403, 'Protected file')
  const real = await realPlace(full)
  if (isSecret(real)) throw httpError(403, 'Protected file')
  const roots = [...allowedRoots, ...projectRoots]
  const realRoots = await Promise.all(roots.map(r => fsp.realpath(r).catch(() => r)))
  const ok = roots.some((root, i) => {
    const rr = realRoots[i]
    return (full === root || full.startsWith(root + path.sep)) && (real === rr || real.startsWith(rr + path.sep))
  })
  if (!ok) throw httpError(403, 'Path outside agent folders')
  return real
}

export function httpError(status, message, extra) {
  return Object.assign(new Error(message), { status, ...(extra ? { extra } : {}) })
}

export const exists = p => fs.existsSync(expand(p))

export async function readText(p) {
  const full = await checkPath(p)
  const stat = await fsp.stat(full).catch(() => null)
  if (!stat) return { path: tilde(full), exists: false, content: '' }
  if (stat.size > MAX_SIZE) throw httpError(413, 'File too large')
  return { path: tilde(full), exists: true, content: await fsp.readFile(full, 'utf8'), mtime: stat.mtimeMs, size: stat.size }
}

export async function readJson(p, fallback = null) {
  try {
    return JSON.parse(await fsp.readFile(expand(p), 'utf8'))
  } catch {
    return fallback
  }
}

export function validate(full, content) {
  if (/\.json$/i.test(full) && content.trim()) {
    try {
      JSON.parse(content)
    } catch (e) {
      throw httpError(400, 'Invalid JSON: ' + e.message)
    }
  }
}

export async function backup(full) {
  if (!fs.existsSync(full)) return null
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = path.join(BACKUP_DIR, stamp, full.startsWith(HOME + path.sep) ? path.relative(HOME, full) : path.join(OUTSIDE_HOME, full))
  await fsp.mkdir(path.dirname(dest), { recursive: true })
  await fsp.copyFile(full, dest)
  return dest
}

export async function atomicWrite(full, content, { mode } = {}) {
  const target = await fsp.realpath(full).catch(() => full)
  const rights = mode ?? (await fsp.stat(target).catch(() => null))?.mode
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const tmp = `${target}.aion-${crypto.randomBytes(6).toString('hex')}.tmp`
  try {
    await fsp.writeFile(tmp, content, { flag: 'wx', mode: rights === undefined ? 0o666 : rights & 0o777 })
    if (rights !== undefined) await fsp.chmod(tmp, rights & 0o777)
    await fsp.rename(tmp, target)
  } catch (error) {
    await fsp.rm(tmp, { force: true })
    throw error
  }
}

export async function writeText(p, content, { trusted = false } = {}) {
  const full = trusted ? path.resolve(expand(p)) : await checkPath(p)
  validate(full, content)
  const saved = await backup(full)
  await atomicWrite(full, content)
  return { path: tilde(full), backup: saved && tilde(saved) }
}

export async function updateJson(p, mutate) {
  const full = path.resolve(expand(p))
  const raw = fs.existsSync(full) ? await fsp.readFile(full, 'utf8') : '{}'
  const data = raw.trim() ? JSON.parse(raw) : {}
  mutate(data)
  return writeText(full, JSON.stringify(data, null, 2) + '\n', { trusted: true })
}

export async function listTree(root, { depth = 3, skip = [] } = {}) {
  const base = expand(root)
  const out = []
  async function walk(dir, level) {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (skip.includes(e.name) || e.name.startsWith('.DS_Store')) continue
      if (e.isDirectory()) {
        if (level < depth) await walk(full, level + 1)
        continue
      }
      if (!e.isFile() || isSecret(full)) continue
      if (!TEXT_EXT.has(path.extname(e.name).toLowerCase())) continue
      const stat = await fsp.stat(full).catch(() => null)
      if (!stat || stat.size > MAX_SIZE) continue
      out.push({ path: tilde(full), name: path.relative(base, full), size: stat.size, mtime: stat.mtimeMs })
    }
  }
  await walk(base, 0)
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

const originalOf = rel => rel.startsWith(OUTSIDE_HOME + path.sep) ? path.resolve(path.sep, path.relative(OUTSIDE_HOME, rel)) : path.join(HOME, rel)

export async function listBackups() {
  const stamps = await fsp.readdir(BACKUP_DIR).catch(() => [])
  const found = await Promise.all(stamps.sort().reverse().map(async stamp => {
    const root = path.join(BACKUP_DIR, stamp)
    const files = await listAll(root)
    return Promise.all(files.map(async full => ({
      id: path.relative(BACKUP_DIR, full),
      stamp,
      original: tilde(originalOf(path.relative(root, full))),
      size: (await fsp.stat(full).catch(() => null))?.size || 0
    })))
  }))
  return found.flat()
}

async function listAll(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(entries.map(e => {
    const full = path.join(dir, e.name)
    return e.isDirectory() ? listAll(full) : [full]
  }))
  return nested.flat()
}

function backupFile(id) {
  const full = path.resolve(BACKUP_DIR, id)
  if (!full.startsWith(BACKUP_DIR + path.sep)) throw httpError(400, 'Bad backup id')
  return full
}

export async function readBackup(id) {
  const full = backupFile(id)
  if (isSecret(full)) throw httpError(403, 'Protected file')
  return { content: await fsp.readFile(full, 'utf8') }
}

export async function restoreBackup(id) {
  const src = backupFile(id)
  if (isSecret(src)) throw httpError(403, 'Protected file')
  const [stamp, ...rest] = path.relative(BACKUP_DIR, src).split(path.sep)
  const target = originalOf(path.join(...rest))
  if (!stamp) throw httpError(400, 'Bad backup id')
  return writeText(target, await fsp.readFile(src, 'utf8'), { trusted: true })
}
