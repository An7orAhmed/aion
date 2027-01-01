import fs from 'node:fs'
import { Worker } from 'node:worker_threads'
import * as engine from '../vendor/sim/engine.js'
import { httpError } from '../../../core/files.js'
import { libraryOf } from '../shared/sim/measure.js'
import { parseValue, parseWave } from '../shared/sim/value.js'

const LIMIT_MS = 20000
const MEMORY_MB = 512
const SPAN = { min: 1e-7, max: 100 }
const AIR = { min: -60, max: 150 }
const MAX_POINTS = 200
const MAX_NAMES = 60
const MAX_TEXT = 2000

const fileOf = name => new URL(`../${name}`, import.meta.url)
let loaded = null
let queue = Promise.resolve()

export function loadEngine() {
  if (loaded) return loaded
  engine.initSync({ module: fs.readFileSync(fileOf('vendor/sim/engine_bg.wasm')) })
  loaded = { engine, models: libraryOf(engine), presets: JSON.parse(fs.readFileSync(fileOf('library/sim/presets.json'), 'utf8')) }
  return loaded
}

function readTime(text, label, min) {
  const value = parseValue(text)
  if (value === null || value < min || value > SPAN.max) throw httpError(400, `${label} must be from ${min} to ${SPAN.max} seconds, like 10m`)
  return value
}

function splitText(text, separator) {
  if (text.length > MAX_TEXT) throw httpError(400, 'Too much text')
  const names = text.split(separator).map(item => item.trim()).filter(Boolean)
  if (names.length > MAX_NAMES) throw httpError(400, `At most ${MAX_NAMES} names at once`)
  return names
}

const readPairs = (text, separator, label, read) => Object.fromEntries(splitText(text, separator).map(item => {
  const at = item.lastIndexOf('=')
  const value = at > 0 ? read(item.slice(at + 1).trim()) : null
  if (value === null) throw httpError(400, `Cannot read "${item.slice(0, 60)}", write ${label}`)
  return [item.slice(0, at).trim(), value]
}))

const SEND_TEXT = 200
const readText = text => text && text.length <= SEND_TEXT ? text : null

export function readOptions({ span, from, nets, points, set, feed, leave, send, air }) {
  const celsius = air === undefined || air === '' ? null : Number(air)
  if (celsius !== null && !(celsius >= AIR.min && celsius <= AIR.max)) throw httpError(400, `air must be from ${AIR.min} to ${AIR.max} °C`)
  const count = points ? Number(points) : 0
  if (!Number.isInteger(count) || count < 0 || count > MAX_POINTS) throw httpError(400, `points must be from 0 to ${MAX_POINTS}`)
  return {
    points: count,
    ...(celsius !== null && { celsius }),
    ...(span && { span: readTime(span, 'span', SPAN.min) }),
    ...(from && { from: readTime(from, 'from', 0) }),
    ...(nets && { nets: splitText(nets, ',') }),
    ...(leave && { skip: splitText(leave, ',') }),
    ...(set && { settings: readPairs(set, ',', 'SW1=1', parseValue) }),
    ...(send && { send: readPairs(send, ';', 'U1=hello', readText) }),
    ...(feed && { feeds: readPairs(feed, ';', '12V=12 or IN=sin(0 5 1k)', parseWave) })
  }
}

export const readFirmwareFlags = text => text ? readPairs(text, ';', 'U1=firmware/app.hex', value => value || null) : {}

const runOnce = ({ design, board }, options, limit) => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('./sim-run.js', import.meta.url), { workerData: { design, board, options }, env: {}, resourceLimits: { maxOldGenerationSizeMb: MEMORY_MB } })
  const finish = (settle, value) => {
    clearTimeout(timer)
    worker.terminate()
    settle(value)
  }
  const timer = setTimeout(() => finish(reject, httpError(400, `Not done after ${limit / 1000} s, use a shorter span`)), limit)
  worker.once('message', ({ result, error }) => error === undefined ? finish(resolve, result) : finish(reject, httpError(400, error)))
  worker.once('error', error => finish(reject, error))
  worker.once('exit', () => finish(reject, new Error('Simulator stopped')))
})

export function simulateDesign(design, options, limit = LIMIT_MS, board = null) {
  const done = queue.then(() => runOnce({ design, board }, options, limit))
  queue = done.catch(() => {})
  return done
}
