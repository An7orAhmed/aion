import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { adb, adbPath, listAdbDevices, sdkRoots } from '../../devices/server/adb.js'
import { DATA_DIR, HOME, httpError } from '../../../core/files.js'
import { IS_MAC, IS_WIN, childEnv, which } from '../../../core/platform.js'
import { AndroidPages } from './pages.js'
import { plain } from './screen.js'

const exec = promisify(execFile)
const BOOT_MS = 240000
const SNAPSHOT_MS = 45000
const CRASH_LINES = 12
const TURN_MS = 6000
const STOP_MS = 8000
const ARCH = os.arch() === 'arm64' ? 'arm64-v8a' : 'x86_64'
export const ANDROID_IMAGE = `system-images;android-36;google_apis;${ARCH}`
const KEYS = { home: 'HOME', back: 'BACK', enter: 'ENTER', tab: 'TAB', backspace: 'DEL', escape: 'ESCAPE', recent: 'APP_SWITCH', up: 'DPAD_UP', down: 'DPAD_DOWN', left: 'DPAD_LEFT', right: 'DPAD_RIGHT' }
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const SERIAL = /^emulator-\d+$/
const PACKAGE = /^[a-z]\w*(\.\w+)+$/i
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const exists = file => fs.existsSync(file)
const quote = text => `'${text.replace(/'/g, `'\\''`)}'`

async function sdk() {
  const roots = [...sdkRoots(), path.dirname(path.dirname(await adbPath().catch(() => '/none/none/adb')))]
  return roots.find(root => exists(path.join(root, 'emulator', IS_WIN ? 'emulator.exe' : 'emulator')))
}

async function needSdk() {
  const root = await sdk()
  if (!root) throw httpError(424, 'No Android emulator here. Install Android Studio, then add "Android Emulator" in its SDK Manager')
  return root
}

const emulatorEnv = root => childEnv({ ANDROID_HOME: root, ANDROID_SDK_ROOT: root })
const avds = async root => (await exec(path.join(root, 'emulator', 'emulator'), ['-list-avds'], { env: emulatorEnv(root), timeout: 20000 })).stdout.split('\n').map(line => line.trim()).filter(line => /^[\w.-]+$/.test(line))
const avdOf = async serial => (await adb(['-s', serial, 'shell', 'getprop ro.boot.qemu.avd_name; getprop ro.kernel.qemu.avd_name']).catch(() => ({ stdout: '' }))).stdout.trim().split('\n')[0].trim()

export async function listAndroid() {
  const root = await sdk()
  const on = await listAdbDevices().catch(() => [])
  const running = await Promise.all(on.filter(({ link }) => link === 'emulator').map(async ({ serial, status, android }) => ({ kind: 'android', id: serial, name: await avdOf(serial) || serial, system: android ? `Android ${android}` : 'Android', isOn: status === 'ready' })))
  const ready = root ? await avds(root) : []
  return [...running, ...ready.filter(name => !running.some(item => item.name === name)).map(name => ({ kind: 'android', id: name, name, system: 'Android', isOn: false }))]
}

async function javaHome() {
  const bundled = IS_MAC ? '/Applications/Android Studio.app/Contents/jbr/Contents/Home' : '/opt/android-studio/jbr'
  if (process.env.JAVA_HOME && exists(process.env.JAVA_HOME)) return process.env.JAVA_HOME
  return exists(bundled) ? bundled : undefined
}

async function images(root) {
  const base = path.join(root, 'system-images')
  const found = []
  for (const version of await fsp.readdir(base).catch(() => [])) {
    for (const flavor of await fsp.readdir(path.join(base, version)).catch(() => [])) {
      if (exists(path.join(base, version, flavor, ARCH))) found.push(['system-images', version, flavor, ARCH].join(';'))
    }
  }
  return found.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
}

async function sdkTool(root, name) {
  const versions = ['latest', ...await fsp.readdir(path.join(root, 'cmdline-tools')).catch(() => [])]
  return versions.map(version => path.join(root, 'cmdline-tools', version, 'bin', IS_WIN ? `${name}.bat` : name)).find(exists)
}

export async function androidFacts() {
  const isRunning = (await listAdbDevices().catch(() => [])).some(({ link }) => link === 'emulator')
  const root = await sdk()
  if (!root) return { isRunning, hasEmulator: false, hasMaker: false, hasDevice: false, hasImage: false }
  const [maker, installer, java] = await Promise.all([sdkTool(root, 'avdmanager'), sdkTool(root, 'sdkmanager'), javaHome()])
  const [devices, found] = await Promise.all([avds(root).catch(() => []), images(root)])
  const javaPart = java && !IS_WIN ? `JAVA_HOME="${java}" ` : ''
  return { isRunning, hasEmulator: true, hasMaker: Boolean(maker), hasDevice: devices.length > 0, hasImage: found.length > 0, ...(installer ? { installer: `${javaPart}"${installer}"` } : {}) }
}

async function createAvd(root) {
  const [image] = await images(root)
  if (!image) throw httpError(424, `No Android system image here. Ask the user, then run: sdkmanager "${ANDROID_IMAGE}"`)
  const tool = await sdkTool(root, 'avdmanager')
  if (!tool) throw httpError(424, 'Add "Android SDK Command-line Tools" in the SDK Manager of Android Studio, or create a device there')
  const java = await javaHome()
  const name = 'AION_Phone'
  const work = exec(tool, ['create', 'avd', '-n', name, '-k', image, '-d', 'pixel_5'], { env: { ...emulatorEnv(root), ...(java ? { JAVA_HOME: java } : {}) }, timeout: 120000, shell: IS_WIN })
  work.child.stdin.end('no\n')
  await work.catch(error => { throw httpError(502, `The Android device was not created: ${plain(error.stderr).slice(-200)}`) })
  const config = path.join(process.env.ANDROID_AVD_HOME || path.join(HOME, '.android', 'avd'), `${name}.avd`, 'config.ini')
  const text = await fsp.readFile(config, 'utf8')
  await fsp.writeFile(config, `${text.replace(/^hw\.keyboard\s*=.*\n?/m, '').trimEnd()}\nhw.keyboard=yes\n`)
  return name
}

async function untilReady(find, check = () => {}, ms = BOOT_MS) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(700)) {
    check()
    for (const { serial, link, status } of await listAdbDevices().catch(() => [])) {
      if (link !== 'emulator' || status !== 'ready' || !await find(serial)) continue
      const { stdout } = await adb(['-s', serial, 'shell', 'getprop sys.boot_completed']).catch(() => ({ stdout: '' }))
      if (stdout.trim() === '1') return serial
    }
  }
  throw httpError(408, 'Android took too long to start')
}

async function launch(root, name, args) {
  const file = path.join(DATA_DIR, 'cache', `android-${name}.log`)
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const log = await fsp.open(file, 'w')
  const child = spawn(path.join(root, 'emulator', 'emulator'), ['-avd', name, '-no-window', '-no-audio', '-no-boot-anim', '-gpu', IS_MAC ? 'host' : 'auto', ...args], { detached: true, stdio: ['ignore', log.fd, log.fd], env: emulatorEnv(root) })
  const run = { child, isOver: false, said: () => fs.readFileSync(file, 'utf8').slice(-20000) }
  child.on('error', () => (run.isOver = true))
  child.on('exit', () => (run.isOver = true))
  child.unref()
  await log.close()
  return run
}

async function emulatorPid(serial) {
  if (IS_WIN) return null
  const { stdout } = await exec('lsof', ['-nP', '-t', `-iTCP:${serial.split('-')[1]}`, '-sTCP:LISTEN']).catch(() => ({ stdout: '' }))
  const pid = Number(stdout.trim().split('\n')[0])
  if (!pid) return null
  const { stdout: command } = await exec('ps', ['-o', 'comm=', '-p', String(pid)]).catch(() => ({ stdout: '' }))
  return /qemu-system/.test(command) ? pid : null
}

async function boot(name, onStep) {
  onStep('Starting Android')
  if (SERIAL.test(name)) return untilReady(serial => serial === name)
  const root = await needSdk()
  const isIt = async serial => await avdOf(serial) === name
  const live = run => () => {
    if (run.isOver) throw httpError(502, `Android did not start: ${run.said().match(/(?:FATAL|ERROR|PANIC)\W+(.*)/)?.[1] || 'the emulator stopped'}`)
  }
  const quick = await launch(root, name, [])
  try {
    return await untilReady(isIt, live(quick), SNAPSHOT_MS)
  } catch (error) {
    if (quick.isOver || !/Successfully loaded snapshot/.test(quick.said())) return untilReady(isIt, live(quick))
  }
  onStep('Starting Android fresh')
  quick.child.kill('SIGKILL')
  await pause(3000)
  return untilReady(isIt, live(await launch(root, name, ['-no-snapshot-load'])))
}

export async function pickAndroid(name) {
  const list = (await listAndroid()).sort((a, b) => b.isOn - a.isOn)
  const wanted = plain(name).toLowerCase()
  const found = wanted ? list.find(item => [item.id, item.name].some(text => text.toLowerCase() === wanted)) : list[0]
  if (found) return found
  if (wanted) throw httpError(404, `No Android emulator called "${name}". There is: ${list.map(item => item.name).join(', ') || 'none'}`)
  const made = await createAvd(await needSdk())
  return { kind: 'android', id: made, name: made, system: 'Android', isOn: false }
}

const decode = text => text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (all, hex, number, name) => name ? ENTITIES[name] ?? all : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(number)))

export function parseTree(xml) {
  const root = { children: [] }
  const stack = [root]
  for (const [all, attributes] of xml.matchAll(/<node\b((?:\s+[\w-]+="[^"]*")*)\s*\/?>|<\/node>/g)) {
    if (all === '</node>') {
      stack.pop()
      continue
    }
    const node = { ...Object.fromEntries([...attributes.matchAll(/([\w-]+)="([^"]*)"/g)].map(([, key, value]) => [key, decode(value)])), children: [] }
    stack.at(-1)?.children.push(node)
    if (!all.endsWith('/>')) stack.push(node)
  }
  return root
}

const yes = value => value === 'true'
const ownText = node => plain(node.text || node['content-desc'])
const textIn = node => [ownText(node), ...node.children.filter(child => !yes(child.clickable)).flatMap(textIn)].filter(Boolean)

function kindOf(node) {
  const type = (node.class || '').split('.').pop()
  if (/EditText|AutoComplete/.test(type)) return 'field'
  if (yes(node.checkable)) return 'switch'
  if (/Spinner/.test(type)) return 'choice'
  if (/SeekBar/.test(type)) return 'slider'
  if (/Button/.test(type)) return 'button'
  if (yes(node.clickable) || yes(node['long-clickable'])) return 'button'
  return /Image/.test(type) ? 'image' : 'text'
}

export function androidItems(root, scale) {
  const items = []
  const walk = node => {
    const bounds = node.bounds?.match(/-?\d+/g)?.map(Number)
    if (bounds) {
      const [left, top, right, bottom] = bounds
      const kind = kindOf(node)
      const isPart = kind !== 'text' && kind !== 'image'
      const nested = isPart && kind !== 'field' ? [...new Set(node.children.filter(child => !yes(child.clickable)).flatMap(textIn))] : []
      const label = kind === 'field' ? plain(node['content-desc']) : ownText(node) || nested.join(', ')
      const name = node['resource-id']?.split('/').pop()
      if (right > left && bottom > top && (label || isPart)) {
        items.push({
          kind, label, name, box: [left, top, right - left, bottom - top].map(value => Math.round(value / scale)), off: !yes(node.enabled), on: yes(node.checked) || yes(node.selected), focus: yes(node.focused) && kind === 'field',
          secret: yes(node.password), hint: node.hint, ...(kind === 'field' && node.text && node.text !== node.hint ? { value: node.text } : {})
        })
      }
      if (isPart) return node.children.forEach(function inner(child) {
        if (yes(child.clickable) || yes(child.checkable)) walk(child)
        else child.children.forEach(inner)
      })
    }
    node.children.forEach(walk)
  }
  walk(root)
  return items
}

const boxOf = (node, scale) => {
  const [left, top, right, bottom] = node.bounds.match(/-?\d+/g).map(Number)
  return [left, top, right - left, bottom - top].map(value => Math.round(value / scale))
}

export function webView(root) {
  const views = []
  const walk = node => {
    if (/\.WebView$/.test(node.class || '')) {
      const [, , width, height] = boxOf(node, 1)
      return width > 0 && height > 0 && views.push({ node, size: width * height })
    }
    node.children.forEach(walk)
  }
  walk(root)
  return views.sort((a, b) => b.size - a.size)[0]?.node
}

export function lastCrash(lines) {
  const at = lines.findLastIndex(line => /FATAL EXCEPTION|Fatal signal|\*\*\* \*\*\*/.test(line))
  return at < 0 ? [] : lines.slice(at, at + CRASH_LINES)
}

export class AndroidDriver {
  kind = 'android'
  smallest = 48
  isSlow = true
  keepsCursor = true

  constructor({ id, name, isOn }) {
    Object.assign(this, { id, name, isOn })
  }

  async start(onStep = () => {}) {
    if (!this.isOn) this.id = await boot(SERIAL.test(this.id) ? this.id : this.name, onStep)
    this.isOn = true
    await this.shell('input keyevent WAKEUP; wm dismiss-keyguard; settings put secure show_ime_with_hard_keyboard 0')
    await this.measure()
    this.since = (await this.shell('date "+%m-%d %H:%M:%S.000"')).trim()
    this.pages = new AndroidPages(this.id)
  }

  adb = (args, options) => adb(['-s', this.id, ...args], options).catch(error => {
    if (/device .*not found|device offline/.test(error.stderr)) this.isGone = true
    throw error.status ? error : httpError(502, plain(error.stderr).slice(0, 300) || 'Android did not answer')
  })
  shell = async (command, options) => (await this.adb(['shell', command], options)).stdout.replace(/\r/g, '')
  isOver = () => Boolean(this.isGone)

  async measure() {
    const text = await this.shell('wm density; dumpsys window displays | grep -m1 -o "cur=[0-9]*x[0-9]*"')
    const [, width, height] = text.match(/cur=(\d+)x(\d+)/) || []
    if (!width) throw httpError(502, 'Android has no screen yet, try again')
    this.scale = Number(text.match(/Override density: (\d+)/)?.[1] || text.match(/density: (\d+)/)?.[1] || 160) / 160
    this.size = { width: Math.round(width / this.scale), height: Math.round(height / this.scale) }
  }

  async dump() {
    let trouble = ''
    for (let tries = 0; tries < 3; tries++) {
      const { stdout } = await this.adb(['exec-out', 'uiautomator dump /dev/tty; dumpsys activity activities | grep -m1 -E "topResumedActivity|mResumedActivity"'], { timeout: 30000 })
      if (stdout.includes('<hierarchy')) return stdout
      trouble = plain(stdout)
      await pause(400)
    }
    throw httpError(409, /idle/.test(trouble) ? 'The screen never rests, something keeps moving. Use emulator.shot' : `Android gave no screen: ${trouble.slice(0, 150)}`)
  }

  async look() {
    let text = await this.dump()
    if (!androidItems(parseTree(text), this.scale).length) {
      await pause(600)
      text = await this.dump()
    }
    const [, app = '', screen = ''] = text.match(/ResumedActivity\S*\s*(?:ActivityRecord)?\{?.*?\s([\w.]+)\/([\w.$]+)/) || []
    this.front = app
    const turned = Number(text.match(/rotation="(\d)"/)?.[1]) % 2 === 1
    if (turned !== this.size.width > this.size.height) await this.measure()
    const isAsked = /permissioncontroller|packageinstaller/.test(text.match(/package="([^"]+)"/)?.[1])
    const root = parseTree(text)
    const view = webView(root)
    const page = view && !isAsked ? await this.pages.read(app, boxOf(view, this.scale)).catch(() => null) : null
    if (page) view.children = []
    const items = [...page?.items || [], ...androidItems(root, this.scale).filter(({ label }) => !page || label !== plain(view.text))]
    return { place: [app, screen.split('.').pop(), page?.address].filter(Boolean).join(' '), title: page?.title || '', size: this.size, items, notes: isAsked ? ['A system question is in front'] : [] }
  }

  reveal = item => this.pages.reveal(item)
  choose = async (item, text) => Boolean(item.ref) && this.pages.choose(item, text)
  layout = () => this.pages.ask('layout')

  point = (x, y) => `${Math.round(x * this.scale)} ${Math.round(y * this.scale)}`

  async tap({ x, y, how }) {
    const spot = this.point(x, y)
    if (how === 'hold') return this.shell(`input swipe ${spot} ${spot} 1000`)
    await this.shell(how === 'twice' ? `input tap ${spot} & sleep 0.08; input tap ${spot}; wait` : `input tap ${spot}`)
  }

  swipe = ({ x, y, toX, toY, ms = 300 }) => this.shell(`input swipe ${this.point(x, y)} ${this.point(toX, toY)} ${Math.round(ms)}`)

  scroll(to, { x, y, width, height }) {
    const [cx, cy] = [x + width / 2, y + height / 2]
    const [sx, sy] = { down: [0, 1], up: [0, -1], right: [1, 0], left: [-1, 0] }[to]
    return this.swipe({ x: cx + sx * width * 0.32, y: cy + sy * height * 0.32, toX: cx - sx * width * 0.32, toY: cy - sy * height * 0.32, ms: 350 })
  }

  async write(text, item) {
    if (item?.ref) return this.pages.write(item, text)
    if (/[^\x20-\x7e]/.test(text)) throw httpError(400, 'In Android apps only English letters can be typed here, web pages take every letter')
    if (item?.value) await this.shell(`input keyevent MOVE_END; input keyevent ${Array(Math.min(item.value.length + 2, 300)).fill('DEL').join(' ')}`)
    if (text) await this.shell(`input text ${quote(text.replace(/ /g, '%s'))}`)
    if ((await this.shell('dumpsys input_method | grep -m1 -o "mInputShown=[a-z]*"').catch(() => '')).includes('true')) await this.shell('input keyevent BACK')
  }

  key(key) {
    if (!KEYS[key]) throw httpError(400, `No key "${key}". Keys: ${Object.keys(KEYS).join(', ')}`)
    return this.shell(`input keyevent ${KEYS[key]}`)
  }

  async open(what, { fresh } = {}) {
    if (/\.apk$/i.test(what)) return this.install(what)
    if (/^[a-z][\w+.-]*:/i.test(what)) {
      return this.begin(`-a android.intent.action.VIEW -d ${quote(what)}`)
    }
    if (!PACKAGE.test(what)) throw httpError(400, 'Give a link, a package like com.shop.app or an .apk file')
    if (fresh) await this.shell(`am force-stop ${what}`)
    const activity = (await this.shell(`cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER ${what}`).catch(() => '')).trim().split('\n').pop()
    if (!activity.startsWith(`${what}/`)) throw httpError(404, `${what} is not installed or has no screen to open`)
    await this.begin(`-n ${quote(activity)} -a android.intent.action.MAIN -c android.intent.category.LAUNCHER`)
  }

  async begin(intent) {
    const out = await this.shell(`am start -W ${intent} 2>&1`, { timeout: 40000 })
    if (/^Error|unable to resolve/im.test(out)) throw httpError(404, plain(out.match(/Error.*|unable to resolve.*/i)[0]).slice(0, 200))
  }

  async install(file) {
    const { stdout, stderr } = await this.adb(['install', '-r', '-t', '-g', file], { timeout: 180000 })
    if (!/Success/.test(stdout)) throw httpError(502, plain(`${stdout} ${stderr}`).slice(-300))
    const root = await needSdk()
    const versions = (await fsp.readdir(path.join(root, 'build-tools')).catch(() => [])).sort((a, b) => b.localeCompare(a, 'en', { numeric: true }))
    const tool = versions.map(version => path.join(root, 'build-tools', version, IS_WIN ? 'aapt2.exe' : 'aapt2')).find(exists) || await which('aapt2')
    if (!tool) throw httpError(424, 'Installed. Now open it by its package name')
    const { stdout: name } = await exec(tool, ['dump', 'packagename', file])
    return this.open(name.trim(), { fresh: true })
  }

  async mode({ theme, size }) {
    if (theme) await this.shell(`cmd uimode night ${theme === 'dark' ? 'yes' : 'no'}`)
    if (!size) return
    if (!['portrait', 'landscape'].includes(size)) throw httpError(400, 'An Android phone turns to portrait or landscape')
    for (let end = Date.now() + TURN_MS, steady = 0; Date.now() < end;) {
      await this.shell(`settings put system accelerometer_rotation 0; settings put system user_rotation ${size === 'landscape' ? 1 : 0}`)
      await pause(400)
      await this.measure()
      steady = this.size.width > this.size.height === (size === 'landscape') ? steady + 1 : 0
      if (steady === 2) return
    }
    throw httpError(409, 'This screen does not turn')
  }

  async picture() {
    const { stdout } = await this.adb(['exec-out', 'screencap -p'], { encoding: 'buffer' })
    if (stdout.length < 100) throw httpError(502, 'No picture')
    return { data: stdout, type: 'image/png' }
  }

  async logs() {
    const crash = await this.shell(`logcat -b crash -d -v brief -T ${quote(this.since)}`)
    const pid = (await this.shell(`pidof ${this.front || 'none'}`).catch(() => '')).trim().split(' ')[0]
    const own = pid ? await this.shell(`logcat -d -v brief -T ${quote(this.since)} --pid=${pid} '*:E'`) : ''
const linesOf = text => text.split('\n').filter(line => line && !line.startsWith('---------'))
    return [...linesOf(own), ...await this.pages.ask('problems').catch(() => []), ...lastCrash(linesOf(crash))]
  }

  async stop() {
    await this.pages?.leave()
    const isOn = async () => (await listAdbDevices().catch(() => [])).some(({ serial }) => serial === this.id)
    const endIt = async () => {
      const pid = await emulatorPid(this.id)
      if (pid) process.kill(pid, 'SIGTERM')
    }
    for (const act of [() => adb(['-s', this.id, 'emu', 'kill']), endIt]) {
      await act().catch(() => {})
      for (const end = Date.now() + STOP_MS; Date.now() < end; await pause(300)) {
        if (!await isOn()) return void (this.isGone = true)
      }
    }
    throw httpError(502, 'The emulator did not turn off')
  }

  leave = () => this.pages?.leave()
}
