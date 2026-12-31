import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { DATA_DIR, httpError } from '../../../core/files.js'
import { IS_MAC, childEnv } from '../../../core/platform.js'
import { plain } from './screen.js'

const exec = promisify(execFile)
const SOURCE = fileURLToPath(new URL('../ios', import.meta.url))
const CACHE = path.join(DATA_DIR, 'cache', 'ios-eye')
const HOME_APP = 'com.apple.springboard'
const OWN_APP = 'local.aion.eye'
const CALL_MS = 40000
const START_MS = 240000
const FRAME_WIDTH = 600
const CRASHES = path.join(os.userInfo().homedir, 'Library', 'Logs', 'DiagnosticReports')
const BARS = 130
const TURN_MS = 5000
const CRASH_FRAMES = 8
const KINDS = { 9: 'button', 10: 'switch', 12: 'switch', 14: 'choice', 16: 'button', 17: 'button', 33: 'slider', 38: 'choice', 39: 'choice', 40: 'switch', 41: 'switch', 42: 'link', 43: 'image', 44: 'button', 45: 'field', 48: 'text', 49: 'field', 50: 'field', 52: 'field', 54: 'button', 75: 'row' }
const [ALERT, KEYBOARD, NAV_BAR, TAB_BAR, SCROLL_BAR, STATUS_BAR, SWITCH, SECRET, CELL] = [7, 19, 21, 22, 47, 25, 40, 50, 75]
const WHOLE = new Set([9, 10, 12, 14, 16, 17, 33, 39, 40, 41, 42, 44, 45, 49, 50, 52, 54])
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export const simctl = async (args, options = {}) => {
  if (!IS_MAC) throw httpError(424, 'The iPhone simulator needs a Mac')
  try {
    return (await exec('xcrun', ['simctl', ...args], { timeout: 120000, maxBuffer: 64 * 1024 * 1024, ...options })).stdout
  } catch (error) {
    const text = String(error.stderr || error.message)
    if (/unable to find utility|not a developer tool|requires Xcode/i.test(text)) throw httpError(424, 'Install Xcode from the App Store for the iPhone simulator')
    throw httpError(502, text.split('\n').map(line => line.trim()).filter(line => line && !/^An error was encountered/.test(line)).slice(0, 2).join(' ') || 'The simulator did not answer')
  }
}

export async function listIos() {
  if (!IS_MAC) return []
  const { devices } = JSON.parse(await simctl(['list', 'devices', 'available', '-j']))
  return Object.entries(devices).flatMap(([runtime, list]) => list.map(({ udid, name, state, lastBootedAt }) => ({
    kind: 'ios', id: `ios-${udid.slice(0, 8)}`, udid, name, system: runtime.split('.').pop().replace('-', ' ').replace(/-/g, '.'), isOn: state === 'Booted', at: Date.parse(lastBootedAt) || 0
  })))
}

export function bestModel(runtimes) {
  const newest = runtimes.filter(({ isAvailable, identifier }) => isAvailable && identifier.includes('.iOS-')).sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true }))
  for (const { identifier, supportedDeviceTypes = [] } of newest) {
    const [model] = supportedDeviceTypes.filter(({ name }) => /^iPhone \d+$/.test(name)).sort((a, b) => b.name.localeCompare(a.name, 'en', { numeric: true }))
    if (model) return { runtime: identifier, type: model.identifier, name: model.name }
  }
  const [first] = newest
  const model = first?.supportedDeviceTypes?.find(({ name }) => name.startsWith('iPhone'))
  return model ? { runtime: first.identifier, type: model.identifier, name: model.name } : null
}

export async function iosFacts() {
  const found = (await fsp.readdir('/Applications').catch(() => [])).filter(name => /^Xcode.*\.app$/.test(name)).sort()
  const list = await simctl(['list', 'runtimes', '-j']).then(JSON.parse, () => null)
  return { app: found.length ? `/Applications/${found[0]}` : '', isSetUp: Boolean(list), hasIos: Boolean(list && bestModel(list.runtimes)) }
}

