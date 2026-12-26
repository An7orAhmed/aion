import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { which } from './platform.js'

const run = promisify(execFile)
const WAIT_MS = 45000
const MAX_BYTES = 20 * 1024 * 1024
const BROWSERS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']
const FAST_FLAGS = ['--hide-scrollbars', '--disable-frame-rate-limit', '--disable-gpu-vsync', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows']
const FLAGS = ['--headless=new', '--use-mock-keychain', '--disable-gpu', '--no-first-run', '--disable-extensions']

export async function findBrowser() {
  for (const file of BROWSERS) if (await fsp.access(file).then(() => true, () => false)) return file
  const found = await which('google-chrome') || await which('chromium') || await which('msedge')
  if (!found) throw new Error('This needs Chrome, Edge or Chromium. Ask the user to install one')
  return found
}

export async function runBrowser(args, { makes } = {}) {
  const bin = await findBrowser()
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'aion-browser-'))
  try {
    const { stdout } = await run(bin, [...FLAGS, `--user-data-dir=${profile}`, ...args], { timeout: WAIT_MS, maxBuffer: MAX_BYTES }).catch(async error => {
      if (makes && await fsp.stat(makes).catch(() => null)) return { stdout: '' }
      throw new Error(error.killed ? 'The browser took too long' : `The browser failed: ${error.message.split('\n')[0].slice(0, 200)}`)
    })
    if (makes && !await fsp.stat(makes).catch(() => null)) throw new Error('The browser made no file')
    return stdout
  } finally {
    await fsp.rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

export async function openBrowser() {
  const bin = await findBrowser()
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'aion-browser-'))
  const child = spawn(bin, [...FLAGS, ...FAST_FLAGS, `--user-data-dir=${profile}`, '--remote-debugging-pipe', 'about:blank'], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] })
  const [, , , input, output] = child.stdio
  const waiting = new Map()
  let nextId = 0
  let rest = []
  const fail = () => {
    for (const { reject } of waiting.values()) reject(new Error('The browser stopped'))
    waiting.clear()
  }
  const ended = new Promise(resolve => {
    child.once('error', resolve)
    child.once('close', resolve)
  }).then(fail)
  input.on('error', () => {})
  output.on('error', () => {})
  output.on('data', chunk => {
    let from = 0
    for (let at = chunk.indexOf(0); at >= 0; at = chunk.indexOf(0, from)) {
      const { id, result, error } = JSON.parse(Buffer.concat([...rest, chunk.subarray(from, at)]).toString('utf8'))
      rest = []
      from = at + 1
      const call = waiting.get(id)
      if (!call) continue
      waiting.delete(id)
      if (error) call.reject(new Error(error.message))
      else call.resolve(result)
    }
    if (from < chunk.length) rest.push(chunk.subarray(from))
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    if (child.exitCode !== null || child.signalCode) return reject(new Error('The browser stopped'))
    waiting.set(++nextId, { resolve, reject })
    input.write(`${JSON.stringify({ id: nextId, method, params, ...(sessionId ? { sessionId } : {}) })}\0`)
  })
  const openPage = async ({ width, height }) => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
    const call = (method, params) => send(method, params, sessionId)
    await call('Page.enable')
    await call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const run = async expression => {
      const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
      if (exceptionDetails) throw new Error((exceptionDetails.exception?.description || exceptionDetails.text).split('\n')[0])
      return result.value
    }
    const write = async html => {
      const { frameTree } = await call('Page.getFrameTree')
      await call('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
    }
    const shot = async () => Buffer.from((await call('Page.captureScreenshot', { format: 'jpeg', quality: 93, optimizeForSpeed: true })).data, 'base64')
    return { run, write, shot, close: () => send('Target.closeTarget', { targetId }) }
  }
  const stop = async () => {
    child.kill('SIGKILL')
    await ended
    await fsp.rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {})
  }
  return { openPage, stop }
}
