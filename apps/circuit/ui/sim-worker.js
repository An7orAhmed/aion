import init, * as engine from '../vendor/sim/engine.js'
import { createRunner, unwrap } from '../shared/sim/runner.js'

const ready = init()
const runner = createRunner(engine, {
  emit: event => postMessage(event, event.rows ? [event.rows.buffer, event.native.buffer, event.screens.buffer] : []),
  now: () => performance.now(),
  schedule: (run, delay) => setTimeout(run, delay),
  cancel: timer => clearTimeout(timer)
})
const commands = {
  models: () => unwrap(engine.libraryInfo()),
  start: runner.start,
  resume: runner.resume,
  pause: runner.pause,
  stop: runner.stop,
  speed: runner.setSpeed,
  step: runner.step,
  send: ({ device, text }) => runner.send(device, text),
  param: ({ device, param, value }) => runner.setParam(device, param, value)
}

addEventListener('message', async ({ data: { id, command, input } }) => {
  try {
    await ready
    postMessage({ id, result: commands[command](input) })
  } catch (error) {
    postMessage({ id, error: error?.message || String(error) })
  }
})