export async function pickIos(name) {
  const list = (await listIos()).sort((a, b) => b.isOn - a.isOn || b.at - a.at)
  const wanted = plain(name).toLowerCase()
  const found = wanted ? list.find(item => [item.id, item.udid, item.name].some(text => text.toLowerCase() === wanted)) : list[0]
  if (found) return found
  const { runtimes } = JSON.parse(await simctl(['list', 'runtimes', '-j']))
  const named = wanted && runtimes.flatMap(({ identifier, isAvailable, supportedDeviceTypes = [] }) => isAvailable ? supportedDeviceTypes.map(type => ({ runtime: identifier, type: type.identifier, name: type.name })) : []).filter(type => type.name.toLowerCase() === wanted).pop()
  const model = named || (!wanted && bestModel(runtimes))
  if (!model) throw httpError(404, wanted ? `No simulator or model called "${name}"` : 'No iOS version is installed. Get one with: xcodebuild -downloadPlatform iOS')
  const udid = (await simctl(['create', model.name, model.type, model.runtime])).trim()
  return (await listIos()).find(item => item.udid === udid)
}

async function helperRun() {
  const { stdout: version } = await exec('xcodebuild', ['-version'], { timeout: 60000 }).catch(() => { throw httpError(424, 'Install Xcode from the App Store for the iPhone simulator') })
  const files = (await fsp.readdir(SOURCE, { recursive: true, withFileTypes: true })).filter(entry => entry.isFile() && /\.(swift|pbxproj|xcscheme)$/.test(entry.name)).map(entry => path.join(entry.parentPath, entry.name)).sort()
  const hash = crypto.createHash('sha256').update(version)
  for (const file of files) hash.update(await fsp.readFile(file))
  const dir = path.join(CACHE, hash.digest('hex').slice(0, 16))
  const products = path.join(dir, 'Build', 'Products')
  const ready = async () => (await fsp.readdir(products).catch(() => [])).find(name => name.endsWith('.xctestrun'))
  if (!await ready() || !fs.existsSync(path.join(dir, 'done'))) {
    await fsp.rm(CACHE, { recursive: true, force: true })
    await exec('xcodebuild', ['build-for-testing', '-quiet', '-project', path.join(SOURCE, 'AionEye.xcodeproj'), '-scheme', 'Eye', '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', dir], { timeout: 600000, maxBuffer: 64 * 1024 * 1024, env: childEnv() }).catch(error => {
      throw httpError(502, `The iPhone helper did not build: ${`${error.stdout}\n${error.stderr}`.match(/error: .*/)?.[0] || error.message}`)
    })
    for (const name of await fsp.readdir(dir)) if (name !== 'Build') await fsp.rm(path.join(dir, name), { recursive: true, force: true })
    await fsp.rm(path.join(dir, 'Build', 'Intermediates.noindex'), { recursive: true, force: true })
    await fsp.writeFile(path.join(dir, 'done'), '')
  }
  return { dir, file: path.join(products, await ready()) }
}

let building = null
const helper = () => (building ??= helperRun().finally(() => (building = null)))

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

const dial = port => new Promise((resolve, reject) => {
  const socket = net.connect(port, '127.0.0.1', () => resolve(socket))
  socket.once('error', reject)
})

class Eye {
  waiting = new Map()
  nextId = 0

