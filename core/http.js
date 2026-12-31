import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { promisify } from 'node:util'
import { httpError } from './files.js'

export const PORT = Number(process.env.PORT || 9999)
export const HOST = '127.0.0.1'
export const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`])
export const BIG_BODY = 30 * 1024 * 1024
const DEFAULT_BODY = 4 * 1024 * 1024
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm' }
const COMPRESSIBLE = /^(text\/|application\/(json|wasm)|image\/svg\+xml)/
const MIN_GZIP = 1024
const STATIC_CACHE_MAX = 64
export const isPhone = ({ headers }) => /iPhone|iPad|Android/.test(headers['user-agent'] || '')
const APP_CSP = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; connect-src 'self' ws://localhost:${PORT} ws://127.0.0.1:${PORT}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'`
const SVG_CSP = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"

const OTHER_SITES = new Set(['cross-site', 'same-site'])
const isOwn = origin => ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ''))

const gzip = promisify(zlib.gzip)
const staticCache = new Map()
const exactRoutes = new Map()
const paramRoutes = []
const sleeping = []

export function route(method, pattern, handler, options = {}) {
  const entry = { method, pattern, parts: pattern.split('/'), handler, options }
  if (pattern.includes(':')) return paramRoutes.push(entry)
  const key = `${method} ${pattern}`
  if (exactRoutes.has(key)) throw new Error(`Route ${key} is taken`)
  exactRoutes.set(key, entry)
}

function match(parts, u) {
  if (parts.length !== u.length) return null
  const params = {}
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith(':')) params[parts[i].slice(1)] = decodePart(u[i])
    else if (parts[i] !== u[i]) return null
  }
  return params
}

export function decodePart(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    throw httpError(400, 'Bad address')
  }
}

export const onFirstUse = (prefixes, load) => sleeping.push(...prefixes.map(prefix => ({ prefix, load })))

const owns = (prefix, pathname) => pathname === prefix || pathname.startsWith(`${prefix}/`)

async function findRoute(method, pathname) {
  const app = sleeping.find(({ prefix }) => owns(prefix, pathname))
  if (app) await app.load()
  return readyRoute(method, pathname)
}

export async function callRoute(method, pathname, { query = {}, body = {} } = {}) {
  const { handler, options, params } = await findRoute(method, pathname)
  if (options.stream || options.rawBody) throw httpError(400, 'This route streams, open it in the browser')
  return handler({ params, query: new URLSearchParams(query), body, req: { headers: { host: `localhost:${PORT}` } } })
}

function readyRoute(method, pathname) {
  const exact = exactRoutes.get(`${method} ${pathname}`)
  if (exact) return { ...exact, params: {} }
  const u = pathname.split('/')
  for (const entry of paramRoutes) {
    if (entry.method !== method) continue
    const params = match(entry.parts, u)
    if (params) return { ...entry, params }
  }
  throw httpError(404, 'Not found')
}

export async function readBytes(req, limit = DEFAULT_BODY) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw httpError(413, 'Body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readBody(req, limit) {
  const raw = (await readBytes(req, limit)).toString('utf8')
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw httpError(400, 'Invalid JSON body')
  }
}

const accepts = (req, type, size) => size > MIN_GZIP && COMPRESSIBLE.test(type) && /\bgzip\b/i.test(req.headers['accept-encoding'] || '')

const baseHeaders = (type, csp, cacheControl) => ({
  'content-type': type,
  'cache-control': cacheControl,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': csp
})

export async function send(req, res, status, data, type = 'application/json', { sandbox = false } = {}) {
  let body = type === 'application/json' ? Buffer.from(JSON.stringify(data)) : Buffer.isBuffer(data) ? data : Buffer.from(data)
  const headers = baseHeaders(type, sandbox ? SVG_CSP : APP_CSP, 'no-store')
  if (accepts(req, type, body.length)) {
    body = await gzip(body)
    headers['content-encoding'] = 'gzip'
    headers.vary = 'accept-encoding'
  }
  headers['content-length'] = body.length
  res.writeHead(status, headers)
  res.end(body)
}

async function sendCached(req, res, type, etag, key, load, size) {
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, 'cache-control': 'no-cache' })
    return res.end()
  }
  const zipped = accepts(req, type, size)
  const cacheKey = `${key}:${etag}:${zipped ? 'gz' : 'raw'}`
  let body = staticCache.get(cacheKey)
  if (!body) {
    const raw = await load()
    body = zipped ? await gzip(raw) : raw
    if (staticCache.size >= STATIC_CACHE_MAX) staticCache.delete(staticCache.keys().next().value)
    staticCache.set(cacheKey, body)
  }
  const headers = { ...baseHeaders(type, APP_CSP, 'no-cache'), etag, 'content-length': body.length }
  if (zipped) Object.assign(headers, { 'content-encoding': 'gzip', vary: 'accept-encoding' })
  res.writeHead(200, headers)
  res.end(body)
}

async function sendFile(req, res, full) {
  const stat = await fsp.stat(full).catch(() => null)
  if (!stat?.isFile()) throw httpError(404, 'Not found')
  const etag = `W/"${Math.trunc(stat.mtimeMs).toString(36)}-${stat.size.toString(36)}"`
  return sendCached(req, res, MIME[path.extname(full)] || 'application/octet-stream', etag, full, () => fsp.readFile(full), stat.size)
}

function sendText(req, res, text, type) {
  const body = Buffer.from(text)
  const etag = `"${crypto.createHash('sha1').update(body).digest('base64url')}"`
  return sendCached(req, res, type, etag, type, () => body, body.length)
}

export function addressOf(req) {
  const base = `http://${req.headers.host}`
  if (!URL.canParse(req.url, base)) throw httpError(400, 'Bad address')
  return new URL(req.url, base)
}

export function requestHandler(site) {
  return async (req, res) => {
    try {
      if (!ALLOWED_HOSTS.has(req.headers.host || '')) throw httpError(421, 'Bad host')
      if (isPhone(req)) throw httpError(403, 'AION is closed for test phones')
      const url = addressOf(req)
      if (req.method !== 'GET') {
        const origin = req.headers.origin
        if (origin && !isOwn(origin)) throw httpError(403, 'Bad origin')
        if (req.headers['x-aion'] !== '1') throw httpError(403, 'Missing header')
      }
      if (!url.pathname.startsWith('/api/')) {
        const asset = await site(url.pathname)
        return asset.file ? await sendFile(req, res, asset.file) : await sendText(req, res, asset.text, asset.type)
      }
      const { handler, options, params } = await findRoute(req.method, url.pathname)
      if (OTHER_SITES.has(req.headers['sec-fetch-site']) && !(options.landing && req.headers['sec-fetch-mode'] === 'navigate')) throw httpError(403, 'AION is closed for other sites')
      if (options.person && !req.headers.origin) throw httpError(403, 'Only the user can answer this, in the AION window')
      const query = url.searchParams
      if (options.stream) return await handler({ req, res, params, query })
      const body = req.method === 'GET' || options.rawBody ? {} : await readBody(req, options.maxBody)
      const out = await handler({ params, query, body, req })
      if (out?.__raw) return await send(req, res, 200, out.__raw.data, out.__raw.type, { sandbox: Boolean(out.__raw.sandbox) })
      return await send(req, res, 200, out)
    } catch (e) {
      if (!e.status) console.error(e)
      if (res.headersSent) return res.destroy()
      await send(req, res, e.status || 500, { ...(e.extra || {}), error: e.message })
    }
  }
}
