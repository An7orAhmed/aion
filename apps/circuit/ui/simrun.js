import { api } from '../../shell/ui/core.js'
import { layoutOf, unpackScreens } from '../shared/sim/displays.js'
import { buildNetlist, firmwareChips, spanFor } from '../shared/sim/netlist.js'
import { createProbe } from '../shared/sim/probe.js'
import { MAX_SPEED, SPEEDS } from '../shared/sim/runner.js'
import { formatValue, warningText } from '../shared/sim/value.js'
import { createRecord } from './scope.js'

const SWEEP_SECONDS = 4
const STEPS_PER_SPAN = 1000
const STEPS_PER_PRESS = 50
const LIVE_SPAN = 0.1
const LEVELS = ['error', 'warn', 'info']

const speedText = speed => speed === 'auto' ? 'Auto' : speed === MAX_SPEED ? 'Max' : speed === 1 ? 'Real time' : `${formatValue(speed, 's')}/s`
export const speedOptions = () => ['auto', ...[...SPEEDS].reverse(), MAX_SPEED].map(value => `<option value="${value}">${speedText(value)}</option>`).join('')

let presetsLoad = null
const loadPresets = () => presetsLoad ||= fetch(new URL('../library/sim/presets.json', import.meta.url)).then(res => {
  if (!res.ok) throw new Error('Part values did not load')
  return res.json()
}).catch(error => {
  presetsLoad = null
  throw error
})

export function connect(onEvent, file = './sim-worker.js') {
  const worker = new Worker(new URL(file, import.meta.url), { type: 'module' })
  const waiting = new Map()
  let last = 0
  const fail = message => {
    for (const { reject } of waiting.values()) reject(new Error(message))
    waiting.clear()
  }
  worker.onmessage = ({ data }) => {
    if (data.event) return onEvent(data)
    const call = waiting.get(data.id)
    waiting.delete(data.id)
    if (data.error) call?.reject(new Error(data.error))
    else call?.resolve(data.result)
  }
  worker.onerror = event => {
    fail(event.message || 'Simulator did not load')
    onEvent({ event: 'error', error: event.message || 'Simulator did not load' })
  }
  return {
    call: (command, input, transfer = []) => new Promise((resolve, reject) => {
      waiting.set(++last, { resolve, reject })
      worker.postMessage({ id: last, command, input }, transfer)
    }),
    close() {
      worker.terminate()
      fail('Stopped')
    }
  }
}

let libraryLoad = null
export const loadLibrary = () => libraryLoad ||= (async () => {
  const link = connect(() => {})
  try {
    const [list, presets] = await Promise.all([link.call('models'), loadPresets()])
    return { models: Object.fromEntries(list.map(model => [model.name, model])), presets }
  } finally {
    link.close()
  }
})().catch(error => {
  libraryLoad = null
  throw error
})

async function loadFirmware(project, design, { models, presets }) {
  const chips = firmwareChips(design, models, presets).filter(({ firmware }) => firmware)
  const loaded = await Promise.all(chips.map(async ({ id, ref, firmware, model }) => {
    try {
      return { ref, hex: (await api(`/api/circuit/firmware/hex?${new URLSearchParams({ project, file: firmware, model })}`)).hex }
    } catch (error) {
      return { issue: { level: 'error', text: `${ref}: ${error.message}`, ids: [id] } }
    }
  }))
  return {
    firmware: Object.fromEntries(loaded.filter(({ hex }) => hex).map(({ ref, hex }) => [ref, hex])),
    problems: loaded.flatMap(({ issue }) => issue || [])
  }
}

