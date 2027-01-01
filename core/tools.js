import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { readActiveManifests, readManifests } from './apps.js'
import { DATA_DIR, atomicWrite, expand, httpError, isSecret, tilde } from './files.js'
import { callHost } from './host.js'
import { callRoute } from './http.js'
import { fill } from './instructions.js'
import { currentPlace, outputState, placeOf } from './output.js'
import { broadcast } from './ws.js'

const APPS = new URL('../apps/', import.meta.url)
const LOG_FILE = path.join(DATA_DIR, 'logs', 'tools.jsonl')
const LOG_MAX = 2 * 1024 * 1024
const APPROVAL_MS = 30 * 60 * 1000
const KEEP_MS = 10 * 60 * 1000
const CLIP = 300
const YES = new Set(['true', 'yes', '1', 'on'])
const NO = new Set(['false', 'no', '0', 'off'])
const HIDDEN = /token|password|secret|key$/i
const SESSION_MS = 12 * 60 * 60 * 1000
const approvals = new Map()
const sessions = new Map()

async function toolsOf(app) {
  const text = await fsp.readFile(new URL(`${app.id}/tools.json`, APPS), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '{}'
    throw error
  })
  const places = Object.fromEntries(Object.entries(outputState().folders).map(([name, dir]) => [name, JSON.stringify(dir).slice(1, -1)]))
  return Object.entries(JSON.parse(fill(text, places))).map(([name, spec]) => ({ input: {}, ...spec, id: `${app.id}.${name}`, name, app }))
}

export const allTools = async () => (await Promise.all((await readActiveManifests()).map(toolsOf))).flat()

const words = text => String(text || '').toLowerCase().match(/[a-z0-9]+/g) || []

const COMMON = new Set('a about all an and any are as at be by can do does for from get give has have how i in is it its let make me my need of on or our please should so some that the then there this to use want was we what when where which who why will with you your'.split(' '))
const FOUND_MAX = 8
const FOUND_SHARE = 0.35

const isNear = (item, word) => word.length > 3 && item.length > 3 && (item.startsWith(word) || word.startsWith(item))
const match = (list, word) => list.includes(word) ? 1 : list.some(item => isNear(item, word)) ? 0.6 : 0
const hit = ({ strong, weak }, word) => Math.max(3 * match(strong, word), match(weak, word))

const brief = ({ id, kind, does, ask }) => ({ id, kind, does, ...(ask ? { ask } : {}) })
const toolEntry = tool => ({ show: brief(tool), strong: words(`${tool.id} ${tool.words || ''}`), weak: words(`${tool.does} ${tool.app.name} ${tool.app.group || ''} ${Object.keys(tool.input).join(' ')}`) })
const appEntry = ({ id, name, does, words: more }) => ({ show: { id, kind: 'app', does }, strong: words(`${id} ${name} ${more || ''}`), weak: words(does) })

export async function findTools(query) {
  const [tools, manifests] = await Promise.all([allTools(), readActiveManifests()])
  if (!words(query).length) return tools.map(brief)
  const wanted = [...new Set(words(query))].filter(word => !COMMON.has(word))
  const entries = [...tools.map(toolEntry), ...manifests.filter(app => app.id !== 'shell' && !app.internal).map(appEntry)]
  const weights = wanted.map(word => Math.log(1 + entries.length / (1 + entries.filter(entry => hit(entry, word)).length)))
  const scored = entries.map(entry => ({ entry, points: wanted.reduce((sum, word, i) => sum + weights[i] * hit(entry, word), 0) })).filter(({ points }) => points).sort((a, b) => b.points - a.points)
  return scored.filter(({ points }) => points >= scored[0].points * FOUND_SHARE).slice(0, FOUND_MAX).map(({ entry }) => entry.show)
}

