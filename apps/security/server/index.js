import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { AGENT } from '../../../core/web.js'
import { packages } from './packages.js'
import { secretsIn } from './secrets.js'

const run = promisify(execFile)
const MAX_FILES = 20000
const MAX_BYTES = 2 * 1024 * 1024
const SKIP = new Set(['.git', 'node_modules', '.pio', 'build', 'dist', '.dart_tool', 'Pods', '.venv', 'venv', '__pycache__'])
const PRIVATE_FILE = /(^|\/)(\.env(\.(?!example|sample|template)[^/]*)?|id_(rsa|ed25519|ecdsa)|credentials\.json|[^/]+\.(pem|p12|pfx|jks|keystore))$/i

async function filesIn(folder) {
  const listed = await run('git', ['-C', folder, 'ls-files', '-z', '-co', '--exclude-standard'], { maxBuffer: 64 * MAX_BYTES }).catch(() => null)
  if (listed) return { files: [...new Set(listed.stdout.split('\0').filter(Boolean))], git: true }
  const files = []
  const walk = async at => {
    for (const entry of await fsp.readdir(path.join(folder, at), { withFileTypes: true })) {
      if (files.length > MAX_FILES) return
      const name = path.join(at, entry.name)
      if (entry.isDirectory() && !SKIP.has(entry.name)) await walk(name)
      else if (entry.isFile()) files.push(name)
    }
  }
  await walk('')
  return { files, git: false }
}

async function secrets({ folder }) {
  if (!(await fsp.stat(folder).catch(() => null))?.isDirectory()) throw new Error('"folder" is not a folder')
  const { files, git } = await filesIn(folder)
  const found = []
  let [checked, skipped] = [0, Math.max(0, files.length - MAX_FILES)]
  for (const file of files.slice(0, MAX_FILES)) {
    const full = path.join(folder, file)
    const stat = await fsp.lstat(full).catch(() => null)
    if (!stat?.isFile()) continue
    if (PRIVATE_FILE.test(file)) found.push({ file, kind: 'Private file' })
    if (stat.size > MAX_BYTES) {
      skipped++
      continue
    }
    const bytes = await fsp.readFile(full)
    if (bytes.subarray(0, 8000).includes(0)) continue
    checked++
    for (const item of secretsIn(bytes.toString('utf8'))) found.push({ file, ...item })
  }
  return { checked, skipped, found, scope: git ? 'Files Git tracks or would add. Old commits are not checked' : 'All files, build folders left out' }
}

const HEADERS = {
  'strict-transport-security': 'Keeps visitors on HTTPS',
  'content-security-policy': 'Limits which scripts can run',
  'x-content-type-options': 'Stops file type guessing',
  'referrer-policy': 'Limits what other sites see'
}

async function headers({ url }) {
  const address = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`)
  const res = await fetch(address, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(15000) }).catch(() => {
    throw new Error(`Cannot reach ${address.host}`)
  })
  await res.body?.cancel()
  const missing = Object.entries(HEADERS).filter(([name]) => !res.headers.has(name)).map(([name, why]) => ({ name, why }))
  if (!res.headers.has('x-frame-options') && !/frame-ancestors/.test(res.headers.get('content-security-policy') || '')) missing.push({ name: 'x-frame-options', why: 'Stops other sites from framing this one' })
  const cookies = res.headers.getSetCookie().filter(cookie => !/;\s*secure/i.test(cookie) || !/;\s*httponly/i.test(cookie)).map(cookie => cookie.split('=')[0])
  return { url: res.url, status: res.status, https: res.url.startsWith('https:'), missing, 'cookies without Secure or HttpOnly': cookies, ...(res.headers.get('server') || res.headers.get('x-powered-by') ? { shows: [res.headers.get('server'), res.headers.get('x-powered-by')].filter(Boolean).join(', ') } : {}) }
}

async function hash({ file, expected }) {
  if (!(await fsp.stat(file).catch(() => null))?.isFile()) throw new Error('"file" is not a file')
  const wanted = expected?.trim().toLowerCase()
  const kind = { 32: 'md5', 40: 'sha1', 64: 'sha256', 128: 'sha512' }[wanted?.length ?? 64]
  if (!kind) throw new Error('"expected" is not an MD5, SHA1, SHA256 or SHA512 value')
  const sum = crypto.createHash(kind)
  await pipeline(fs.createReadStream(file), sum)
  const value = sum.digest('hex')
  return { kind, value, ...(wanted ? { same: value === wanted } : {}) }
}

export const tools = { secrets, packages, headers, hash }