export function createRun({ project, getDesign }) {
  const listeners = new Set()
  const run = { state: 'off', built: null, probe: null, design: null, stride: 0, devices: [], screens: new Map(), native: null, row: null, time: 0, span: 0, pickedSpan: 0, speed: 'auto', pace: null, values: {}, firmware: [], record: createRecord() }
  let link = null
  let turn = 0
  let early = null
  let warningCount = 0
  let stopped = {}

  const tell = (type, data) => { for (const listener of [...listeners]) listener[type]?.(data) }
  const setState = next => {
    run.state = next
    tell('state', next)
  }
  const note = (entries, isTimed = false) => tell('note', { entries, isTimed })
  const halt = next => {
    turn++
    link?.close()
    link = null
    setState(next)
  }
  const fail = message => {
    halt('failed')
    note([{ level: 'error', text: message }], true)
  }
  const ownerOf = name => [run.built?.owners[name]].filter(Boolean)
  const isLive = () => run.state === 'running' || run.state === 'paused'
  const resolveSpeed = () => run.speed === 'auto' ? run.firmware.length && run.span >= LIVE_SPAN ? 1 : run.span / SWEEP_SECONDS : run.speed

  const onEvent = event => {
    if (!link) return
    if (event.event === 'error') return fail(event.error)
    if (early) return early.push(event)
    const { rows } = event
    run.record.add(rows)
    if (rows.length) run.row = rows.slice(-run.stride)
    run.native = event.native
    for (const screen of unpackScreens(event.screens)) run.screens.set(screen.index, screen)
    run.time = event.time
    run.pace = event.pace
    if (event.warnings.length !== warningCount || Object.keys(event.stopped).length !== Object.keys(stopped).length) {
      warningCount = event.warnings.length
      stopped = event.stopped
      note([
        ...event.warnings.map(warning => ({ level: 'warn', text: warningText(warning), ids: ownerOf(warning.instance) })),
        ...Object.entries(stopped).map(([ref, reason]) => ({ level: 'error', text: `${ref}: firmware stopped, ${reason}`, ids: ownerOf(ref) }))
      ], true)
    }
    tell('frame', event)
  }

  const start = async ({ isPaused = false } = {}) => {
    halt('starting')
    const mine = turn
    Object.assign(run, { probe: null, row: null, time: 0, pace: null, devices: [], screens: new Map() })
    warningCount = 0
    stopped = {}
    early = []
    run.record.reset(0)
    tell('reset')
    try {
      link = connect(onEvent)
      const library = await loadLibrary()
      const { models, presets } = library
      const design = run.design = getDesign()
      const { firmware, problems } = await loadFirmware(project, design, library)
      if (mine !== turn) return
      const built = run.built = buildNetlist(design, models, presets, { firmware })
      built.issues.unshift(...problems)
      for (const { ref, param, kind, value } of built.live) {
        const key = `${ref} ${param}`
        run.values[key] = kind === 'momentary' ? value : run.values[key] ?? value
      }
      run.firmware = Object.keys(firmware)
      tell('built')
      note([...built.issues].sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level)))
      if (built.issues.some(({ level }) => level === 'error')) return halt('failed')
      run.span = run.pickedSpan || spanFor(built.netlist)
      const netlist = { ...built.netlist, instances: built.netlist.instances.map(item => {
        const own = built.live.filter(({ ref }) => ref === item.name).map(({ param }) => [param, run.values[`${item.name} ${param}`]])
        return own.length ? { ...item, params: { ...item.params, ...Object.fromEntries(own) } } : item
      }) }
      const step = run.span / STEPS_PER_SPAN
      const layout = await link.call('start', { netlist, options: { tstop: 1e6 * run.span, tstep: step, tmax: step, endless: true, uic: true }, speed: resolveSpeed(), isPaused })
      if (mine !== turn) return
      run.stride = layout.stride
      run.devices = layoutOf(layout, netlist.instances, models)
      run.probe = createProbe(built, layout)
      run.record.reset(run.stride)
      tell('ready')
      setState(isPaused ? 'paused' : 'running')
      note([{ level: 'info', text: `Running, ${netlist.instances.length} parts, ${run.nets().length} nets${run.firmware.length ? `, firmware in ${run.firmware.join(', ')}` : ''}` }])
      const waiting = early
      early = null
      waiting.forEach(onEvent)
    } catch (error) {
      if (mine === turn) fail(error.message)
    }
  }

  return Object.assign(run, {
    start,
    isLive,
    nets: () => run.built ? Object.keys(run.built.nets).filter(net => run.built.nets[net] !== '0') : [],
    on(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    toggle() {
      if (run.state === 'starting') return
      if (!isLive()) return start()
      const isPausing = run.state === 'running'
      link.call(isPausing ? 'pause' : 'resume').catch(() => {})
      run.pace = null
      setState(isPausing ? 'paused' : 'running')
      note([{ level: 'info', text: isPausing ? 'Paused' : 'Resumed' }], true)
    },
    async step() {
      if (run.state === 'starting') return
      if (!isLive()) await start({ isPaused: true })
      if (!isLive()) return
      link.call('step', run.span / STEPS_PER_PRESS).catch(() => {})
      run.pace = null
      if (run.state !== 'paused') setState('paused')
    },
    close() {
      if (run.state === 'off') return
      run.row = null
      halt('off')
    },
    changed() {
      if (run.state === 'off' || run.state === 'stale') return
      run.row = null
      halt('stale')
      note([{ level: 'info', text: 'Sheet changed, run it again' }])
    },
    setSpan(value) {
      run.pickedSpan = value
      return start()
    },
    setSpeed(value) {
      run.speed = value
      run.pace = null
      if (isLive()) link.call('speed', resolveSpeed()).catch(() => {})
    },
    wantedSpeed: resolveSpeed,
    setLive(index, value) {
      const item = run.built?.live[index]
      if (!item || !Number.isFinite(value)) return Promise.resolve()
      run.values[`${item.ref} ${item.param}`] = value
      tell('live', { index, value })
      return isLive() ? link.call('param', { device: item.ref, param: item.param, value }) : Promise.resolve()
    },
    send: (device, text) => link.call('send', { device, text })
  })
}
