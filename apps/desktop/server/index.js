import { httpError } from '../../../core/files.js'
import { closedReason, isDangerous, isRisky } from '../shared/risk.js'
import { forget as forgetGrant, grant, isGranted } from './grants.js'
import { createHelper } from './helper.js'

const PORT = Number(process.env.AION_HOST_PORT) || 9999
const MAX_WAIT = 60
const MAX_PRESSES = 30
const POLL_MS = 500
const REST_MS = 60 * 1000
const FIRST_ASK = 'Let AION Bot work in your apps and websites. It asks again only before it sends, deletes, pays, installs or the like'
let stoppedAt = 0

const helper = createHelper({
  onStop: () => {
    stoppedAt = Date.now()
    forgetGrant()
  }
})
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const labelOf = ({ app, site }) => site ? `${site} in ${app}` : app
const quote = text => `"${text.length > 200 ? `${text.slice(0, 200)}…` : text}"`

async function ready() {
  if (Date.now() - stoppedAt < REST_MS) throw httpError(409, 'The user pressed Stop. Do not go on, ask in the chat')
  const { canControl } = await helper('status')
  if (canControl) return
  await helper('status', { ask: true })
  throw httpError(403, 'macOS does not allow it yet. Ask the user to turn on "AION Bot" in System Settings, Privacy & Security, under "System & App Protection Override" (older macOS: "Accessibility"), then try again')
}

const siteOf = url => {
  if (!url) return ''
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    throw httpError(400, 'The address must start with http:// or https://')
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw httpError(400, 'The address must start with http:// or https://')
  return parsed.host
}

async function placeOfPress({ id }) {
  const ids = id.split(',').map(part => part.trim()).filter(Boolean)
  if (!ids.length || ids.length > MAX_PRESSES) throw httpError(400, `"id" takes 1 to ${MAX_PRESSES} ids`)
  const targets = []
  for (const one of ids) targets.push(await helper('where', { id: one }))
  const [place] = targets
  if (targets.some(({ bundle, site }) => bundle !== place.bundle || site !== place.site)) throw httpError(400, 'Press in one window at a time')
  return { ...place, targets }
}

async function placeOf(op, input) {
  if (op === 'press') return placeOfPress(input)
  if (op === 'open') {
    if (!input.app && !input.url) throw httpError(400, 'Give "app", "url" or both')
    const site = siteOf(input.url)
    const found = await helper('bundle', input)
    if (!found.bundle) throw httpError(404, `No app called ${input.app || 'a browser'} on this computer`)
    return { ...found, site }
  }
  const target = input.id ?? input.window
  return helper('where', /^e\d+$/.test(target) ? { id: target } : { window: target })
}

const SAYS = {
  press: ({ targets }, { how }) => `${how === 'press' ? 'press' : `${how} on`} ${targets.map(({ kind, name }) => `${kind} ${quote(name)}`).join(', ')}`,
  write: ({ kind, name }, { text, enter }) => `write ${quote(text)} in ${kind} ${quote(name)}${enter ? ' and press Enter' : ''}`,
  key: (place, { keys, times }) => `press the keys ${keys}${times > 1 ? ` ${times} times` : ''}`,
  file: (place, { file }) => `give the file ${quote(file)}`,
  menu: (place, { path }) => `use the menu ${quote(path)}`,
  open: (place, { url }) => url ? `open ${url}` : 'open it'
}

async function judge(op, input) {
  await ready()
  const place = await placeOf(op, input)
  const closed = closedReason(place, PORT)
  if (closed) throw httpError(403, `${place.app} is closed for this tool, it is ${closed}`)
  const isNew = !isGranted()
  const does = SAYS[op]?.(place, input)
  const isSensitive = (place.targets || [place]).some(target => isRisky(op, target, input))
  const reason = [isNew && FIRST_ASK, isSensitive && `AION Bot wants to ${does} ${op === 'file' ? 'to' : 'in'} ${labelOf(place)}`].filter(Boolean).join('. ') || null
  const isAlways = isNew || (place.targets || [place]).some(target => isDangerous(op, target, input))
  return { place, isNew, reason, isAlways }
}

async function guarded(op, input, allowed, work) {
  const { place, isNew, reason } = await judge(op, input)
  if (reason && reason !== allowed) throw httpError(409, allowed ? 'The window changed while the user was asked. Look again' : 'The user has to allow this first')
  if (isNew) await grant()
  return work({ shown: `AION Bot works in ${labelOf(place)}` })
}

const direct = op => (input, { allowed } = {}) => guarded(op, input, allowed, options => helper(op, input, options))

async function wait({ window, find, gone, seconds }, { allowed } = {}) {
  if (!(seconds > 0 && seconds <= MAX_WAIT)) throw httpError(400, `"seconds" is up to ${MAX_WAIT}`)
  return guarded('wait', { window }, allowed, async options => {
    const end = Date.now() + seconds * 1000
    while (true) {
      const { items } = await helper('look', { window, find, limit: 10 }, options)
      if (Boolean(items.length) !== gone) return { ok: true, items }
      if (Date.now() >= end) return { ok: false, note: `Still ${gone ? 'there' : 'not there'} after ${seconds} s` }
      await pause(POLL_MS)
    }
  })
}

async function windows() {
  await ready()
  const list = await helper('windows')
  return list.filter(place => !closedReason(place, PORT)).map(({ bundle, ...item }) => item)
}

async function status() {
  const { canControl } = await helper('status')
  return { ready: canControl, allowed: isGranted() }
}

async function forget() {
  await forgetGrant()
  return { ok: true }
}

const OPS = ['look', 'read', 'press', 'write', 'key', 'scroll', 'menu', 'open', 'file']
export const tools = { status, windows, wait, forget, ...Object.fromEntries(OPS.map(op => [op, direct(op)])) }
export const dangers = Object.fromEntries([...OPS, 'wait'].map(op => [op, async input => (await judge(op, input)).isAlways]))
export const asks = Object.fromEntries([...OPS, 'wait'].map(op => [op, async input => (await judge(op, input)).reason]))
