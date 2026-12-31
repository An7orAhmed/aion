import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { DATA_DIR, HOME, atomicWrite, expand, httpError, readJson, tilde } from '../../../core/files.js'
import { ENV_PATH, IS_LINUX, IS_MAC, IS_WIN, childEnv, shellArgs, which } from '../../../core/platform.js'
import { clearDevices } from '../../projects/server/workspace.js'
import { broadcast } from '../../../core/ws.js'

const run = promisify(execFile)
const CONFIG_FILE = path.join(DATA_DIR, 'adb.json')
const BIN = IS_WIN ? 'adb.exe' : 'adb'
const DEVICE_LINE = /^(\S.*?)\s+(device|offline|unauthorized|authorizing|connecting|recovery|sideload|bootloader|rescue|host|no permissions)\b(.*)$/
const SERVICE_LINE = /^(.+?)\s+(_adb[\w-]*\._tcp)\.?\s+(\S+:\d+)$/
const HOST = /^(?:\[[0-9a-f:.%\w]+\]|[a-z\d][\w.-]*)(?::(\d{1,5}))?$/i
const PAIR_CODE = /^\d{6}$/
const PAIR_TTL = 120000
const DOWNLOAD_URL = 'https://developer.android.com/tools/releases/platform-tools'

const located = { path: null, source: null, version: null }
const details = new Map()
let readyKey = ''
let pairing = null

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const executable = file => fsp.access(file, fs.constants.X_OK).then(() => fs.statSync(file).isFile(), () => false)
const adbEnv = () => childEnv({ ADB_MDNS_OPENSCREEN: '1' })

async function versionOf(file) {
  const { stdout } = await run(file, ['version'], { timeout: 8000 }).catch(() => ({ stdout: '' }))
  if (!/Android Debug Bridge/.test(stdout)) return null
  return stdout.match(/^Version (\d[\d.]*)/m)?.[1] || stdout.match(/version (\d[\d.]*)/)?.[1] || '?'
}

async function fromShell() {
  const [shell, args] = shellArgs(IS_WIN ? 'where adb' : 'command -v adb')
  const { stdout } = await run(shell, args, { timeout: 15000 }).catch(() => ({ stdout: '' }))
  return stdout.split('\n').map(line => line.trim()).filter(line => path.isAbsolute(line)).at(-1) || null
}

export const sdkRoots = () => [
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  IS_MAC && path.join(HOME, 'Library', 'Android', 'sdk'),
  IS_LINUX && path.join(HOME, 'Android', 'Sdk'),
  IS_WIN && path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'Android', 'Sdk')
].filter(Boolean)

async function* candidates() {
  const saved = (await readJson(CONFIG_FILE, {}))?.path
  if (saved) yield [saved, 'custom']
  const onPath = await which('adb')
  if (onPath) yield [onPath, 'PATH']
  for (const dir of IS_WIN ? [] : ENV_PATH.split(':')) yield [path.join(dir, BIN), 'PATH']
  for (const root of sdkRoots()) yield [path.join(root, 'platform-tools', BIN), 'Android SDK']
  const inShell = await fromShell()
  if (inShell) yield [inShell, 'shell PATH']
}

async function locate(fresh = false) {
  if (!fresh && located.path && await executable(located.path)) return located
  Object.assign(located, { path: null, source: null, version: null })
  for await (const [file, source] of candidates()) {
    if (!await executable(file)) continue
    const version = await versionOf(file)
    if (version) return Object.assign(located, { path: file, source, version })
  }
  return located
}

async function installOptions() {
  const has = async (...bins) => {
    for (const bin of bins) for (const dir of ENV_PATH.split(':')) if (await executable(path.join(dir, bin))) return true
    return false
  }
  if (IS_MAC) return await has('brew') ? [{ label: 'Homebrew', cmd: 'brew install --cask android-platform-tools' }] : []
  if (IS_WIN) return [{ label: 'winget', cmd: 'winget install Google.PlatformTools' }]
  const managers = [['apt-get', 'apt', 'sudo apt install adb'], ['dnf', 'dnf', 'sudo dnf install android-tools'], ['pacman', 'pacman', 'sudo pacman -S android-tools']]
  const found = []
  for (const [bin, label, cmd] of managers) if (await has(bin)) found.push({ label, cmd })
  return found
}

export async function adbPath() {
  const { path: file } = await locate()
  if (!file) throw httpError(424, 'ADB not found')
  return file
}

export async function adb(args, { timeout = 15000, ...options } = {}) {
  const file = await adbPath()
  return run(file, args, { timeout, env: adbEnv(), maxBuffer: 64 * 1024 * 1024, ...options })
}

