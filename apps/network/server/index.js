import dns from 'node:dns/promises'
import net from 'node:net'
import os from 'node:os'
import tls from 'node:tls'
import { AGENT } from '../../../core/web.js'
import { addressOf } from './address.js'
import { readPage, shotPage } from './page.js'

const WAIT_MS = 10000
const MAX_HOPS = 6
const MAX_SITES = 20
const PAGE_BYTES = 200000
const DAY = 24 * 60 * 60 * 1000
const hostOf = text => {
  const host = /:\/\//.test(text) ? new URL(text).hostname : text.trim()
  if (!/^[\w.:-]+$/.test(host) || host.startsWith('-')) throw new Error('"host" looks like example.com')
  return host
}
const reason = error => error.name === 'TimeoutError' ? 'No answer in time' : error.cause?.code || error.code || error.message

const certificate = (host, port = 443) => new Promise((resolve, reject) => {
  const socket = tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }), rejectUnauthorized: false, timeout: WAIT_MS }, () => {
    const { subject, issuer, valid_to: ends } = socket.getPeerCertificate()
    const days = Math.floor((new Date(ends) - Date.now()) / DAY)
    resolve({ valid: socket.authorized, ...(socket.authorized ? {} : { problem: String(socket.authorizationError) }), for: subject?.CN, by: issuer?.O || issuer?.CN, ends: new Date(ends).toISOString().slice(0, 10), 'days left': days, ...(days < 21 ? { warning: 'Renew it soon' } : {}) })
    socket.destroy()
  })
  socket.on('timeout', () => socket.destroy(new Error('No answer in time')))
  socket.on('error', reject)
})

async function headOf(res) {
  const chunks = []
  let size = 0
  for await (const chunk of res.body || []) {
    chunks.push(chunk)
    size += chunk.length
    if (size > PAGE_BYTES) break
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function site({ url }) {
  let address = addressOf(url)
  const hops = []
  const started = performance.now()
  try {
    while (true) {
      const res = await fetch(address, { redirect: 'manual', headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(WAIT_MS) })
      const ms = Math.round(performance.now() - started)
      const next = res.status >= 300 && res.status < 400 && res.headers.get('location')
      if (next) {
        await res.body?.cancel()
        hops.push(`${res.status} ${address.href}`)
        if (hops.length > MAX_HOPS) return { url: address.href, up: false, problem: 'Too many redirects', redirects: hops }
        address = new URL(next, address)
        continue
      }
      const type = res.headers.get('content-type') || ''
      const page = /html/.test(type) ? await headOf(res) : (await res.body?.cancel(), '')
      const title = page.match(/<title[^>]*>([^<]*)/i)?.[1].trim()
      return { url: address.href, up: res.ok, status: res.status, ms, type, ...(title ? { title } : {}), ...(hops.length ? { redirects: hops } : {}), ...(address.protocol === 'https:' ? { certificate: await certificate(address.hostname.replace(/^\[|\]$/g, ''), Number(address.port) || 443).catch(error => ({ problem: reason(error) })) } : {}) }
    }
  } catch (error) {
    return { url: address.href, up: false, problem: reason(error), ...(hops.length ? { redirects: hops } : {}) }
  }
}

async function sites({ urls }) {
  if (urls.length > MAX_SITES) throw new Error(`Up to ${MAX_SITES} sites at once`)
  const list = await Promise.all(urls.map(url => site({ url: String(url) })))
  return { up: list.filter(({ up }) => up).length, down: list.filter(({ up }) => !up).map(({ url }) => url), sites: list.map(({ url, up, status, ms, problem, certificate: cert }) => ({ url, up, status, ms, problem, 'certificate days left': cert?.['days left'] })) }
}

async function lookup({ host }) {
  const name = hostOf(host)
  const kinds = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'TXT']
  const resolver = new dns.Resolver({ timeout: 4000, tries: 2 })
  const answers = await Promise.all(kinds.map(kind => resolver.resolve(name, kind).catch(error => {
    if (['ENODATA', 'ENOTFOUND'].includes(error.code)) return []
    return [`failed: ${error.code}`]
  })))
  const shown = Object.fromEntries(kinds.map((kind, i) => [kind, answers[i].map(item => Array.isArray(item) ? item.join('') : item.exchange ? `${item.priority} ${item.exchange}` : item)]).filter(([, list]) => list.length))
  if (!Object.keys(shown).length) throw new Error(`No records for ${name}`)
  return shown
}

const port = ({ host, port: number, wait }) => new Promise((resolve, reject) => {
  const name = hostOf(host)
  if (!Number.isInteger(number) || number < 1 || number > 65535) return reject(new Error('"port" is 1 to 65535'))
  const started = performance.now()
  const socket = net.connect({ host: name, port: number, timeout: Math.min(Math.max(wait, 0.2), 30) * 1000 })
  const end = facts => {
    socket.destroy()
    resolve({ host: name, port: number, ...facts })
  }
  socket.on('connect', () => end({ open: true, ms: Math.round(performance.now() - started) }))
  socket.on('timeout', () => end({ open: false, problem: 'No answer, a firewall may block it' }))
  socket.on('error', error => end({ open: false, problem: error.code === 'ECONNREFUSED' ? 'The computer answers, nothing listens on this port' : reason(error) }))
})

const addresses = () => Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.filter(({ internal, family }) => !internal && family === 'IPv4').map(({ address, netmask }) => ({ name, address, mask: netmask })))

const read = async input => readPage({ ...input, url: addressOf(input.url) })
const shot = async input => shotPage({ ...input, url: addressOf(input.url) })

export const tools = { site, sites, lookup, port, addresses, read, shot }
