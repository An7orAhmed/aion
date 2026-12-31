import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { IS_MAC } from './platform.js'

const NAME = 'aion-render'
const LOAD_MS = 20000
const CALL_MS = 45000
const DRAW_MS = 5000
const QUIET_MS = 500
const PLACES = [process.env.AION_RENDER, fileURLToPath(new URL(`../native/target/release/${NAME}`, import.meta.url)), path.join(path.dirname(process.execPath), NAME), `/Applications/AION.app/Contents/MacOS/${NAME}`].filter(Boolean)
const SETTLED = `
  const started = performance.now()
  let last = started
  const watcher = new MutationObserver(() => (last = performance.now()))
  watcher.observe(document, { subtree: true, childList: true, characterData: true })
  while (performance.now() - last < ${QUIET_MS} && performance.now() - started < ${DRAW_MS}) await new Promise(resolve => setTimeout(resolve, 50))
  watcher.disconnect()
  await Promise.race([document.fonts.ready, new Promise(resolve => setTimeout(resolve, ${QUIET_MS}))])`

export async function findBrowser(places = PLACES) {
  const ages = await Promise.all(places.map(file => fsp.access(file, fsp.constants.X_OK).then(() => fsp.stat(file)).then(({ mtimeMs }) => mtimeMs, () => 0)))
  const newest = Math.max(0, ...ages)
  if (newest) return places[ages.indexOf(newest)]
  throw new Error(IS_MAC ? 'The page drawer is missing. Build it with: npm run native' : 'Drawing pages needs AION on a Mac')
}

export async function openBrowser() {
  const child = spawn(await findBrowser(), [], { stdio: ['pipe', 'pipe', 'ignore'] })
  const waiting = new Map()
  let nextId = 0
  let hasStopped = false
  const ended = new Promise(resolve => {
    child.once('error', resolve)
    child.once('close', resolve)
  }).then(() => {
    hasStopped = true
    for (const { reject } of waiting.values()) reject(new Error('The page drawer stopped'))
  })
  child.stdin.on('error', () => {})
  createInterface({ input: child.stdout }).on('line', line => {
    const { id, result, error } = JSON.parse(line)
    if (error === undefined) waiting.get(id)?.resolve(result)
    else waiting.get(id)?.reject(new Error(error === 'Unknown op' ? 'The page drawer is too old. Build it with: npm run native' : String(error).split('\n')[0]))
  })
  const send = (op, input = {}, ms = CALL_MS) => new Promise((resolve, reject) => {
    if (hasStopped) return reject(new Error('The page drawer stopped'))
    const id = ++nextId
    const timer = setTimeout(() => settle(reject)(new Error('The page took too long')), ms)
    const settle = done => value => {
      clearTimeout(timer)
      waiting.delete(id)
      done(value)
    }
    waiting.set(id, { resolve: settle(resolve), reject: settle(reject) })
    child.stdin.write(`${JSON.stringify({ ...input, id, op })}\n`)
  })
  const openPage = async ({ width, height, script }) => {
    const page = await send('open', { width, height, script })
    const call = (op, input, ms) => send(op, { ...input, page }, ms)
    const run = code => call('run', { code })
    const shot = async ({ type = 'jpeg', scale = 1, quality } = {}) => Buffer.from(await call('shot', { type, scale, quality }), 'base64')
    return {
      call, run, shot,
      write: html => call('load', { html }),
      go: url => call('load', { url }, LOAD_MS),
      settle: () => run(SETTLED),
      pdf: (file, paper) => call('pdf', { ...paper, file }),
      close: () => call('close')
    }
  }
  const stop = async () => {
    child.kill('SIGKILL')
    await ended
  }
  return { openPage, stop }
}

export async function withPage(size, work) {
  const browser = await openBrowser()
  try {
    return await work(await browser.openPage(size))
  } finally {
    await browser.stop()
  }
}
