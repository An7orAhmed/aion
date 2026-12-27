import path from 'node:path'
import { execFile } from 'node:child_process'
import { DATA_DIR, httpError } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'
import { broadcast } from '../../../core/ws.js'
import { createAwake } from './awake.js'
import { createDisplays } from './displays.js'
import { createHelper } from './helper.js'
import { createTweaks } from './tweaks.js'

const MOUSE = { reverse: false, reverseSideways: false, smooth: false, lines: 0, sideButtons: false, clickGap: 0 }
const MOST = { lines: 20, clickGap: 80 }
const MOST_DIM = 80
const PRIVACY = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
const inData = name => path.join(DATA_DIR, 'mac', name)

const changed = () => broadcast({ type: 'changed', topic: 'mac' })
const store = createStore(inData('settings.json'), { mouse: MOUSE, dim: {} })
const helper = createHelper({ onChange: changed })
const displays = createDisplays({ call: helper.call, onChange: changed })
const awake = createAwake({ onChange: changed })
const tweaks = createTweaks({ store: createStore(inData('before.json'), {}) })

const load = async () => {
  const saved = await store.load()
  return { mouse: { ...MOUSE, ...saved.mouse }, dim: saved.dim || {} }
}
const problemOf = work => work.then(value => ({ value }), error => ({ problem: error.message }))

async function mouseState() {
  const { mouse } = await load()
  const { value, problem } = await problemOf(helper.call('trusted'))
  return { ...mouse, working: helper.state() === true, allowed: Boolean(value?.trusted), problem }
}

function readMouse(body) {
  const next = {}
  for (const [key, value] of Object.entries(body)) {
    if (!Object.hasOwn(MOUSE, key)) throw httpError(400, `The mouse has no "${key}"`)
    if (typeof MOUSE[key] === 'boolean') next[key] = value === true || value === 'true'
    else {
      next[key] = Number(value)
      if (!(Number.isInteger(next[key]) && next[key] >= 0 && next[key] <= MOST[key])) throw httpError(400, `"${key}" is 0 to ${MOST[key]}`)
    }
  }
  return next
}

async function save(work) {
  await store.change(work)
  await helper.use(await load())
  changed()
}

async function setMouse(body) {
  const next = readMouse(body)
  await save(saved => void (saved.mouse = { ...MOUSE, ...saved.mouse, ...next }))
  return mouseState()
}

async function setDisplay({ id, what, value }) {
  if (what !== 'dim') return displays.set({ id, what, value })
  const level = Number(value)
  if (!(level >= 0 && level <= MOST_DIM)) throw httpError(400, `"value" is 0 to ${MOST_DIM}`)
  if (!(await displays.list()).some(item => item.id === Number(id))) throw httpError(404, `No display ${id}`)
  await save(saved => {
    saved.dim = { ...saved.dim, [Number(id)]: level }
    if (!level) delete saved.dim[Number(id)]
  })
  return { ok: true }
}

async function listDisplays() {
  const [list, { dim }] = await Promise.all([displays.list(), load()])
  return list.map(item => ({ ...item, dim: dim[item.id] || 0 }))
}

async function allow() {
  await helper.call('trusted', 'ask')
  await new Promise((resolve, reject) => execFile('/usr/bin/open', [PRIVACY], error => error ? reject(error) : resolve()))
  return { ok: true }
}

export function routes(route) {
  route('GET', '/api/mac', async () => ({ mouse: await mouseState(), awake: awake.state(), tweaks: await tweaks.list() }))
  route('GET', '/api/mac/displays', async () => ({ displays: await listDisplays(), trial: displays.waiting() }))
  route('POST', '/api/mac/mouse', ({ body }) => setMouse(body))
  route('POST', '/api/mac/display', ({ body }) => setDisplay(body))
  route('POST', '/api/mac/display/keep', () => displays.keep())
  route('POST', '/api/mac/display/back', () => displays.goBack())
  route('POST', '/api/mac/tweak', async ({ body }) => {
    const out = await tweaks.set(body)
    changed()
    return out
  })
  route('POST', '/api/mac/awake', ({ body }) => awake.set(body))
  route('POST', '/api/mac/allow', () => allow())
}

export const start = async () => helper.use(await load()).catch(error => console.error(`Mac helper: ${error.message}`))
export function stop() {
  displays.goBack().catch(() => {})
  helper.stop()
  awake.stop()
}
