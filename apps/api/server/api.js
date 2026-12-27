import fsp from 'node:fs/promises'
import { dig, fits } from '../../../core/expect.js'
import { AGENT } from '../../../core/web.js'
import { addressOf } from '../../network/server/address.js'
import { hide } from '../../vault/server/vault.js'

const MARK = /\[\[([A-Za-z][\w-]*)\]\]/g
const SECRET = /^[A-Z][A-Z0-9_]+$/
const WAIT_MS = 30000
const MAX_BYTES = 2 * 1024 * 1024
const SHOWN = 8000
const MAX_STEPS = 50
const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'])

const namesIn = text => [...text.matchAll(MARK)].map(([, name]) => name)
const textOf = value => typeof value === 'string' ? value : JSON.stringify(value) ?? ''
const clip = value => {
  const text = textOf(value)
  return text.length > SHOWN ? `${text.slice(0, SHOWN)}… ${text.length - SHOWN} more characters, use "pick"` : value
}

async function readBody(res) {
  const chunks = []
  let size = 0
  for await (const chunk of res.body || []) {
    size += chunk.length
    if (size > MAX_BYTES) throw new Error('The answer is larger than 2 MB')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

function parseBody(data, type) {
  if (!data.length) return undefined
  if (data.includes(0)) return `${data.length} bytes of ${type || 'data'}`
  const text = data.toString('utf8')
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

const reason = (error, host) => error.name === 'TimeoutError' ? `${host} did not answer in time` : error.cause?.code ? `Cannot reach ${host}: ${error.cause.code}` : error.message

export function createApi({ secretFor }) {
  async function request({ url, method = 'GET', headers = {}, body }, values = {}) {
    if (!METHODS.has(method)) throw new Error(`"method" is one of ${[...METHODS].join(', ')}`)
    const hostOf = text => addressOf(text).host
    const sample = url.replace(MARK, 'x')
    if (hostOf(sample) !== hostOf(url.replace(MARK, 'y'))) throw new Error('The host of the link cannot come from a value')
    const { hostname, protocol } = addressOf(sample)
    const bodyText = body === undefined || body === '' ? undefined : textOf(body)
    const names = [...new Set([url, JSON.stringify(headers), bodyText || ''].flatMap(namesIn))]
    const secrets = {}
    for (const name of names) {
      if (Object.hasOwn(values, name)) continue
      if (!SECRET.test(name)) throw new Error(`[[${name}]] has no value`)
      secrets[name] = await secretFor(name, { host: hostname, isEncrypted: protocol === 'https:' })
    }
    const all = { ...values, ...secrets }
    const fill = (text, change = String) => text.replace(MARK, (mark, name) => change(textOf(all[name])))
    const isJson = bodyText !== undefined && (typeof body !== 'string' || /^\s*[[{]/.test(body))
    const sent = { 'user-agent': AGENT, ...(isJson ? { 'content-type': 'application/json' } : {}), ...Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), fill(String(value))])) }
    const started = performance.now()
    let res, data
    try {
      res = await fetch(addressOf(fill(url, encodeURIComponent)), { method, headers: sent, redirect: 'manual', signal: AbortSignal.timeout(WAIT_MS), ...(bodyText === undefined ? {} : { body: fill(bodyText, isJson ? value => JSON.stringify(value).slice(1, -1) : String) }) })
      data = await readBody(res)
    } catch (error) {
      throw new Error(hide(reason(error, hostname), Object.values(secrets)))
    }
    const type = res.headers.get('content-type') || ''
    const out = { status: res.status, ms: Math.round(performance.now() - started), bytes: data.length, type, location: res.headers.get('location') ?? undefined, headers: Object.fromEntries([...res.headers].filter(([key]) => key !== 'set-cookie')), body: parseBody(data, type) }
    return Object.keys(secrets).length ? JSON.parse(hide(JSON.stringify(out), Object.values(secrets))) : out
  }

  async function call({ pick, all = false, ...input }) {
    const { headers, body, ...facts } = await request(input)
    const part = pick ? dig(body, pick) : body
    if (pick && part === undefined) throw new Error(`Nothing at "${pick}", the answer was ${res(facts)} ${textOf(body).slice(0, 300)}`)
    return { ...facts, ...(all ? { headers } : {}), body: clip(part) }
  }
  const res = ({ status }) => `${status}:`

  async function step({ name, url, expect = {}, keep = {}, ...input }, i, base, values) {
    const title = name || `${input.method || 'GET'} ${url}`
    try {
      if (!url) throw new Error('"url" is missing')
      const link = /^https?:\/\//i.test(url) || !base ? url : `${base.replace(/\/$/, '')}/${url.replace(/^\//, '')}`
      const out = await request({ ...input, url: link }, values)
      const wanted = 'status' in expect ? expect : { status: '<400', ...expect }
      const wrong = Object.entries(wanted).filter(([place, value]) => !fits(dig(out, place), value))
      for (const [key, place] of Object.entries(keep)) {
        const value = dig(out, place)
        if (value === undefined) wrong.push([place, 'a value'])
        else values[key] = value
      }
      return { name: title, ok: !wrong.length, status: out.status, ms: out.ms, ...(wrong.length ? { problem: wrong.map(([place, value]) => `${place} is ${textOf(dig(out, place) ?? 'missing').slice(0, 200)}, wanted ${value}`).join('. ') } : {}) }
    } catch (error) {
      return { name: title, ok: false, problem: error.message }
    }
  }

  async function test({ base, steps, file }) {
    const list = steps || (file && JSON.parse(await fsp.readFile(file, 'utf8')))
    if (!Array.isArray(list) || !list.length || list.length > MAX_STEPS) throw new Error(`Give "steps" or a JSON "file" with 1 to ${MAX_STEPS} steps`)
    const values = {}
    const done = []
    for (const [i, item] of list.entries()) done.push(await step(item, i, base, values))
    const failed = done.filter(({ ok }) => !ok).length
    return { result: failed ? 'failed' : 'passed', passed: done.length - failed, failed, steps: done }
  }

  return { get: input => call({ ...input, method: 'GET' }), send: call, test }
}
