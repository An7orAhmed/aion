const FRAME_MS = 16
const BUDGET_MS = 30
const MAX_WALL_MS = 100
const CHUNK_STEPS = 64
const MAX_FRAME_ROWS = 4000

export function unwrap(json) {
  const { ok, result, models, error } = JSON.parse(json)
  if (!ok) throw new Error(String(error || 'Simulation failed'))
  return result ?? models
}

const joinRows = chunks => {
  const rows = new Float64Array(chunks.reduce((sum, { length }) => sum + length, 0))
  let at = 0
  for (const chunk of chunks) {
    rows.set(chunk, at)
    at += chunk.length
  }
  return rows
}

export function thinRows(rows, stride, limit = MAX_FRAME_ROWS) {
  const count = rows.length / stride
  if (count <= limit) return rows
  const out = new Float64Array(limit * stride)
  for (let index = 0; index < limit; index++) {
    const from = Math.round(index * (count - 1) / (limit - 1)) * stride
    out.set(rows.subarray(from, from + stride), index * stride)
  }
  return out
}

export function createRunner(engine, { emit, now, schedule, cancel }) {
  let isActive = false
  let isRunning = false
  let speed = 1
  let time = 0
  let target = 0
  let last = 0
  let timer = null
  let stride = 1

  const pause = () => {
    isRunning = false
    cancel(timer)
  }
  const stop = () => {
    pause()
    isActive = false
    engine.tranStop()
  }
  const publish = chunks => {
    const status = unwrap(engine.tranStatus())
    time = status.time
    emit({ event: 'frame', rows: thinRows(joinRows(chunks), stride), time, warnings: status.warnings, serial: status.serial, bauds: status.bauds, stopped: status.stopped, native: engine.tranNative(), screens: engine.tranScreens() })
  }
  const tick = () => {
    if (!isRunning) return
    const wall = Math.min(now() - last, MAX_WALL_MS) / 1000
    last = now()
    target += wall * speed
    const deadline = last + BUDGET_MS
    try {
      const chunks = []
      while (now() < deadline) {
        const chunk = engine.tranAdvance(target, CHUNK_STEPS, false)
        if (!chunk.length) break
        chunks.push(chunk)
      }
      if (chunks.length) publish(chunks)
    } catch (error) {
      stop()
      return emit({ event: 'error', error: error?.message || String(error) })
    }
    const isBehind = time < target
    if (isBehind) target = time
    timer = schedule(tick, isBehind ? 0 : FRAME_MS)
  }
  const resume = () => {
    if (!isActive || isRunning) return
    isRunning = true
    target = time
    last = now()
    timer = schedule(tick, 0)
  }
  return {
    start({ netlist, options, speed: wanted }) {
      stop()
      const layout = unwrap(engine.tranStart(JSON.stringify(netlist), JSON.stringify(options)))
      isActive = true
      speed = wanted
      time = 0
      const first = engine.tranAdvance(0, 0, true)
      stride = first.length
      publish([first])
      resume()
      return { ...layout, stride }
    },
    resume,
    pause,
    stop,
    setSpeed(wanted) {
      speed = wanted
      target = time
    },
    send(device, text) {
      if (isActive) engine.tranSerialIn(device, text)
    },
    setParam(device, param, value) {
      if (isActive) engine.tranSetParam(device, param, value)
    }
  }
}