export async function spawnAdb(args) {
  return spawn(await adbPath(), args, { env: adbEnv(), stdio: ['pipe', 'pipe', 'ignore'] })
}

async function attempt(args, options) {
  const { stdout, stderr } = await adb(args, options).catch(e => {
    if (e.status) throw e
    return { stdout: e.stdout || '', stderr: e.stderr || (e.killed ? 'Timed out' : e.message) }
  })
  return `${stdout}\n${stderr}`.trim()
}

const reason = text => text.split('\n').map(line => line.replace(/^(adb: )?(error|failed): /i, '').trim()).filter(line => line && !line.startsWith('*')).at(-1) || 'ADB failed'

const linkOf = serial => serial.startsWith('emulator-') ? 'emulator' : /:\d+$|\._adb-tls-connect\./.test(serial) ? 'wifi' : 'usb'

export function parseDevices(text) {
  return text.split('\n').slice(text.startsWith('List of') ? 1 : 0).flatMap(line => {
    const found = line.match(DEVICE_LINE)
    if (!found) return []
    const [, serial, status, rest] = found
    const model = rest.match(/\bmodel:(\S+)/)?.[1]?.replace(/_/g, ' ')
    return [{ serial, status: status === 'device' ? 'ready' : status, link: linkOf(serial), name: model || serial }]
  })
}

export function parseServices(text) {
  return text.split('\n').flatMap(line => {
    const found = line.trim().match(SERVICE_LINE)
    return found ? [{ name: found[1], type: found[2].includes('pairing') ? 'pairing' : found[2].includes('tls-connect') ? 'connect' : 'legacy', address: found[3] }] : []
  })
}

async function describe(device) {
  if (device.status !== 'ready') return device
  if (!details.has(device.serial)) {
    const { stdout } = await adb(['-s', device.serial, 'shell', 'getprop ro.build.version.release; getprop ro.build.version.sdk; getprop ro.product.manufacturer'], { timeout: 6000 }).catch(() => ({ stdout: '' }))
    const [android, sdk, maker] = stdout.split('\n').map(line => line.trim())
    if (!android) return device
    details.set(device.serial, { android, sdk: Number(sdk) || 0, maker: maker || '' })
  }
  return { ...device, ...details.get(device.serial) }
}

export async function listAdbDevices() {
  const { stdout } = await adb(['devices', '-l'], { timeout: 20000 }).catch(e => {
    throw e.status ? e : httpError(502, reason(e.stderr || ''))
  })
  const devices = await Promise.all(parseDevices(stdout.replace(/^\*.*\n/gm, '')).map(describe))
  const key = devices.filter(d => d.status === 'ready').map(d => d.serial).sort().join('|')
  if (key !== readyKey) clearDevices()
  readyKey = key
  for (const serial of details.keys()) if (!devices.some(d => d.serial === serial)) details.delete(serial)
  return devices
}

export async function readyDevice(serial) {
  const device = (await listAdbDevices()).find(d => d.serial === serial)
  if (!device) throw httpError(404, 'Device not connected')
  if (device.status !== 'ready') throw httpError(409, device.status === 'unauthorized' ? 'Allow USB debugging on the phone' : `Device is ${device.status}`)
  return device
}

const services = async () => parseServices(await attempt(['mdns', 'services'], { timeout: 6000 }))

export async function adbStatus({ fresh = false } = {}) {
  const tool = await locate(fresh)
  if (!tool.path) return { found: false, platform: process.platform, install: await installOptions(), url: DOWNLOAD_URL }
  const devices = await listAdbDevices()
  const nearby = (await services()).filter(s => s.type !== 'legacy' && !devices.some(d => d.serial === s.address || d.serial.startsWith(`${s.name}.`)))
  return { found: true, path: tilde(tool.path), source: tool.source, version: tool.version, devices, nearby }
}

export async function setAdbPath(value) {
  const base = path.resolve(expand(String(value || '').trim()))
  for (const file of [base, path.join(base, BIN), path.join(base, 'platform-tools', BIN)]) {
    if (!path.basename(file).startsWith('adb') || !await executable(file) || !await versionOf(file)) continue
    await atomicWrite(CONFIG_FILE, JSON.stringify({ path: file }, null, 2))
    return adbStatus({ fresh: true })
  }
  throw httpError(400, 'No ADB at that path')
}

function address(value, defaultPort) {
  const host = String(value || '').trim()
  const found = host.match(HOST)
  const port = Number(found?.[1] || defaultPort)
  if (!found || !(port > 0 && port < 65536)) throw httpError(400, 'Use IP:port')
  return found[1] ? host : `${host}:${port}`
}

