import { httpError } from '../../../core/files.js'
import { broadcast } from '../../../core/ws.js'
import { AndroidDriver, listAndroid, pickAndroid } from './android.js'
import { IosDriver, listIos, pickIos } from './ios.js'
import { Screen } from './screen.js'
import { WebDriver } from './web.js'

const START_WAIT = 90000
const KINDS = ['android', 'ios', 'web']
const MOST_WEB = 6
const sessions = new Map()
const starting = new Map()
let webCount = 0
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

async function connect(driver) {
  const old = sessions.get(driver.id)
  if (old && !old.driver.isOver()) return old
  const key = driver.id
  if (starting.has(key)) return starting.get(key).job
  const entry = { driver, step: 'Starting' }
  starting.set(key, entry)
  entry.job = (async () => {
    try {
      await driver.start(step => {
        entry.step = step
        tell({ act: 'step', id: key, step })
      })
      const session = { driver, screen: new Screen(driver) }
      sessions.set(driver.id, session)
      return session
    } catch (error) {
      await driver.leave?.()
      throw error
    } finally {
      starting.delete(key)
      tell({ act: 'changed' })
    }
  })()
  return entry.job
}

const inTime = (job, ms) => {
  let timer
  return Promise.race([job, new Promise(resolve => (timer = setTimeout(resolve, ms, null)))]).finally(() => clearTimeout(timer))
}

export async function startTarget({ kind, name, url, size, window = true }) {
  if (!KINDS.includes(kind)) throw httpError(400, `kind is ${KINDS.join(', ')}`)
  let driver
  const wanted = String(name || '').trim().toLowerCase()
  const going = kind === 'web' ? null : [...starting.values()].find(({ driver: item }) => item.kind === kind && (!wanted || [item.id, item.name].some(text => text.toLowerCase() === wanted)))
  if (going) driver = going.driver
  else if (kind === 'web') {
    const open = [...sessions.values()].filter(({ driver: item }) => item.kind === 'web')
    if (open.length >= MOST_WEB) throw httpError(409, `${MOST_WEB} web pages are open, stop one first`)
    driver = new WebDriver({ id: `web-${++webCount}`, size })
  } else driver = kind === 'ios' ? new IosDriver(await pickIos(name)) : new AndroidDriver(await pickAndroid(name))
  const key = driver.id
  const job = connect(driver)
  tell({ act: 'changed' })
  const session = await inTime(job, START_WAIT)
  if (!session) {
    job.catch(() => {})
    return { id: key, state: `${starting.get(key)?.step || 'Starting'}, the first start takes a few minutes. Call emulator.start again to go on` }
  }
  lastUsed = session.driver.id
  if (url) {
    await session.screen.open({ what: url }).catch(async error => {
      if (kind === 'web') await stopTarget(session.driver.id)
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
  tell({ act: 'close', id: driver.id })
  return `${driver.name} is off`
}

export const leaveAll = () => sessions.forEach(({ driver }) => driver.leave?.())
