import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { DATA_DIR, httpError } from '../../../core/files.js'

const APP = path.join(os.homedir(), 'Applications', 'AION Bot.app')
const START_MS = 8000
const CALL_MS = 40000

function launch(mode, socket, more) {
  const own = process.env.AION_DESKTOP_HELPER
  if (own) return spawn(process.execPath, [own, mode, socket, ...more], { stdio: 'ignore' }).unref()
  if (process.platform !== 'darwin') throw httpError(501, 'Desktop works only on a Mac for now')
  if (!fs.existsSync(APP)) throw httpError(503, 'The helper is not installed. Run native/desktop/build.sh in the AION folder')
  execFile('/usr/bin/open', ['-n', '-g', '-a', APP, '--args', mode, socket, ...more], () => {})
}

export async function openHelper(mode, ...more) {
  const folder = path.join(DATA_DIR, 'desktop')
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 })
  const file = path.join(folder, `${crypto.randomBytes(4).toString('hex')}.sock`)
  const server = net.createServer({ allowHalfOpen: false })
  server.maxConnections = 1
  await new Promise((resolve, reject) => server.once('error', reject).listen(file, resolve))
  fs.chmodSync(file, 0o600)
  let timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(httpError(503, 'The helper did not start in time')), START_MS)
      server.once('connection', resolve)
      launch(mode, file, more)
    })
  } finally {
    clearTimeout(timer)
    server.close()
    fs.rmSync(file, { force: true })
  }
}

export function createHelper({ onStop }) {
  let link = null
  let starting = null
  let last = 0
  const calls = new Map()

  function drop(reason) {
    link = null
    for (const { reject, timer } of calls.values()) {
      clearTimeout(timer)
      reject(httpError(503, reason))
    }
    calls.clear()
  }

  function take(socket) {
    link = socket
    let reason = 'The helper closed. Try again'
    createInterface({ input: socket }).on('line', text => {
      const { call, value, error, event } = JSON.parse(text)
      if (event === 'stop') {
        reason = 'The user pressed Stop. Do not go on, ask in the chat'
        return onStop()
      }
      const waiting = calls.get(call)
      if (!waiting) return
      calls.delete(call)
      clearTimeout(waiting.timer)
      if (error) waiting.reject(httpError(409, error))
      else waiting.resolve(value)
    }).on('error', () => {})
    socket.on('error', () => {}).on('close', () => drop(reason))
  }

  return async function call(op, input = {}, { shown, ms = CALL_MS } = {}) {
    if (!link) await (starting ||= openHelper('serve').then(take).finally(() => (starting = null)))
    const id = ++last
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        calls.delete(id)
        reject(httpError(504, 'The app did not answer in time'))
      }, ms)
      calls.set(id, { resolve, reject, timer })
      link.write(`${JSON.stringify({ call: id, op, input, shown })}\n`)
    })
  }
}
