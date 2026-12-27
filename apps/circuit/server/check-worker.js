import { parentPort } from 'node:worker_threads'
import { check } from '../shared/core.js'
import { validateBoard } from '../shared/validate.js'

const TASKS = { check, validate: validateBoard }

parentPort.on('message', ({ id, task, design }) => {
  try {
    parentPort.postMessage({ id, result: TASKS[task](design) })
  } catch (error) {
    parentPort.postMessage({ id, error: error.message })
  }
})
