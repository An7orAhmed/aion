import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { httpError } from '../../../core/files.js'
import { IS_MAC } from '../../../core/platform.js'
import { DEVICE_MS } from './access.js'

const APPS_DIR = fileURLToPath(new URL('../../', import.meta.url))
const COOKIE = 'aion_phone'
const MAX_BODY = 200 * 1024
const LOOK_MS = 20 * 1000
const RETRY_MS = 5000
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }
const FILES = new Map([
  ['/', 'phone/ui/mobile/index.html'],
  ...['phone/ui/mobile/app.js', 'phone/ui/mobile/text.js', 'phone/ui/mobile/project.js', 'phone/ui/mobile/mobile.css', 'shell/ui/icons.js', 'shell/ui/brands.js', 'shell/ui/favicon.svg', 'ai-agents/shared/companion.js', 'ai-agents/shared/limits.js', 'ai-agents/shared/face.js'].map(file => [`/apps/${file}`, file])
])
const HEADERS = {
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'"
}

const near = new net.BlockList()
for (const [address, bits] of [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['127.0.0.0', 8]]) near.addSubnet(address, bits)
export const isNear = address => net.isIPv4(address || '') && near.check(address)

const VIRTUAL = /^(utun|bridge|vmnet|awdl|llw|docker|veth|tun|tap)/
export function lanAddress(all = os.networkInterfaces()) {
  const list = Object.entries(all).flatMap(([name, items]) => items.filter(item => item.family === 'IPv4' && !item.internal && isNear(item.address)).map(({ address }) => ({ name, address })))
  return list.filter(({ name }) => !VIRTUAL.test(name)).sort((a, b) => a.name.localeCompare(b.name))[0]?.address || null
}

const cookieOf = req => (req.headers.cookie || '').split(/;\s*/).find(part => part.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1)

async function readBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    if ((size += chunk.length) > MAX_BODY) throw httpError(413, 'Message is too long')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') || {}
  } catch {
    throw httpError(400, 'Invalid JSON body')
  }
}

function decode(text) {
  try {
    return decodeURIComponent(text)
  } catch {
    throw httpError(400, 'Bad address')
  }
}

export function phoneHandler({ access, api, hosts }) {
  const answer = async (req, res) => {
    if (!isNear(req.socket.remoteAddress)) throw httpError(403, 'Only for the local network')
    const host = req.headers.host || ''
    if (!hosts().has(host)) throw httpError(421, 'Bad host')
    const { pathname, searchParams: query } = new URL(req.url, `http://${host}`)
    if (!pathname.startsWith('/api/')) {
      const file = req.method === 'GET' && FILES.get(pathname)
      if (!file) throw httpError(404, 'Not found')
      res.writeHead(200, { ...HEADERS, 'content-type': TYPES[path.extname(file)] })
      return res.end(await fsp.readFile(path.join(APPS_DIR, file)))
    }
    const isPost = req.method === 'POST'
    if (!isPost && req.method !== 'GET') throw httpError(405, 'Not allowed')
    if (isPost && (req.headers['x-aion'] !== '1' || (req.headers.origin && req.headers.origin !== `http://${host}`))) throw httpError(403, 'Bad origin')
    const send = (data, headers = {}) => {
      res.writeHead(200, { ...HEADERS, ...headers, 'content-type': 'application/json' })
      res.end(JSON.stringify(data))
    }
    if (isPost && pathname === '/api/pair') {
      const { token, device } = await access.pair(await readBody(req))
      return send(device, { 'set-cookie': `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DEVICE_MS / 1000}` })
    }
    if (!await access.check(cookieOf(req))) throw httpError(401, 'Pair this phone first')
    const [, , area, name = '', step = ''] = pathname.split('/')
    const id = decode(name)
    const place = `${req.method} ${[area, id && ':id', step].filter(Boolean).join('/')}`
    const work = Object.hasOwn(api, place) && api[place]
    if (!work) throw httpError(404, 'Not found')
    return send(await work({ id, query, body: isPost ? await readBody(req) : {} }))
  }
  return (req, res) => answer(req, res).catch(error => {
    if (!error.status) console.error('Phone', error)
    if (res.headersSent) return res.destroy()
    res.writeHead(error.status || 500, { ...HEADERS, 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: error.status ? error.message : 'Something went wrong' }))
  })
}

const AVAHI = '/usr/bin/avahi-publish'
export function announceCommand({ name, port, address, isMac = IS_MAC }) {
  if (isMac) return ['/usr/bin/dns-sd', ['-P', 'AION', '_http._tcp', 'local', String(port), name, address]]
  return fs.existsSync(AVAHI) ? [AVAHI, ['-a', '-R', name, address]] : null
}

export function createAnnouncer({ name, findAddress = lanAddress, start = spawn }) {
  let child = null
  let address = null
  let timer = null
  let port = 0

  const drop = () => {
    child?.removeAllListeners('exit')
    child?.kill()
    child = null
  }
  const look = () => {
    const next = findAddress()
    if (child && next === address) return
    drop()
    address = next
    const command = address && announceCommand({ name, port, address })
    if (!command) return
    child = start(...command, { stdio: 'ignore' })
    const lost = () => (child = null)
    child.once('error', lost)
    child.once('exit', () => {
      lost()
      setTimeout(() => timer && look(), RETRY_MS).unref()
    })
  }
  return {
    start(onPort) {
      port = onPort
      timer = setInterval(look, LOOK_MS)
      timer.unref()
      look()
    },
    stop() {
      clearInterval(timer)
      timer = null
      drop()
    },
    isOn: () => Boolean(child)
  }
}

const listen = (handler, port) => new Promise((resolve, reject) => {
  const server = http.createServer({ requestTimeout: 30000, headersTimeout: 10000 }, handler)
  server.maxConnections = 100
  server.once('error', reject)
  server.listen(port, '0.0.0.0', () => resolve(server))
})

export function createLan({ access, api, name = 'aion.local', ports, announcer = createAnnouncer({ name }) }) {
  let server = null
  let problem = ''
  const port = () => server?.address()?.port
  const withPort = host => port() === 80 ? host : `${host}:${port()}`
  const hosts = () => new Set([name, os.hostname(), lanAddress(), '127.0.0.1'].filter(Boolean).map(withPort))
  const handler = phoneHandler({ access, api, hosts })
  return {
    async start() {
      if (server) return
      for (const wanted of ports) {
        server = await listen(handler, wanted).catch(error => void (problem = error.message))
        if (server) break
      }
      if (!server) return
      problem = ''
      announcer.start(port())
    },
    stop() {
      announcer.stop()
      server?.close()
      server?.closeAllConnections()
      server = null
    },
    status() {
      const address = server && lanAddress()
      return { running: Boolean(server), named: announcer.isOn(), url: server ? `http://${withPort(name)}` : '', direct: address ? `http://${withPort(address)}` : '', problem }
    }
  }
}
