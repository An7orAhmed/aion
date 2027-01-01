import { parentPort, workerData } from 'node:worker_threads'
import { loadEngine } from './simulate.js'
import { measureDesign } from '../shared/sim/measure.js'

try {
  const { engine, models, presets } = loadEngine()
  parentPort.postMessage({ result: measureDesign(engine, workerData.design, models, presets, workerData.options) })
} catch (error) {
  parentPort.postMessage({ error: error?.message || String(error) })
}
