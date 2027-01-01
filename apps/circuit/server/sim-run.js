import { parentPort, workerData } from 'node:worker_threads'
import { loadEngine } from './simulate.js'
import { measureBoard } from '../shared/physics/measure.js'
import { measureDesign } from '../shared/sim/measure.js'

try {
  const { engine, models, presets } = loadEngine()
  const { design, board, options } = workerData
  const result = measureDesign(engine, design, models, presets, options)
  if (board && result.ran !== false) {
    const { issues, ...found } = measureBoard(engine, design, board, models, presets, options)
    result.board = found
  }
  parentPort.postMessage({ result })
} catch (error) {
  parentPort.postMessage({ error: error?.message || String(error) })
}
