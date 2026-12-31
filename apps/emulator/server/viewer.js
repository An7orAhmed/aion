import crypto from 'node:crypto'
import { openChannel } from '../../../core/ws.js'
import { sessionOf } from './sessions.js'

const FAST_MS = { ios: 0, web: 90 }
const REST_MS = 900
const REST_AFTER = 5000
const LANES = { ios: 2, web: 1 }
const MAX_BACKLOG = 4 * 1024 * 1024
const MAX_FAILS = 5
const viewers = new Set()
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const unit = value => Math.max(0, Math.min(1, Number(value) || 0))
const KEYS = new Set(['enter', 'backspace', 'tab', 'escape', 'space', 'up', 'down', 'left', 'right', 'home', 'end', 'back', 'forward', 'reload'])

class Viewer {
  constructor({ driver, screen }, channel) {
    Object.assign(this, { driver, screen, channel, last: '', busyAt: Date.now(), order: 0, sent: 0, fails: 0 })
    this.wakers = new Set()
  }

  start() {
    this.tellSize()
    for (let i = 0; i < LANES[this.driver.kind]; i++) this.lane()
  }

  tellSize() {
    const { size, address } = this.driver
    const facts = JSON.stringify({ type: 'size', ...size, address })
    if (facts !== this.facts) this.channel.json(JSON.parse(facts))
    this.facts = facts
  }

  async lane() {
    while (!this.closed) {
      const order = ++this.order
      try {
        const { data } = await this.driver.frame()
        this.fails = 0
        this.show(order, data)
      } catch (error) {
        if (this.driver.isOver() || ++this.fails > MAX_FAILS) return this.fail(this.driver.isOver() ? 'It was turned off' : error.message)
        await pause(300)
      }
      await this.rest(Date.now() - this.busyAt > REST_AFTER ? REST_MS : FAST_MS[this.driver.kind])
    }
  }

  rest = ms => new Promise(resolve => {
    const wake = () => {
      clearTimeout(timer)
      this.wakers.delete(wake)
      resolve()
    }
    const timer = setTimeout(wake, ms)
    this.wakers.add(wake)
  })

  show(order, data) {
    if (this.closed || order < this.sent) return
    this.sent = order
    this.tellSize()
    const print = crypto.createHash('sha1').update(data).digest('base64')
    if (print === this.last || this.channel.backlog() > MAX_BACKLOG) return
    this.last = print
    this.busyAt = Date.now()
    this.channel.binary(data)
  }

  hurry() {
    this.busyAt = Date.now()
    this.wakers.forEach(wake => wake())
  }

  onMessage(message) {
    const { driver } = this
    const place = (x, y) => ({ x: unit(x) * driver.size.width, y: unit(y) * driver.size.height })
    const { x: toX, y: toY } = place(message.toX, message.toY)
    const spot = place(message.x, message.y)
    const work = {
      tap: () => driver.tap({ ...spot, how: ['hold', 'twice'].includes(message.how) ? message.how : 'press' }),
      swipe: () => driver.swipe({ ...spot, toX, toY }),
      wheel: () => driver.wheel ? driver.wheel({ ...spot, dx: Number(message.dx) || 0, dy: Number(message.dy) || 0 }) : driver.swipe({ ...spot, toX, toY, speed: 1500 }),
      text: () => driver.write(String(message.text || '').slice(0, 2000)),
      key: () => KEYS.has(message.key) && driver.key(message.key),
      open: () => driver.open(String(message.url || '')),
      mode: () => driver.mode({ size: message.size, theme: message.theme })
    }[message.type]
    if (!work) return
    this.hurry()
    this.screen.inTurn(work).then(() => this.hurry(), error => this.channel.json({ type: 'note', text: error.message }))
  }

  fail(error) {
    if (this.closed) return
    this.channel.json({ type: 'error', error })
    this.close()
  }

  close() {
    this.closed = true
    this.wakers.forEach(wake => wake())
    viewers.delete(this)
    this.channel.close()
  }
}

export async function openViewer(req, socket, allowed) {
  const target = new URL(req.url, 'http://x').searchParams.get('target')
  let viewer = null
  let isGone = false
  const channel = openChannel(req, socket, {
    allowed,
    onMessage: message => viewer?.onMessage(message),
    onClose: () => {
      isGone = true
      viewer?.close()
    }
  })
  if (!channel) return
  try {
    const session = await sessionOf(target)
    if (isGone) return
    if (!session.driver.frame) throw new Error('Android opens in the phone window')
    viewer = new Viewer(session, channel)
    viewers.add(viewer)
    viewer.start()
  } catch (error) {
    channel.json({ type: 'error', error: error.message })
    channel.close()
  }
}

export const wakeViewers = () => viewers.forEach(viewer => viewer.hurry())
export const closeViewers = () => viewers.forEach(viewer => viewer.close())