export async function connectDevice(value) {
  const target = address(value, 5555)
  const text = await attempt(['connect', target], { timeout: 20000 })
  if (!/^(already )?connected to/m.test(text)) throw httpError(502, reason(text))
  return { serial: target }
}

export async function disconnectDevice(serial) {
  if (!(await listAdbDevices()).some(d => d.serial === serial && d.link === 'wifi')) throw httpError(404, 'Not a wireless device')
  const text = await attempt(['disconnect', serial])
  if (!/^disconnected/m.test(text)) throw httpError(502, reason(text))
  return { ok: true }
}

async function connectPaired(guid, host) {
  for (let tries = 0; tries < 10; tries++) {
    await sleep(tries ? 1000 : 500)
    const devices = await listAdbDevices().catch(() => [])
    const joined = devices.find(d => d.status === 'ready' && ((guid && d.serial.startsWith(guid)) || d.serial.startsWith(`${host}:`)))
    if (joined) return joined.serial
    const open = (await services()).find(s => s.type === 'connect' && (guid ? s.name.startsWith(guid) : s.address.startsWith(`${host}:`)))
    if (!open || tries < 3) continue
    const linked = await connectDevice(open.address).catch(() => null)
    if (linked) return linked.serial
  }
  return null
}

async function pairWith(target, secret) {
  const text = await attempt(['pair', target, secret], { timeout: 30000 })
  if (!/Successfully paired/i.test(text)) throw httpError(502, /protocol fault|wrong|password/i.test(text) ? 'Wrong code or address' : reason(text))
  return connectPaired(text.match(/guid=([^\]\s]+)/)?.[1], target.replace(/:\d+$/, ''))
}

export async function pairByCode(body) {
  const target = address(body?.host)
  const code = String(body?.code || '').replace(/\s/g, '')
  if (!PAIR_CODE.test(code)) throw httpError(400, 'Code has 6 digits')
  return { serial: await pairWith(target, code) }
}

const publicPairing = ({ id, status, error, serial, expiresAt }) => ({ id, status, error, serial, expiresAt })

function updatePairing(session, patch) {
  Object.assign(session, patch)
  if (pairing === session) broadcast({ type: 'adb.pair', pair: publicPairing(session) })
}

async function watchQr(session) {
  while (pairing === session && Date.now() < session.expiresAt) {
    const service = (await services()).find(s => s.type === 'pairing' && s.name === session.name)
    if (pairing !== session) return
    if (service) {
      updatePairing(session, { status: 'pairing' })
      const serial = await pairWith(service.address, session.secret)
      return updatePairing(session, { status: 'done', serial })
    }
    await sleep(1000)
  }
  updatePairing(session, { status: 'expired' })
}

export async function startQrPairing() {
  await adbPath()
  const token = bytes => crypto.randomBytes(bytes).toString('hex')
  const session = { id: token(4), name: `hub-${token(4)}`, secret: token(5), status: 'waiting', error: null, serial: null, expiresAt: Date.now() + PAIR_TTL }
  pairing = session
  watchQr(session).catch(e => updatePairing(session, { status: 'error', error: e.message }))
  return { ...publicPairing(session), text: `WIFI:T:ADB;S:${session.name};P:${session.secret};;` }
}

export function stopQrPairing() {
  pairing = null
  return { ok: true }
}

export async function goWireless(serial) {
  const device = await readyDevice(serial)
  if (device.link !== 'usb') throw httpError(400, 'Plug in with USB first')
  const { stdout } = await adb(['-s', serial, 'shell', 'ip -f inet addr show wlan0'], { timeout: 6000 }).catch(() => ({ stdout: '' }))
  const ip = stdout.match(/inet (\d+(?:\.\d+){3})/)?.[1]
  if (!ip) throw httpError(409, 'Phone is not on Wi-Fi')
  const text = await attempt(['-s', serial, 'tcpip', '5555'])
  if (/error/i.test(text)) throw httpError(502, reason(text))
  let failure = null
  for (let tries = 0; tries < 6; tries++) {
    await sleep(1000)
    try {
      return await connectDevice(`${ip}:5555`)
    } catch (e) {
      failure = e
    }
  }
  throw failure
}

export async function screenshot(serial) {
  await readyDevice(serial)
  const { stdout } = await adb(['-s', serial, 'exec-out', 'screencap -p'], { encoding: 'buffer' })
  if (stdout.length < 100) throw httpError(502, 'No screenshot')
  return { __raw: { data: stdout, type: 'image/png' } }
}
