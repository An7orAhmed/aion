import { httpError } from '../../../core/files.js'
import { broadcast } from '../../../core/ws.js'
import { AndroidDriver, listAndroid, pickAndroid } from './android.js'
import { IosDriver, listIos, pickIos } from './ios.js'
import { Screen } from './screen.js'
import { WebDriver } from './web.js'

const START_WAIT = 90000
const KINDS = ['android', 'ios', 'web']
const sessions = new Map()
const starting = new Map()
const turns = new Map()
let lastUsed = null

const tell = message => broadcast({ type: 'emulator', ...message })
const briefOf = ({ driver }) => ({ kind: driver.kind, id: driver.id, name: driver.name, size: driver.size, ...(driver.kind === 'web' ? { address: driver.address || '' } : {}) })

function drop(id) {
  sessions.delete(id)
  if (lastUsed === id) lastUsed = null
}

export async function listTargets(kind) {
  const faults = {}
  const ask = async (name, list) => kind && kind !== name ? [] : list().catch(error => {
    faults[name] = error.message
    return []
  })
  const [android, ios] = await Promise.all([ask('android', listAndroid), ask('ios', listIos)])
  const web = !kind || kind === 'web' ? [...sessions.values()].filter(({ driver }) => driver.kind === 'web' && !driver.isOver()).map(session => ({ ...briefOf(session), isOn: true })) : []
  const targets = [...android, ...ios, ...web].map(({ udid, at, ...item }) => ({ ...item, isStarting: starting.has(item.id) }))
  return { targets, faults }
}

const startOf = kind => [...starting.values()].find(({ driver }) => driver.kind === kind)

async function connect(driver) {
  const old = sessions.get(driver.id)
  if (old && !old.driver.isOver()) return old
  const key = driver.id
  const going = [...starting].find(([id, entry]) => id === key || entry.driver === driver)
  if (going) return going[1].job
  const entry = { driver, step: 'Starting' }
  starting.set(key, entry)
  entry.job = (async () => {
    try {
      await driver.start(step => {
        entry.step = step
        tell({ act: 'step', kind: driver.kind, step })
      })
      const session = { driver, screen: new Screen(driver) }
      sessions.set(driver.id, session)
      tell({ act: 'on', kind: driver.kind })
      return session
    } catch (error) {
      await driver.leave?.()
      throw error
    } finally {
      starting.delete(key)
    }
  })()
  return entry.job
}

const inTime = (job, ms) => {
  let timer
  return Promise.race([job, new Promise(resolve => (timer = setTimeout(resolve, ms, null)))]).finally(() => clearTimeout(timer))
}

const isCalled = (wanted, item) => !wanted || [item.id, item.name, item.udid].some(text => text?.toLowerCase() === wanted)

async function claim(kind, name, size) {
  const wanted = kind === 'web' ? '' : String(name || '').trim().toLowerCase()
  const useOnly = item => {
    if (!isCalled(wanted, item)) throw httpError(409, `${item.name} is on and only one ${kind} runs at a time. Stop it first with emulator.stop`)
    return item
  }
  const live = startOf(kind)?.driver || [...sessions.values()].find(({ driver }) => driver.kind === kind && !driver.isOver())?.driver
  if (live) return { driver: useOnly(live), isNew: false }
  if (kind === 'web') return { driver: new WebDriver({ id: 'web', size }), isNew: true }
  const [list, pick, Driver] = kind === 'ios' ? [listIos, pickIos, IosDriver] : [listAndroid, pickAndroid, AndroidDriver]
  const on = (await list()).filter(({ isOn }) => isOn)
  const running = on.find(item => isCalled(wanted, item)) || on[0]
  return { driver: new Driver(running ? useOnly(running) : await pick(name)), isNew: true }
}

function begin(kind, name, size) {
  const turn = (turns.get(kind) || Promise.resolve()).then(async () => {
    const claimed = await claim(kind, name, size)
    const job = connect(claimed.driver)
    job.catch(() => {})
    return { ...claimed, job }
  })
  turns.set(kind, turn.catch(() => {}))
  return turn
}

export async function startTarget({ kind, name, url, size, window = true }) {
  if (!KINDS.includes(kind)) throw httpError(400, `kind is ${KINDS.join(', ')}`)
  const { driver, isNew, job } = await begin(kind, name, size)
  const session = await inTime(job, START_WAIT)
  if (!session) return { id: driver.id, state: `${startOf(kind)?.step || 'Starting'}, the first start takes a few minutes. Call emulator.start again to go on` }
  lastUsed = driver.id
  if (kind === 'web' && size && !isNew) await session.screen.inTurn(() => driver.mode({ size }))
  if (url) {
    await session.screen.open({ what: url }).catch(async error => {
      if (kind === 'web' && isNew) await stopTarget(driver.id)
      throw error
    })
  }
  if (window) tell({ act: 'open', target: briefOf(session) })
  return { ...briefOf(session), state: 'ready' }
}

export async function sessionOf(target) {
  const live = [...sessions].filter(([, { driver }]) => !driver.isOver())
  for (const [id, { driver }] of sessions) if (driver.isOver()) drop(id)
  const wanted = String(target || '').trim()
  const found = wanted
    ? live.find(([id]) => id === wanted) || live.filter(([, { driver }]) => driver.kind === wanted.toLowerCase()).pop()
    : live.find(([id]) => id === lastUsed) || (live.length === 1 && live[0])
  if (found) {
    lastUsed = found[0]
    return found[1]
  }
  if (!wanted && live.length) throw httpError(400, `Which one: ${live.map(([id]) => id).join(', ')}`)
  const { targets } = await listTargets()
  const on = targets.filter(({ isOn, id, kind }) => isOn && kind !== 'web' && (!wanted || id === wanted || kind === wanted.toLowerCase()))
  if (on.length !== 1) throw httpError(404, on.length ? `Which one: ${on.map(({ id }) => id).join(', ')}` : `${wanted || 'Nothing'} is ${wanted ? 'not running' : 'running'}, use emulator.start`)
  const session = await inTime(connect(on[0].kind === 'ios' ? new IosDriver(await pickIos(on[0].id)) : new AndroidDriver(on[0])), START_WAIT)
  if (!session) throw httpError(408, 'Still connecting, try again')
  lastUsed = session.driver.id
  return session
}

export async function stopTarget(target) {
  const { driver } = await sessionOf(target)
  await driver.stop()
  drop(driver.id)
  tell({ act: 'close', kind: driver.kind, id: driver.id })
  return `${driver.name} is off`
}

export const leaveAll = () => sessions.forEach(({ driver }) => driver.leave?.())
