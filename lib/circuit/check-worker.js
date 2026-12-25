import { parentPort } from 'node:worker_threads'
import { check } from '../../public/circuit/core.js'

parentPort.on('message', ({ id, design }) => {
  try {
    parentPort.postMessage({ id, issues: check(design) })
  } catch (error) {
    parentPort.postMessage({ id, error: error.message })
  }
})