  async start(udid, onStep) {
    onStep('Preparing the iPhone helper')
    const { dir, file } = await helper()
    onStep('Connecting')
    this.token = crypto.randomBytes(24).toString('hex')
    const port = await freePort()
    const logs = path.join(dir, 'runs', udid)
    await fsp.rm(logs, { recursive: true, force: true })
    this.child = spawn('xcodebuild', ['test-without-building', '-xctestrun', file, '-destination', `id=${udid}`, '-derivedDataPath', logs], { stdio: 'ignore', env: childEnv({ TEST_RUNNER_AION_PORT: String(port), TEST_RUNNER_AION_TOKEN: this.token }) })
    this.child.on('error', () => this.end())
    this.child.on('exit', () => this.end())
    for (const end = Date.now() + START_MS; !this.socket;) {
      if (this.isOver || Date.now() > end) {
        this.stop()
        throw httpError(502, 'The iPhone helper did not start. Try again, or restart the simulator')
      }
      this.socket = await dial(port).catch(() => pause(300))
    }
    this.socket.on('error', () => this.end())
    this.socket.on('close', () => this.end())
    createInterface({ input: this.socket }).on('line', line => {
      const { id, result, error } = JSON.parse(line)
      const call = this.waiting.get(id)
      if (error === undefined) call?.resolve(result)
      else call?.reject(httpError(409, plain(error).replace(/ (Element|Event) (debug|dispatch).*$/, '').slice(0, 300)))
    })
    return this
  }

  end() {
    this.isOver = true
    for (const { reject } of this.waiting.values()) reject(httpError(502, 'The iPhone helper stopped, try again'))
  }

  call(op, input = {}) {
    return new Promise((resolve, reject) => {
      if (this.isOver) return reject(httpError(502, 'The iPhone helper stopped, try again'))
      const id = ++this.nextId
      const settle = done => value => {
        clearTimeout(timer)
        this.waiting.delete(id)
        done(value)
      }
      const timer = setTimeout(() => {
        settle(reject)(httpError(408, 'The iPhone took too long, call again to connect again'))
        this.stop()
        this.end()
      }, CALL_MS)
      this.waiting.set(id, { resolve: settle(resolve), reject: settle(reject) })
      this.socket.write(`${JSON.stringify({ ...input, id, op, token: this.token })}\n`)
    })
  }

  stop() {
    this.isOver = true
    this.socket?.destroy()
    this.child?.kill('SIGTERM')
  }
}

const textIn = node => [node.l, ...(node.c || []).flatMap(textIn)].filter(Boolean)

export function iosItems(tree) {
  const items = []
  const facts = { keyboard: null }
  const add = (node, kind, label) => items.push({
    kind, label: plain(label), rawLabel: node.l, name: node.i, box: node.f, hint: node.h, off: node.off, on: node.on || (KINDS[node.t] === 'switch' && node.v === '1'), focus: node.focus, secret: node.t === SECRET,
    ...(node.v && node.v !== node.h && KINDS[node.t] !== 'switch' && node.v !== node.l ? { value: node.v } : {})
  })
  const walk = (node, inside) => {
    const { t, f: [, y, width, height], c = [], l } = node
    if (t === KEYBOARD) {
      if (height > 0) facts.keyboard = y
      return
    }
    if (t === SCROLL_BAR || t === STATUS_BAR) return
    const hasSize = width > 0 && height > 0
    if (hasSize && WHOLE.has(t)) {
      const label = l || [...new Set(c.flatMap(textIn))].join(', ')
      return add(node, inside === TAB_BAR && t === 9 ? 'tab' : KINDS[t], label)
    }
    if (hasSize && t === CELL) {
      const controls = items.length
      c.forEach(child => walk(child, CELL))
      if (items.slice(controls).some(({ kind }) => kind !== 'text' && kind !== 'image')) return
      items.length = controls
      const label = l || [...new Set(c.flatMap(textIn))].join(', ')
      if (label || node.i) add(node, 'row', label)
      return
    }
    if (hasSize && l && (t === 48 || t === 43 || t === ALERT)) {
      add(node, t === ALERT ? 'alert' : KINDS[t], l)
      if (t !== ALERT) return
    }
    c.forEach(child => walk(child, t === TAB_BAR || t === NAV_BAR ? t : inside))
  }
  walk(tree, null)
  return { items, ...facts }
}

export function turnedTo({ width, height }, [, , w, h]) {
  const [short, long] = [Math.min(width, height), Math.max(width, height)]
  return w > h ? { width: long, height: short } : { width: short, height: long }
}

