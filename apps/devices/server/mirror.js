import crypto from 'node:crypto'
import { adb, readyDevice, spawnAdb } from './adb.js'
import { openChannel } from '../../../core/ws.js'

const QUALITY = { low: [800, 2_000_000], medium: [1280, 6_000_000], high: [1920, 12_000_000] }
const KEYS = new Set(['BACK', 'HOME', 'APP_SWITCH', 'POWER', 'WAKEUP', 'VOLUME_UP', 'VOLUME_DOWN', 'ENTER', 'DEL', 'FORWARD_DEL', 'TAB', 'ESCAPE', 'DPAD_UP', 'DPAD_DOWN', 'DPAD_LEFT', 'DPAD_RIGHT', 'MOVE_HOME', 'MOVE_END'])
const FRAME = { delta: 0, key: 1, png: 2 }
const LIVE_TOUCH_SDK = 31
const IDLE_MIN = 25
const IDLE_MAX = 400
const MAX_BACKLOG = 16 * 1024 * 1024
const MAX_QUEUE = 200
const START = Buffer.from([0, 0, 1])
const SIZE_LOOP = 'while :; do dumpsys window displays | grep -m1 -o "cur=[0-9]*x[0-9]*"; sleep 1; done'

const mirrors = new Set()

const isStart = chunk => chunk[0] === 0 && chunk[1] === 0 && (chunk[2] === 1 || (chunk[2] === 0 && chunk[3] === 1))

export class FrameSplitter {
  constructor(onFrame, onTorn) {
    this.onFrame = onFrame
    this.onTorn = onTorn
    this.idle = IDLE_MIN
    this.reset()
  }

  reset() {
    clearTimeout(this.timer)
    this.buffer = Buffer.alloc(0)
    this.config = []
    this.unit = []
    this.hasPicture = false
    this.isKey = false
    this.flushed = false
  }

  push(chunk) {
    clearTimeout(this.timer)
    if (this.flushed && !isStart(chunk)) {
      this.idle = Math.min(IDLE_MAX, this.idle * 2)
      return this.onTorn()
    }
    this.flushed = false
    const scanFrom = Math.max(0, this.buffer.length - 3)
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk
    this.split(scanFrom)
    this.timer = setTimeout(() => this.flush(), this.idle)
  }

  split(scanFrom) {
    let from = 0
    for (let at = this.buffer.indexOf(START, scanFrom); at !== -1; at = this.buffer.indexOf(START, at + 3)) {
      const begin = at > 0 && this.buffer[at - 1] === 0 ? at - 1 : at
      if (begin > from) this.addNal(this.buffer.subarray(from, begin))
      from = begin
    }
    if (from) this.buffer = this.buffer.subarray(from)
  }

  addNal(nal) {
    const header = nal[2] === 1 ? 3 : 4
    const type = nal[header] & 0x1f
    const picture = type === 1 || type === 5
    if (this.hasPicture && (!picture || nal[header + 1] & 0x80)) this.emit()
    if (type === 7) this.config = [nal]
    else if (type === 8) this.config.push(nal)
    else if (picture) {
      this.unit.push(nal)
      this.hasPicture = true
      this.isKey ||= type === 5
    }
  }

  emit() {
    if (this.hasPicture) this.onFrame(this.isKey, Buffer.concat(this.isKey ? [...this.config, ...this.unit] : this.unit))
    this.unit = []
    this.hasPicture = false
    this.isKey = false
  }

  flush() {
    if (this.buffer.length < 5) return
    this.addNal(this.buffer)
    this.buffer = Buffer.alloc(0)
    this.emit()
    this.flushed = true
  }
}

