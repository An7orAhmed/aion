import fs from 'node:fs'
import { adb } from '../../devices/server/adb.js'
import { httpError } from '../../../core/files.js'

const EYE = `window.aionKeepsLinks = true;${fs.readFileSync(new URL('./injected.js', import.meta.url), 'utf8')}`
const CALL_MS = 8000
const CHROME = 'com.android.chrome'
const FRAME = 'const v = visualViewport || { offsetLeft: 0, offsetTop: 0, width: innerWidth, height: innerHeight }; const frame = { left: v.offsetLeft, top: v.offsetTop, width: v.width, height: v.height };'

class Page {
  waiting = new Map()
  nextId = 0

  constructor(address) {
    this.socket = new WebSocket(address)
    this.socket.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data)
      this.waiting.get(id)?.(error ? { error } : { result })
    })
    this.socket.addEventListener('close', () => this.end())
    this.socket.addEventListener('error', () => this.end())
    this.ready = new Promise((resolve, reject) => {
      this.socket.addEventListener('open', resolve, { once: true })
      this.socket.addEventListener('close', () => reject(httpError(502, 'The page is closed')), { once: true })
    })
    this.ready.catch(() => {})
  }

  end() {
    this.isOver = true
    for (const done of this.waiting.values()) done({ error: { message: 'The page is closed' } })
  }

  async call(method, params = {}) {
    await this.ready
    const id = ++this.nextId
    let timer
    const { result, error } = await new Promise(resolve => {
      if (this.isOver) return resolve({ error: { message: 'The page is closed' } })
      this.waiting.set(id, resolve)
      timer = setTimeout(resolve, CALL_MS, { error: { message: 'The page did not answer' } })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
    clearTimeout(timer)
    this.waiting.delete(id)
    if (error) throw httpError(502, error.message)
    return result
  }

  async run(code) {
    const { result, exceptionDetails } = await this.call('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw httpError(409, (exceptionDetails.exception?.description || exceptionDetails.text).split('\n')[0].replace(/^\w*Error: /, ''))
    return result.value
  }

  async prepare() {
    await this.call('Page.enable')
    await this.call('Page.addScriptToEvaluateOnNewDocument', { source: EYE })
    return this
  }

  eye = (name, ...input) => this.run(`if (!window.aionEye) { ${EYE} } ${FRAME} return { frame, out: await window.aionEye.${name}(${input.map(item => JSON.stringify(item)).join(', ')}) }`)
  close = () => this.socket.close()
}

export class AndroidPages {
  pages = new Map()
  ports = new Map()

  constructor(serial) {
    this.serial = serial
  }

  adb = args => adb(['-s', this.serial, ...args]).then(({ stdout }) => stdout)

  async socketOf(app) {
    if (app === CHROME) return 'chrome_devtools_remote'
    const pid = (await this.adb(['shell', `pidof ${app}`]).catch(() => '')).trim().split(' ')[0]
    return pid && `webview_devtools_remote_${pid}`
  }

  async portOf(app) {
    const name = await this.socketOf(app)
    if (!name) return null
    if (!this.ports.has(name)) this.ports.set(name, Number((await this.adb(['forward', 'tcp:0', `localabstract:${name}`])).trim()))
    return this.ports.get(name)
  }

  async front(app) {
    if (this.current && !this.current.isOver && this.app === app && await this.isShown(this.current)) return this.current
    const port = await this.portOf(app)
    if (!port) return null
    const list = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3000) }).then(res => res.json())
    for (const { id, webSocketDebuggerUrl } of list.filter(({ type, webSocketDebuggerUrl }) => type === 'page' && webSocketDebuggerUrl)) {
      let page = this.pages.get(id)
      if (!page || page.isOver) {
        page = new Page(webSocketDebuggerUrl)
        if (!await this.isShown(page)) {
          page.close()
          continue
        }
        this.pages.set(id, await page.prepare())
      } else if (!await this.isShown(page)) continue
      this.app = app
      return (this.current = page)
    }
    return null
  }

  isShown = page => page.run('return document.visibilityState === "visible"').catch(() => false)

  place(frame, box) {
    const scale = box[2] / frame.width
    this.view = { box }
    return ([x, y, width, height]) => [box[0] + (x - frame.left) * scale, box[1] + (y - frame.top) * scale, width * scale, height * scale].map(Math.round)
  }

  async read(app, box) {
    const page = await this.front(app)
    if (!page) return null
    const { frame, out } = await page.eye('read')
    const put = this.place(frame, box)
    const [top, bottom] = [box[1], box[1] + frame.height * box[2] / frame.width]
    return {
      address: out.address, title: out.title,
      items: out.items.map(item => {
        const placed = put(item.box)
        const middle = placed[1] + placed[3] / 2
        return { ...item, box: placed, away: middle < top || middle > bottom }
      })
    }
  }

  async reveal({ ref }) {
    const { out } = await this.current.eye('reveal', ref)
    const { frame } = await this.current.eye('problems')
    const [x, y] = this.place(frame, this.view.box)([out.x, out.y, 0, 0])
    return { x, y }
  }

  choose = async ({ ref }, text) => (await this.current.eye('choose', ref, text)).out
  write = ({ ref }, text) => this.current.eye('type', ref, text)
  ask = async name => this.current && !this.current.isOver ? (await this.current.eye(name)).out : []

  async leave() {
    this.pages.forEach(page => page.close())
    this.pages.clear()
    this.current = null
    await Promise.all([...this.ports.values()].map(port => this.adb(['forward', '--remove', `tcp:${port}`]).catch(() => {})))
    this.ports.clear()
  }
}