export function crashLines(report) {
  const [head, ...rest] = report.split('\n')
  const { bundleID: app } = JSON.parse(head)
  const { exception = {}, termination = {}, asi = {}, faultingThread = 0, threads = [], usedImages = [] } = JSON.parse(rest.join('\n'))
  const frames = (threads[faultingThread]?.frames || []).slice(0, CRASH_FRAMES).map(({ symbol, imageIndex, sourceFile, sourceLine }) => `  at ${symbol || '?'} in ${usedImages[imageIndex]?.name || '?'}${sourceFile ? ` ${sourceFile}:${sourceLine}` : ''}`)
  return { app, lines: [`Crash: ${[exception.type, exception.signal, termination.indicator].filter(Boolean).join(', ')}`, ...Object.values(asi).flat(), ...frames] }
}

async function lastCrash(apps, since) {
  let last = { at: since, lines: [] }
  for (const name of (await fsp.readdir(CRASHES).catch(() => [])).filter(name => name.endsWith('.ips'))) {
    const file = path.join(CRASHES, name)
    const { mtimeMs } = await fsp.stat(file)
    if (mtimeMs <= last.at) continue
    try {
      const crash = crashLines(await fsp.readFile(file, 'utf8'))
      if (apps.has(crash.app)) last = { at: mtimeMs, lines: [`${crash.app} crashed`, ...crash.lines] }
    } catch {}
  }
  return last.lines
}

export class IosDriver {
  kind = 'ios'
  smallest = 44
  keepsCursor = true

  constructor({ udid, id, name }) {
    Object.assign(this, { udid, id, name, apps: [], used: new Set(), since: Date.now() })
  }

  async start(onStep = () => {}) {
    onStep('Starting the iPhone')
    await simctl(['bootstatus', this.udid, '-b'], { timeout: START_MS * 2 })
    for (const [domain, key, value] of [['com.apple.Preferences', 'KeyboardAutocorrection', '0'], ['com.apple.Preferences', 'KeyboardPrediction', '0'], ['com.apple.Preferences', 'DidShowContinuousPathIntroduction', '1']]) {
      await simctl(['spawn', this.udid, 'defaults', 'write', domain, key, '-bool', value]).catch(() => {})
    }
    const connect = async () => {
      await simctl(['terminate', this.udid, `${OWN_APP}.xctrunner`]).catch(() => {})
      return new Eye().start(this.udid, onStep)
    }
    this.eye = await connect().catch(async error => {
      if (error.status !== 502 || /build/.test(error.message)) throw error
      await pause(2000)
      return connect()
    })
    await this.call('turn', { to: 'portrait' })
    this.size = await this.call('size')
  }

  isOver = () => Boolean(this.eye?.isOver)

  use(app) {
    this.app = app
    this.used.add(app)
  }

  call = (op, input) => this.eye.call(op, input)

