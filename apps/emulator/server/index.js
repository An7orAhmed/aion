import fs from 'node:fs'
import path from 'node:path'
import { IS_MAC } from '../../../core/platform.js'
import { expand, httpError, isSecret } from '../../../core/files.js'
import { layoutProblems } from './layout.js'
import { takePicture } from './picture.js'
import { leaveAll, listTargets, sessionOf, startTarget, stopTarget } from './sessions.js'
import { kindsOn, setupOf } from './setup.js'
import { readSteps, runSteps } from './steps.js'
import { closeViewers, openViewer, wakeViewers } from './viewer.js'
import { isOwnPage } from './web.js'

const LOG_LINES = 30
const LINE = 220

function thingToOpen(what) {
  const text = String(what ?? '').trim()
  if (!text) throw httpError(400, 'Give a link, an app id or an app file')
  if (/\.(app\/?|apk)$/i.test(text) && !/^[a-z][\w+.-]*:\/\//i.test(text)) {
    const file = path.resolve(expand(text))
    if (isSecret(file) || !fs.existsSync(file)) throw httpError(404, 'No such app file')
    return file
  }
  if (isOwnPage(/:\/\//.test(text) ? text : `http://${text}`)) throw httpError(403, 'AION itself is closed here, use the control tools')
  if (text.startsWith('-')) throw httpError(400, 'Bad app id')
  return text
}

const withScreen = work => async ({ body: { target, ...input } }) => {
  const { screen } = await sessionOf(target)
  wakeViewers()
  try {
    return await work(screen, input)
  } finally {
    wakeViewers()
  }
}

async function check({ body: { target } }) {
  const { driver, screen } = await sessionOf(target)
  const found = await screen.inTurn(async () => [...await driver.layout?.() || [], ...layoutProblems(await screen.read(), driver.smallest)])
  return found.length ? `${found.length} problems\n${found.join('\n')}` : 'No layout problems found. Colors and style need emulator.shot'
}

export function shortLog(lines) {
  const seen = new Map()
  for (const line of lines) {
    const face = line.replace(/\d+/g, '#')
    const { count = 0 } = seen.get(face) || {}
    seen.delete(face)
    seen.set(face, { line, count: count + 1 })
  }
  return [...seen.values()].slice(-LOG_LINES).map(({ line, count }) => `${line.slice(0, LINE)}${count > 1 ? ` (${count} times)` : ''}`).join('\n')
}

async function logs({ body: { target, find } }) {
  const { driver, screen } = await sessionOf(target)
  const lines = await screen.inTurn(async () => {
    await driver.look()
    return driver.logs()
  })
  const wanted = String(find || '').toLowerCase()
  return shortLog(lines.filter(line => line.toLowerCase().includes(wanted))) || 'No errors'
}

async function run({ body: { target, ...input } }) {
  const steps = (await readSteps(input)).map(step => step.open === undefined ? step : { ...step, open: thingToOpen(step.open) })
  const { screen } = await sessionOf(target)
  wakeViewers()
  return runSteps(screen, steps)
}

export function routes(route) {
  route('GET', '/api/emulator', ({ query }) => listTargets(query.get('kind')))
  route('GET', '/api/emulator/kinds', () => kindsOn(IS_MAC))
  route('GET', '/api/emulator/setup', ({ query }) => setupOf(query.get('kind')))
  route('POST', '/api/emulator/start', ({ body }) => startTarget({ ...body, ...(body.url ? { url: thingToOpen(body.url) } : {}) }))
  route('POST', '/api/emulator/stop', ({ body }) => stopTarget(body.target))
  route('POST', '/api/emulator/open', withScreen((screen, { what, fresh }) => screen.open({ what: thingToOpen(what), fresh })))
  route('POST', '/api/emulator/look', withScreen((screen, input) => screen.look(input)))
  route('POST', '/api/emulator/press', withScreen((screen, input) => screen.press(input)))
  route('POST', '/api/emulator/write', withScreen((screen, input) => screen.write(input)))
  route('POST', '/api/emulator/scroll', withScreen((screen, input) => screen.scroll(input)))
  route('POST', '/api/emulator/key', withScreen((screen, input) => screen.key(input)))
  route('POST', '/api/emulator/wait', withScreen((screen, input) => screen.wait(input)))
  route('POST', '/api/emulator/mode', withScreen((screen, input) => screen.mode(input)))
  route('POST', '/api/emulator/shot', async ({ body: { target, ...input } }) => takePicture(await sessionOf(target), input))
  route('POST', '/api/emulator/check', check)
  route('POST', '/api/emulator/logs', logs)
  route('POST', '/api/emulator/run', run)
}

export const sockets = { '/ws/emulator': openViewer }

export function stop() {
  closeViewers()
  leaveAll()
}
