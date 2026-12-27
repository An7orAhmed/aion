import { Worker } from 'node:worker_threads'

const MAX_CACHE = 32
const cache = new Map()
const pending = new Map()
let worker = null
let lastId = 0

function startWorker() {
  const started = new Worker(new URL('./check-worker.js', import.meta.url))
  const fail = error => {
    if (worker !== started) return
    worker = null
    for (const { reject } of pending.values()) reject(error)
    pending.clear()
  }
  started.on('message', ({ id, result, error }) => {
    const { resolve, reject } = pending.get(id)
    pending.delete(id)
    if (error) reject(new Error(error))
    else resolve(result)
  })
  started.on('error', fail)
  started.on('exit', code => fail(new Error(`Check worker exited ${code}`)))
  started.unref()
  return started
}

const runTask = (task, design, options) => new Promise((resolve, reject) => {
  worker ??= startWorker()
  const id = ++lastId
  worker.postMessage({ id, task, design, options })
  pending.set(id, { resolve, reject })
})

export function checkDesign(stamp, design) {
  if (cache.has(stamp)) return cache.get(stamp)
  const issues = runTask('check', design)
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value)
  cache.set(stamp, issues)
  issues.catch(() => cache.delete(stamp))
  return issues
}

export const validateDesign = (design, options) => runTask('validate', design, options)
