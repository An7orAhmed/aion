import fs from 'node:fs'
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { httpError } from './files.js'
import { PORT } from './http.js'
import { ENV_PATH, childEnv } from './platform.js'

const WORKER = fileURLToPath(new URL('./host-worker.js', import.meta.url))
const IDLE_MS = 2 * 60 * 1000
const CALL_MS = 2 * 60 * 1000
const MEMORY_MB = 512
const hosts = new Map()
let nextCall = 0

function close(id, host, reason) {
  if (hosts.get(id) === host) hosts.delete(id)
  clearTimeout(host.idle)
  for (const { reject, timer } of host.calls.values()) {
    clearTimeout(timer)
    reject(httpError(500, reason))
  }
  host.calls.clear()
}

function rest(id, host) {
  clearTimeout(host.idle)
  if (!host.calls.size) host.idle = setTimeout(() => stopHost(id), IDLE_MS).unref()
}

function open(id, entry) {
  const file = fileURLToPath(new URL(`../apps/${id}/${entry}`, import.meta.url))
  if (!fs.existsSync(file)) throw httpError(500, `App ${id} has no ${entry}`)
  const child = fork(WORKER, [file], { env: childEnv({ PATH: ENV_PATH, AION_HOST_PORT: String(PORT) }), execArgv: [`--max-old-space-size=${MEMORY_MB}`], stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  const host = { child, calls: new Map(), idle: null }
  child.on('message', ({ call, value, error }) => {
    const waiting = host.calls.get(call)
    if (!waiting) return
    host.calls.delete(call)
    clearTimeout(waiting.timer)
    if (error) waiting.reject(httpError(error.status || 500, error.message))
    else waiting.resolve(value)
    rest(id, host)
  })
  child.on('error', error => close(id, host, error.message))
  child.on('exit', () => close(id, host, `${id} stopped before it answered`))
  hosts.set(id, host)
  return host
}

export function callHost(id, entry, name, input, { timeout = CALL_MS, context = {}, isWork = false, part = 'tools' } = {}) {
  const host = hosts.get(id) || open(id, entry)
  clearTimeout(host.idle)
  return new Promise((resolve, reject) => {
    const call = ++nextCall
    const timer = setTimeout(() => {
      host.child.kill('SIGKILL')
      close(id, host, `${name} took longer than ${Math.round(timeout / 1000)} s`)
    }, timeout)
    host.calls.set(call, { resolve, reject, timer, isWork })
    host.child.send({ call, part, name, input, context }, error => error && close(id, host, error.message))
  })
}

export function stopHost(id) {
  const host = hosts.get(id)
  if (!host) return
  close(id, host, `${id} was stopped`)
  host.child.kill()
}

export const isHostBusy = () => [...hosts.values()].some(({ calls }) => [...calls.values()].some(({ isWork }) => isWork))
export const stopAllHosts = () => [...hosts.keys()].forEach(stopHost)
