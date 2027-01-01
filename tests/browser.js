import net from 'node:net'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import './home.js'
import { findBrowser, openBrowser } from '../core/browser.js'

export const NO_BROWSER = await findBrowser().then(() => false, error => error.message)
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

export async function startAion(port, env = {}) {
  port ||= await freePort()
  const child = spawn(process.execPath, [fileURLToPath(new URL('../server.js', import.meta.url))], { env: { ...process.env, ...env, PORT: String(port) }, stdio: 'ignore' })
  const url = `http://localhost:${port}`
  await until(() => fetch(`${url}/api/tools`).then(res => res.ok), 'AION')
  const stop = () => new Promise(resolve => {
    child.once('exit', resolve)
    child.kill()
  })
  return { url, port, stop }
}

export async function startBrowser() {
  const browser = await openBrowser()
  const page = await browser.openPage({ width: 1200, height: 800 })
  const { call, run } = page
  const go = async url => {
    await page.go(url)
    await until(() => run('return document.readyState === "complete" && Boolean(document.querySelector("[data-act=sketchOpen]"))'), 'the page')
  }
  const type = text => call('type', { text })
  const mouse = (kind, [x, y]) => call('mouse', { kind, x, y })
  const drag = async (from, to) => {
    await mouse('down', from)
    await mouse('drag', to)
    await mouse('up', to)
  }
  const press = async (spot, ms) => {
    await mouse('down', spot)
    await pause(ms)
    await mouse('up', spot)
  }
  const shot = () => page.shot({ type: 'png' })
  const pdf = file => page.pdf(file)
  const resize = (width, height) => call('resize', { width, height })
  const shown = async () => (await call('dialogs')).map(({ type: kind }) => kind)
  return { run, go, type, mouse, drag, press, shot, pdf, resize, shown, stop: browser.stop }
}