  async running() {
    const list = await simctl(['spawn', this.udid, 'launchctl', 'list'])
    return [...list.matchAll(/UIKitApplication:([\w.-]+)\[/g)].map(([, id]) => id).filter(id => !id.startsWith(OWN_APP) && !/WidgetRenderer/.test(id))
  }

  async look() {
    let seen = await this.call('look', { apps: this.apps })
    if (seen.app === HOME_APP) {
      this.apps = await this.running()
      if (this.apps.length) seen = await this.call('look', { apps: this.apps })
    }
    const main = iosItems(seen.tree)
    const alert = seen.alert && iosItems(seen.alert)
    this.front = seen.app
    if (seen.app !== HOME_APP) this.use(seen.app)
    this.size = turnedTo(this.size, seen.tree.f)
    return { place: seen.app === HOME_APP ? 'home screen' : seen.app, title: seen.app === HOME_APP ? '' : seen.tree.l, size: this.size, items: alert ? alert.items : main.items, keyboard: alert ? null : main.keyboard, notes: alert ? ['A system question is in front'] : [] }
  }

  tap = ({ x, y, how }) => this.call('tap', { x, y, twice: how === 'twice', seconds: how === 'hold' ? 1.2 : 0 })
  swipe = ({ x, y, toX, toY, speed }) => this.call('swipe', { x, y, toX, toY, speed })

  scroll(to, { x, y, width, height }) {
    const [cx, cy] = [x + width / 2, y + height / 2]
    const [dx, dy] = [width * 0.32, height * 0.32]
    const [sx, sy] = { down: [0, 1], up: [0, -1], right: [1, 0], left: [-1, 0] }[to]
    const under = sy < 0 && y === 0 ? Math.min(BARS, cy) : 0
    return this.swipe({ x: cx + sx * dx, y: Math.max(cy + sy * dy, under), toX: cx - sx * dx, toY: cy - sy * dy, speed: 1500 })
  }

  write = (text, item) => this.call('type', { text, clear: Boolean(item), label: item?.rawLabel, hint: item?.hint })

  key(key) {
    if (key === 'home') return this.call('home')
    const text = { enter: '\n', tab: '\t', backspace: '\b' }[key]
    if (!text) throw httpError(400, `The iPhone has no key "${key}". Keys: home, enter, tab, backspace. For back press its button or swipe`)
    return key === 'backspace' ? this.call('erase', { count: 1 }) : this.call('type', { text })
  }

  async open(what, { fresh } = {}) {
    if (/\.app\/?$/.test(what)) {
      const info = path.join(what, 'Info.plist')
      const { stdout } = await exec('plutil', ['-extract', 'CFBundleIdentifier', 'raw', info]).catch(() => { throw httpError(400, 'This .app has no Info.plist') })
      await simctl(['install', this.udid, what])
      return this.launch(stdout.trim(), true)
    }
    if (/^[a-z][\w+.-]*:/i.test(what)) return simctl(['openurl', this.udid, what])
    return this.launch(what, fresh)
  }

  async launch(app, fresh) {
    await simctl(['launch', ...(fresh ? ['--terminate-running-process'] : []), this.udid, app])
    this.apps = [app]
    this.use(app)
    await pause(300)
  }

  async mode({ theme, size }) {
    if (theme) await simctl(['ui', this.udid, 'appearance', theme])
    if (!size) return
    if (!['portrait', 'landscape'].includes(size)) throw httpError(400, 'An iPhone turns to portrait or landscape. For another size start another model')
    await this.call('turn', { to: size })
    for (const end = Date.now() + TURN_MS; Date.now() < end;) {
      await pause(400)
      await this.look()
      if (this.size.width > this.size.height === (size === 'landscape')) return
    }
    throw httpError(409, 'This screen does not turn')
  }

  picture = ({ scale = 1 } = {}) => this.shot(Math.round(this.size.width * scale))
  frame = () => this.shot(FRAME_WIDTH)
  shot = async width => ({ data: Buffer.from(await this.call('shot', { width }), 'base64'), type: 'image/jpeg' })

  async logs() {
    if (!this.app) return []
    const pid = (await simctl(['spawn', this.udid, 'launchctl', 'list'])).split('\n').find(line => line.includes(`UIKitApplication:${this.app}[`))?.split('\t')[0]
    const crash = await lastCrash(this.used, this.since)
    if (!pid || pid === '-') return [`${this.app} is not running`, ...crash]
    const text = await simctl(['spawn', this.udid, 'log', 'show', '--last', '3m', '--style', 'compact', '--predicate', `processIdentifier == ${pid} AND messageType >= 16 AND NOT subsystem BEGINSWITH "com.apple." AND NOT sender IN {"CFNetwork", "UIKitCore", "libxpc.dylib"}`])
    return [...text.split('\n').slice(1).filter(Boolean), ...crash]
  }

  async stop() {
    this.eye?.stop()
    await simctl(['shutdown', this.udid]).catch(() => {})
  }

  leave = () => this.eye?.stop()
}