const quoteText = text => `'${text.replace(/ /g, '%s').replace(/'/g, `'\\''`)}'`
const clamp = (value, max) => Math.max(0, Math.min(max - 1, Math.round(Number(value) * max) || 0))

class Mirror {
  constructor(device, channel, quality) {
    this.device = device
    this.channel = channel
    this.quality = QUALITY[quality] ? quality : 'medium'
    this.pidFile = `/data/local/tmp/aion-${crypto.randomBytes(4).toString('hex')}.pid`
    this.size = null
    this.queue = []
    this.busy = false
    this.closed = false
    this.emptyRuns = 0
    this.children = new Set()
    this.splitter = new FrameSplitter((isKey, data) => this.sendFrame(isKey ? FRAME.key : FRAME.delta, data), () => this.restart())
  }

  async spawn(args) {
    const child = await spawnAdb(['-s', this.device.serial, ...args])
    if (this.closed) {
      child.kill()
      return child
    }
    this.children.add(child)
    child.on('error', () => {})
    child.stdin.on('error', () => {})
    child.on('close', () => this.children.delete(child))
    return child
  }

  async start() {
    const { stdout } = await adb(['-s', this.device.serial, 'shell', 'dumpsys window displays | grep -m1 -o "cur=[0-9]*x[0-9]*"; wm size'], { timeout: 10000 })
    this.setSize(stdout.match(/cur=(\d+)x(\d+)/) || stdout.match(/Override size: (\d+)x(\d+)/) || stdout.match(/Physical size: (\d+)x(\d+)/))
    if (!this.size) throw new Error('No screen found')
    this.shell = await this.spawn(['shell'])
    this.shell.stdout.on('data', chunk => {
      if (chunk.includes('.')) this.nextInput()
    })
    this.shell.on('close', () => this.fail('Device disconnected'))
    this.input('keyevent WAKEUP')
    const watcher = await this.spawn(['shell', SIZE_LOOP])
    watcher.stdout.on('data', chunk => {
      if (this.setSize(chunk.toString().match(/cur=(\d+)x(\d+)/))) this.restart()
    })
    await this.record()
  }

  setSize(found) {
    if (!found) return false
    const [width, height] = [Number(found[1]), Number(found[2])]
    if (!width || !height || (this.size?.width === width && this.size?.height === height)) return false
    this.size = { width, height }
    this.channel.json({ type: 'size', width, height, live: this.device.sdk >= LIVE_TOUCH_SDK })
    return true
  }

  videoSize() {
    const { width, height } = this.size
    const scale = Math.min(1, QUALITY[this.quality][0] / Math.max(width, height))
    const even = value => Math.max(16, Math.round(value * scale / 16) * 16)
    return `${even(width)}x${even(height)}`
  }

  async record() {
    if (this.closed) return
    this.splitter.reset()
    this.restarting = false
    this.gotFrame = false
    const command = `echo $$ > ${this.pidFile}; exec screenrecord --output-format=h264 --size ${this.videoSize()} --bit-rate ${QUALITY[this.quality][1]} --time-limit 180 - 2>/dev/null`
    const recorder = await this.spawn(['exec-out', command])
    this.recorder = recorder
    recorder.stdout.on('data', chunk => {
      if (this.recorder === recorder && !this.restarting) this.splitter.push(chunk)
    })
    recorder.on('close', () => {
      if (this.closed || this.recorder !== recorder) return
      this.emptyRuns = this.gotFrame || this.restarting ? 0 : this.emptyRuns + 1
      const next = () => this.emptyRuns >= 3 ? this.capture() : this.record()
      setTimeout(() => next().catch(e => this.fail(e.message)), this.emptyRuns ? 500 : 0)
    })
  }

  restart() {
    if (this.closed || this.restarting || !this.recorder) return
    this.restarting = true
    this.splitter.reset()
    this.stopRecorder()
  }

  stopRecorder() {
    const recorder = this.recorder
    if (this.shell?.stdin.writable) this.shell.stdin.write(`kill -2 $(cat ${this.pidFile}) 2>/dev/null; rm -f ${this.pidFile}\n`)
    setTimeout(() => recorder?.kill(), 700)
  }

  async capture() {
    this.channel.json({ type: 'fallback' })
    while (!this.closed) {
      const { stdout } = await adb(['-s', this.device.serial, 'exec-out', 'screencap -p'], { encoding: 'buffer' })
      if (stdout.length < 100) throw new Error('This screen cannot be mirrored')
      this.sendFrame(FRAME.png, stdout)
    }
  }

  sendFrame(kind, data) {
    this.gotFrame = true
    if (this.channel.backlog() > MAX_BACKLOG) return this.close()
    this.channel.binary(Buffer.concat([Buffer.from([kind]), data]))
  }

  input(command, tag = null) {
    if (this.closed) return
    const last = this.queue.at(-1)
    if (tag === 'move' && last?.tag === 'move') last.command = command
    else if (this.queue.length < MAX_QUEUE) this.queue.push({ command, tag })
    if (!this.busy) this.nextInput()
  }

  nextInput() {
    const next = this.queue.shift()
    this.busy = Boolean(next)
    if (next && this.shell?.stdin.writable) this.shell.stdin.write(`input ${next.command} </dev/null >/dev/null 2>&1; echo .\n`)
  }

  onMessage(message) {
    if (!this.size) return
    const { width, height } = this.size
    const point = (x, y) => `${clamp(x, width)} ${clamp(y, height)}`
    if (message.type === 'touch' && ['DOWN', 'MOVE', 'UP'].includes(message.action)) {
      return this.input(`motionevent ${message.action} ${point(message.x, message.y)}`, message.action === 'MOVE' ? 'move' : null)
    }
    if (message.type === 'swipe') {
      const duration = Math.max(20, Math.min(5000, Math.round(Number(message.duration)) || 100))
      return this.input(`swipe ${point(message.x, message.y)} ${point(message.toX, message.toY)} ${duration}`)
    }
    if (message.type === 'key' && KEYS.has(message.key)) return this.input(`keyevent ${message.key}`)
    if (message.type === 'text') {
      const text = String(message.text || '').slice(0, 2000)
      if (/^[\x20-\x7e]+$/.test(text)) return this.input(`text ${quoteText(text)}`)
    }
    if (message.type === 'quality' && QUALITY[message.quality]) {
      this.quality = message.quality
      this.restart()
    }
  }

  fail(error) {
    if (this.closed) return
    this.channel.json({ type: 'error', error })
    this.close()
  }

  close() {
    if (this.closed) return
    this.stopRecorder()
    this.closed = true
    mirrors.delete(this)
    this.splitter.reset()
    this.channel.close()
    setTimeout(() => this.children.forEach(child => child.kill()), 300)
  }
}

export async function openMirror(req, socket, allowed) {
  const query = new URL(req.url, 'http://x').searchParams
  let mirror = null
  let gone = false
  const channel = openChannel(req, socket, {
    allowed,
    onMessage: message => mirror?.onMessage(message),
    onClose: () => {
      gone = true
      mirror?.close()
    }
  })
  if (!channel) return
  try {
    const device = await readyDevice(query.get('serial'))
    if (gone) return
    mirror = new Mirror(device, channel, query.get('quality'))
    mirrors.add(mirror)
    channel.json({ type: 'device', name: device.name, link: device.link })
    await mirror.start()
  } catch (e) {
    const error = e.stderr?.toString().trim() || e.message
    if (mirror) return mirror.fail(error)
    channel.json({ type: 'error', error })
    channel.close()
  }
}

export const closeAllMirrors = () => mirrors.forEach(mirror => mirror.close())