const quote = value => {
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value)
  return /^[\w./~:@%+,-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`
}
const usage = tool => [tool.id, ...Object.entries(tool.example || {}).map(([key, value]) => `${key}=${quote(value)}`)].join(' ')

export async function toolInfo(id) {
  const tools = await allTools()
  const tool = tools.find(item => item.id === id)
  if (tool) return { ...brief(tool), input: tool.input, example: usage(tool) }
  const off = (await readManifests()).find(app => app.when && id.startsWith(`${app.id}.`) && !tools.some(item => item.app.id === app.id))
  if (off) throw httpError(409, `${off.name} is switched off. The user can switch it on in Settings, General`)
  const near = (await findTools(id)).filter(({ kind }) => kind !== 'app').map(item => item.id)
  throw httpError(404, `No tool ${id}.${near.length ? ` Did you mean: ${near.join(', ')}` : ''}`)
}

const parse = (value, wanted) => {
  if (typeof value !== 'string') return value
  try {
    return JSON.parse(value)
  } catch {
    if (wanted === 'list') return value.split(',').map(item => item.trim()).filter(Boolean)
    throw new Error('must be JSON')
  }
}

const READERS = {
  text: value => typeof value === 'object' ? JSON.stringify(value) : String(value),
  number: value => {
    if (value === '' || !Number.isFinite(Number(value))) throw new Error('must be a number')
    return Number(value)
  },
  yes: value => {
    const word = String(value).toLowerCase()
    if (!YES.has(word) && !NO.has(word)) throw new Error('must be yes or no')
    return YES.has(word)
  },
  path: value => {
    const full = expand(String(value))
    if (!path.isAbsolute(full)) throw new Error('must be a full path or start with ~')
    if (isSecret(full)) throw new Error('is a protected file')
    return currentPlace(path.resolve(full))
  },
  project: value => tilde(READERS.path(value)),
  list: value => {
    const list = parse(value, 'list')
    return Array.isArray(list) ? list : [list]
  },
  numbers: value => {
    const list = (Array.isArray(value) ? value : String(value).replace(/[[\]]/g, '').split(/[\s,;]+/).filter(Boolean)).map(Number)
    if (!list.length || list.some(item => !Number.isFinite(item))) throw new Error('must be a list of numbers')
    return list
  },
  object: value => parse(value)
}

export const INPUT_TYPES = new Set([...Object.keys(READERS), 'choice'])

function readInput(tool, input = {}) {
  const problems = []
  const out = {}
  for (const key of Object.keys(input)) if (!Object.hasOwn(tool.input, key)) problems.push(`"${key}" is not an input`)
  for (const [key, spec] of Object.entries(tool.input)) {
    const value = input[key]
    if (value === undefined || value === null || value === '') {
      if (spec.default !== undefined) out[key] = spec.default
      else if (spec.need) problems.push(`"${key}" is missing: ${spec.does}`)
      continue
    }
    try {
      out[key] = spec.type === 'choice' ? String(value) : READERS[spec.type](value)
      if (spec.type === 'choice' && !spec.options.includes(out[key])) throw new Error(`must be one of ${spec.options.join(', ')}`)
    } catch (error) {
      problems.push(`"${key}" ${error.message}`)
    }
  }
  if (problems.length) throw httpError(400, `${problems.join('. ')}. Inputs: ${Object.keys(tool.input).join(', ') || 'none'}. Example: ${usage(tool)}`)
  return out
}

async function findTool(id) {
  const [appId] = id.split('.')
  const app = (await readActiveManifests()).find(item => item.id === appId)
  const tool = app && (await toolsOf(app)).find(item => item.id === id)
  if (!tool) await toolInfo(id)
  return tool
}

export const checkTool = async (id, input) => readInput(await findTool(id), input)

const dig = (value, place) => place.split('.').reduce((at, key) => at?.[key], value)

function trim(value, { take, keep, find }, input) {
  const list = take ? dig(value, take) : value
  const found = find ? list.find(item => item[find.key] === input[find.input]) : list
  if (find && !found) throw httpError(404, `Nothing found for ${input[find.input]}`)
  if (!keep) return found
  const pick = item => item && typeof item === 'object' ? Object.fromEntries(keep.map(place => [place.split('.').pop(), dig(item, place)]).filter(([, part]) => part !== undefined)) : item
  return Array.isArray(found) ? found.map(pick) : pick(found)
}

async function saveRaw({ data, type }, tool) {
  if (!Buffer.isBuffer(data)) return String(data)
  const file = path.join(placeOf('temp'), 'tools', `${tool.id}-${Date.now()}.${type.split('/')[1].split(/[;+]/)[0]}`)
  await atomicWrite(file, data)
  return { file }
}

async function runRoute(tool, input) {
  const [method, pattern] = tool.api.split(' ')
  const rest = { ...tool.fixed, ...input }
  if (tool.find) delete rest[tool.find.input]
  const pathname = pattern.replace(/:(\w+)/g, (all, key) => {
    const value = rest[key]
    delete rest[key]
    return encodeURIComponent(value)
  })
  const query = Object.fromEntries(Object.entries(rest).map(([key, value]) => [key, value === true ? '1' : value === false ? '' : String(value)]))
  const out = await callRoute(method, pathname, method === 'GET' ? { query } : { body: rest })
  if (out?.__raw) return saveRaw(out.__raw, tool)
  return tool.text ? Buffer.concat(out[tool.text].map(({ d }) => Buffer.from(d, 'base64'))).toString('utf8') : out
}

const CLIP_ALL = 6000
const clip = (value, size = CLIP) => {
  const text = typeof value === 'string' ? value : JSON.stringify(value) ?? ''
  return text.length > size ? `${text.slice(0, size)}…` : text
}
const safe = (input, size) => Object.fromEntries(Object.entries(input || {}).map(([key, value]) => [key, HIDDEN.test(key) ? 'hidden' : clip(value, size)]))
const forUser = item => ({ ...publicApproval(item), input: safe(item.input, item.showAll ? CLIP_ALL : CLIP) })

async function log(entry) {
  await fsp.mkdir(path.dirname(LOG_FILE), { recursive: true })
  const stat = await fsp.stat(LOG_FILE).catch(() => null)
  if (stat?.size > LOG_MAX) await fsp.rename(LOG_FILE, `${LOG_FILE}.1`)
  await fsp.appendFile(LOG_FILE, `${JSON.stringify(entry)}\n`, { mode: 0o600 })
}

async function perform(tool, input, by, run, allowed) {
  const at = Date.now()
  const done = (ok, error) => log({ at, tool: tool.id, kind: tool.kind, by, ok, ms: Date.now() - at, input: safe(input), ...(error ? { error: clip(error) } : {}) }).catch(console.error)
  try {
    const raw = tool.app.host === 'process' ? await callHost(tool.app.id, tool.app.server, tool.name, input, { timeout: tool.seconds ? tool.seconds * 1000 : undefined, context: { run, allowed }, isWork: tool.kind === 'act' }) : await runRoute(tool, input)
    done(true)
    return trim(raw, tool, input)
  } catch (error) {
    done(false, error.message)
    throw error
  }
}

const publicApproval = ({ id, tool, does, input, by, at, status, result, error, opens }) => ({ id, tool, does, input, by, at, status, result, error, opens })
const announce = item => broadcast({ type: 'approval', approval: { ...forUser(item), result: undefined } })

const isOpen = run => Boolean(run) && Date.now() - (sessions.get(run) ?? -Infinity) < SESSION_MS

async function isAlwaysAsked(tool, input, run) {
  if (tool.ask === 'sometimes') return callHost(tool.app.id, tool.app.server, tool.name, input, { part: 'dangers', context: { run } })
  if (typeof tool.always === 'object') return Object.entries(tool.always).some(([key, value]) => input[key] === value)
  return tool.always === true
}

function askUser(tool, input, by, run, { reason, opens }) {
  const item = { id: crypto.randomBytes(5).toString('hex'), tool: tool.id, does: reason || tool.does, showAll: tool.showAll, input, by, opens, at: Date.now(), status: 'waiting' }
  item.finished = new Promise(resolve => {
    item.finish = async allow => {
      clearTimeout(item.timer)
      item.status = allow ? 'running' : 'declined'
      announce(item)
      if (allow) {
        if (opens) sessions.set(run, Date.now())
        try {
          item.result = await perform(tool, input, by, run, reason)
          item.status = 'done'
        } catch (error) {
          item.error = error.message
          item.status = 'failed'
        }
        announce(item)
      } else log({ at: Date.now(), tool: tool.id, kind: tool.kind, by, ok: false, ms: 0, input: safe(input), error: 'Declined' }).catch(console.error)
      setTimeout(() => approvals.delete(item.id), KEEP_MS).unref()
      resolve()
    }
  })
  item.timer = setTimeout(() => item.finish(false), APPROVAL_MS).unref()
  approvals.set(item.id, item)
  announce(item)
  return item
}

const approvalOf = id => {
  const item = approvals.get(id)
  if (!item) throw httpError(404, 'This approval is gone')
  return item
}

export const listApprovals = () => [...approvals.values()].filter(({ status }) => status === 'waiting').map(forUser)

export async function waitApproval(id, seconds = 0) {
  const item = approvalOf(id)
  let timer
  if (seconds > 0) await Promise.race([item.finished, new Promise(resolve => (timer = setTimeout(resolve, Math.min(seconds, 50) * 1000)))])
  clearTimeout(timer)
  return publicApproval(item)
}

export function decide(id, allow) {
  const item = approvalOf(id)
  if (item.status !== 'waiting') throw httpError(409, `Already ${item.status}`)
  item.finish(Boolean(allow))
  return { ok: true }
}

export async function runTool(id, input, { by = 'agent', run } = {}) {
  const tool = await findTool(id)
  const ready = readInput(tool, input)
  const reason = tool.ask === 'sometimes' ? await callHost(tool.app.id, tool.app.server, tool.name, ready, { part: 'asks', context: { run } }) : null
  if (reason || tool.ask === true) {
    const isAlways = await isAlwaysAsked(tool, ready, run)
    if (isAlways || !isOpen(run)) return { approval: askUser(tool, ready, by, run, { reason, opens: Boolean(run) && !isAlways }).id }
  }
  return { result: await perform(tool, ready, by, run, reason) }
}
