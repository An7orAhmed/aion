import fs from 'node:fs'
import { openBrowser } from '../../../core/browser.js'
import { httpError } from '../../../core/files.js'
import { PORT } from '../../../core/http.js'

const EYE = fs.readFileSync(new URL('./injected.js', import.meta.url), 'utf8')
const PHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
export const SIZES = { phone: [390, 844], tablet: [820, 1180], desktop: [1280, 800] }
const LIMITS = [240, 3000]
const PHONE_WIDTH = 600
const KEYS = { enter: [36, '\r'], tab: [48, '\t'], escape: [53, '\u001b'], backspace: [51, '\u007f'], space: [49, ' '], up: [126, '\uf700'], down: [125, '\uf701'], left: [123, '\uf702'], right: [124, '\uf703'], home: [115, '\uf729'], end: [119, '\uf72b'] }
const MOVES = { back: 'history.back()', forward: 'history.forward()', reload: 'location.reload()' }
const LOCAL = /^(localhost|127(\.\d+){3}|\[::1?\]|0\.0\.0\.0|aion\.local|.*\.localhost)$/
const LOAD_MS = 15000
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const DIRECT = /^(localhost|[\d.]+|\[[\da-f:]+\]|[\w-]+\.local)(:\d+)?(\/|$)/i

export const isOwnPage = address => {
  if (!URL.canParse(address)) return false
  const { hostname, port, protocol } = new URL(address)
  return LOCAL.test(hostname) && Number(port || (protocol === 'https:' ? 443 : 80)) === PORT
}

export function webAddress(text) {
  const given = String(text ?? '').trim()
  const full = /^[a-z][\w+.-]*:\/\//i.test(given) ? given : `${DIRECT.test(given) ? 'http' : 'https'}://${given}`
  if (!URL.canParse(full) || !/^https?:$/.test(new URL(full).protocol)) throw httpError(400, 'Give a web address like localhost:3000. A file needs a dev server first')
  if (isOwnPage(full)) throw httpError(403, 'AION itself is closed here, use the control tools')
  return new URL(full).href
}

export function webSize(size) {
  const pair = SIZES[size] || String(size).match(/^(\d+)\s*x\s*(\d+)$/)?.slice(1).map(Number)
  if (!pair || pair.some(side => side < LIMITS[0] || side > LIMITS[1])) throw httpError(400, `A size is ${Object.keys(SIZES).join(', ')} or like 360x740, from ${LIMITS[0]} to ${LIMITS[1]}`)
  return pair
}

export class WebDriver {
  kind = 'web'
  smallest = 24
  name = 'Web page'

  constructor({ id, size = 'phone' }) {
    this.id = id
    const [width, height] = webSize(size)
    this.size = { width, height }
  }

  async start() {
    this.browser = await openBrowser()
    this.page = await this.browser.openPage({ ...this.size, script: EYE })
    await this.dress()
    await this.page.write('<!doctype html>')
  }

  isOver = () => Boolean(this.hasStopped)
  dress = theme => this.page.call('dress', { agent: this.size.width < PHONE_WIDTH ? PHONE : DESKTOP, ...(theme ? { theme } : {}) })

  async eye(name, input) {
    try {
      return await this.page.run(`if (!window.aionEye) throw new Error('No page is open'); return window.aionEye.${name}(${input === undefined ? '' : input.map(item => JSON.stringify(item)).join(', ')})`)
    } catch (error) {
      throw error.status ? error : httpError(409, error.message)
    }
  }

  async open(what) {
    const address = webAddress(what)
    await this.page.go(address).catch(error => { throw httpError(502, `The page did not open: ${error.message}`) })
    await this.page.settle().catch(() => {})
    await this.locate()
  }

  async locate() {
    this.address = await this.page.run('return location.href').catch(() => this.address)
  }

  async settle() {
    for (const end = Date.now() + LOAD_MS; Date.now() < end; await pause(60)) {
      if (await this.page.run('return document.readyState').catch(() => '') === 'complete') break
    }
  }

  async look() {
    let seen = await this.eye('read').catch(() => null)
    for (let i = 0; !seen && i < 20; i++) {
      await pause(100)
      seen = await this.eye('read').catch(error => {
        if (i === 19) throw error
      })
    }
    if (isOwnPage(seen.address)) {
      await this.page.write('<!doctype html>')
      throw httpError(403, 'AION itself is closed here, use the control tools')
    }
    this.address = seen.address
    const [problems, dialogs] = [await this.eye('problems'), await this.page.call('dialogs')]
    const fresh = dialogs.slice(this.dialogs || 0)
    this.dialogs = dialogs.length
    if (fresh.length) this.said = fresh.map(({ type, message }) => `${type}: ${message}`)
    return { place: seen.address, title: seen.title, size: this.size, items: seen.items, problems, notes: [...(this.said || []), ...(problems.length ? [`${problems.length} page errors, see emulator.logs`] : [])] }
  }

  async reveal({ ref }) {
    return this.eye('reveal', [ref])
  }

  async tap({ x, y, how }) {
    this.said = null
    const mouse = kind => this.page.call('mouse', { kind, x, y })
    await mouse('move')
    for (let i = 0; i < (how === 'twice' ? 2 : 1); i++) {
      await mouse('down')
      if (how === 'hold') await pause(900)
      await mouse('up')
    }
  }

  async swipe({ x, y, toX, toY }) {
    const mouse = (kind, spot) => this.page.call('mouse', { kind, ...spot })
    await mouse('down', { x, y })
    for (let i = 1; i <= 8; i++) {
      await mouse('drag', { x: x + (toX - x) * i / 8, y: y + (toY - y) * i / 8 })
      await pause(12)
    }
    await mouse('up', { x: toX, y: toY })
  }

  scroll = (to, area) => this.eye('scroll', [{ to, ...area }])
  wheel = input => this.eye('wheel', [input])
  choose = ({ ref }, text) => this.eye('choose', [ref, text])

  async write(text, item) {
    if (item) await this.eye('selectAll')
    if (text) await this.page.call('type', { text })
    else if (item) await this.key('backspace')
  }

  async key(key) {
    if (MOVES[key]) return this.page.run(`setTimeout(() => ${MOVES[key]})`).then(() => pause(150))
    if (!KEYS[key]) throw httpError(400, `No key "${key}". Keys: ${[...Object.keys(MOVES), ...Object.keys(KEYS)].join(', ')}`)
    const [code, text] = KEYS[key]
    await this.page.call('key', { code, text })
    await pause(40)
  }

  async mode({ theme, size }) {
    if (size) {
      const [short, long] = [this.size.width, this.size.height].sort((a, b) => a - b)
      const [width, height] = size === 'portrait' ? [short, long] : size === 'landscape' ? [long, short] : webSize(size)
      this.size = { width, height }
      await this.page.call('resize', this.size)
    }
    await this.dress(theme)
  }

  picture = async ({ scale = 1 } = {}) => ({ data: await this.page.shot({ type: 'png', scale }), type: 'image/png' })
  frame = async () => {
    const [data] = await Promise.all([this.page.shot({ type: 'jpeg', scale: this.size.width < PHONE_WIDTH ? 2 : 1, quality: 0.8 }), this.locate()])
    return { data, type: 'image/jpeg' }
  }
  logs = () => this.eye('problems')
  layout = () => this.eye('layout')

  async stop() {
    this.hasStopped = true
    await this.browser?.stop()
  }

  leave = () => this.stop()
}
