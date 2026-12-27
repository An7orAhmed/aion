import fs from 'node:fs'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { inHome } from './home.js'

export const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

export async function until(check, what, seconds = 15) {
  const end = Date.now() + seconds * 1000
  let last
  while (Date.now() < end) {
    last = await Promise.resolve().then(check).catch(error => void (last = error))
    if (last) return last
    await pause(50)
  }
  throw new Error(`Waited too long for ${what}`)
}

const freePort = () => new Promise(resolve => {
  const server = net.createServer().listen(0, '127.0.0.1', () => {
    const { port } = server.address()
    server.close(() => resolve(port))
  })
})

export async function startAion(port) {
  port ||= await freePort()
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' })
  const url = `http://localhost:${port}`
  await until(() => fetch(`${url}/api/tools`).then(res => res.ok), 'AION')
  const stop = () => new Promise(resolve => {
    child.once('exit', resolve)
    child.kill()
  })
  return { url, port, stop }
}

export async function startBrowser() {
  const profile = inHome('chrome')
  const child = spawn(CHROME, ['--headless=new', '--use-mock-keychain', '--no-first-run', '--disable-extensions', '--disable-popup-blocking', '--window-size=1200,800', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' })
  const port = await until(() => fs.readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0], 'Chrome')
  const [target] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter(({ type }) => type === 'page')
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise(resolve => socket.addEventListener('open', resolve, { once: true }))
  const waiting = new Map()
  const dialogs = []
  let id = 0
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data)
    if (message.method === 'Page.javascriptDialogOpening') {
      dialogs.push(message.params.type)
      send('Page.handleJavaScriptDialog', { accept: true })
    }
    const call = waiting.get(message.id)
    if (!call) return
    waiting.delete(message.id)
    if (message.error) call.reject(new Error(message.error.message))
    else call.resolve(message.result)
  })
  await send('Page.enable')
  const run = async code => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description || exceptionDetails.text)
    return result.value
  }
  const go = async url => {
    await run('window.isOld = true')
    await send('Page.navigate', { url })
    await until(() => run('return !window.isOld && document.readyState === "complete" && Boolean(document.querySelector("[data-act=sketchOpen]"))'), 'the page')
  }
  const type = text => send('Input.insertText', { text })
  const drag = async (from, to) => {
    const mouse = (kind, [x, y]) => send('Input.dispatchMouseEvent', { type: kind, x, y, button: 'left', buttons: 1, clickCount: 1 })
    await mouse('mousePressed', from)
    await mouse('mouseMoved', to)
    await mouse('mouseReleased', to)
  }
  const press = async ([x, y], ms) => {
    const mouse = (kind, buttons) => send('Input.dispatchMouseEvent', { type: kind, x, y, button: 'left', buttons, clickCount: 1 })
    await mouse('mousePressed', 1)
    await pause(ms)
    await mouse('mouseReleased', 0)
  }
  const stop = () => new Promise(resolve => {
    child.once('exit', resolve)
    child.kill()
  })
  const shot = async () => Buffer.from((await send('Page.captureScreenshot')).data, 'base64')
  const resize = (width, height) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true })
  return { run, go, type, drag, press, shot, resize, dialogs, stop }
}
