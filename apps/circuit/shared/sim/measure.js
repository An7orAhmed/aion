import { isScreen, layoutOf, textOf, unpackScreens } from './displays.js'
import { GROUND, buildNetlist, spanFor } from './netlist.js'
import { thinRows, unwrap } from './runner.js'
import { warningText } from './value.js'

const STEPS_PER_SPAN = 1000
const CHUNK_STEPS = 256
const MAX_SERIAL = 4000
const SUPPLIES = new Set(['vsource', 'battery', 'solar_cell'])
const NOISE = 1e-9
const round = value => Math.abs(value) < NOISE ? 0 : Number(value.toPrecision(5))

export const libraryOf = engine => Object.fromEntries(unwrap(engine.libraryInfo()).map(model => [model.name, model]))

export function applySettings(built, settings) {
  for (const [ref, value] of Object.entries(settings)) {
    const control = built.live.find(item => item.ref === ref)
    if (!control) throw new Error(`${ref} has no switch or slider, there are: ${built.live.map(item => item.ref).join(', ') || 'none'}`)
    const instance = built.netlist.instances.find(({ name }) => name === ref)
    instance.params = { ...instance.params, [control.param]: value }
  }
}

function pickNets(nets, wanted) {
  const shown = Object.keys(nets).filter(net => nets[net] !== GROUND)
  const unknown = wanted?.find(net => !shown.includes(net))
  if (unknown) throw new Error(`No net ${unknown}, there are: ${shown.join(', ')}`)
  return wanted || shown
}

export function measureDesign(engine, design, models, presets, { span, from = 0, nets: wanted, points = 0, settings = {}, feeds, skip, firmware, send = {} } = {}) {
  const built = buildNetlist(design, models, presets, { feeds, skip, firmware })
  const issues = built.issues.map(({ level, text }) => ({ level, text }))
  if (built.issues.some(({ level }) => level === 'error')) return { ran: false, issues }
  applySettings(built, settings)
  for (const ref of Object.keys(send)) if (!built.netlist.instances.find(({ name, firmware: text }) => name === ref && text)) throw new Error(`${ref} has no firmware that could read this`)
  const nets = pickNets(built.nets, wanted)
  const length = span || spanFor(built.netlist)
  if (from >= length) throw new Error('from must be before the end')
  const step = length / STEPS_PER_SPAN
  const layout = unwrap(engine.tranStart(JSON.stringify(built.netlist), JSON.stringify({ tstop: length * 2, tstep: step, tmax: step, endless: true, uic: true })))
  try {
    const columns = new Map(layout.names.map((name, index) => [name, 1 + index]))
    const sources = built.netlist.instances.filter(({ name, model }) => SUPPLIES.has(model) && columns.has(`I(${name})`))
    const devices = layoutOf(layout, built.netlist.instances, models)
    const tracks = [
      ...devices.filter(device => !isScreen(device)).flatMap(({ name, outputs }) => Object.entries(outputs).map(([output, column]) => ({ name: `${name} ${output}`, column, sign: 1, group: 'outputs' }))),
      ...nets.filter(net => columns.has(built.nets[net])).map(net => ({ name: net, column: columns.get(built.nets[net]), sign: 1, group: 'nets' })),
      ...sources.map(({ name }) => ({ name, column: columns.get(`I(${name})`), sign: -1, group: 'supplyCurrents' }))
    ].map(track => ({ ...track, min: Infinity, max: -Infinity, sum: 0, last: NaN }))
    const first = engine.tranAdvance(0, 0, true)
    const stride = first.length
    let kept = new Float64Array(0)
    let weight = 0
    let before = null
    let time = 0
    const keep = rows => {
      const joined = new Float64Array(kept.length + rows.length)
      joined.set(kept)
      joined.set(rows, kept.length)
      kept = thinRows(joined, stride)
    }
    const add = rows => {
      for (let at = 0; at < rows.length; at += stride) {
        time = rows[at]
        const slice = before === null || time < from ? 0 : time - before
        if (time >= from) weight += slice
        for (const track of tracks) {
          const value = rows[at + track.column] * track.sign
          track.last = value
          if (time < from) continue
          track.min = Math.min(track.min, value)
          track.max = Math.max(track.max, value)
          track.sum += value * slice
        }
        before = time
      }
      if (points) keep(rows)
      else kept = rows.length ? rows.slice(-stride) : kept
    }
    add(first)
    const waiting = Object.entries(send)
    while (time < length * (1 - 1e-9)) {
      const isEarly = waiting.length > 0 && time < length / 2
      const rows = engine.tranAdvance(isEarly ? length / 2 : length, CHUNK_STEPS, false)
      if (!isEarly) for (const [ref, text] of waiting.splice(0)) engine.tranSerialIn(ref, `${text}\n`)
      if (!rows.length) break
      add(rows)
    }
    const groupOf = group => Object.fromEntries(tracks.filter(track => track.group === group).map(({ name, min, max, sum, last }) => [name, { min: round(min), max: round(max), average: round(weight ? sum / weight : last), end: round(last) }]))
    const samples = thinRows(kept, stride, points || 1)
    const columnOf = index => Array.from({ length: samples.length / stride }, (_, row) => round(samples[row * stride + index]))
    const { warnings, serial, stopped } = unwrap(engine.tranStatus())
    const values = engine.tranNative()
    const screens = new Map(unpackScreens(engine.tranScreens()).map(screen => [screen.index, screen]))
    const shown = Object.fromEntries(devices.filter(isScreen).map(device => {
      const screen = screens.get(device.index)
      return [device.name, textOf(device, values) || (screen ? { width: screen.width, height: screen.height, colors: new Set(screen.pixels).size } : Object.fromEntries(Object.entries(device.outputs).map(([name, column]) => [name, round(kept.at(column - stride) ?? 0)])))]
    }))
    const outputs = groupOf('outputs')
    return {
      ran: true,
      span: length,
      from,
      end: round(time),
      nets: groupOf('nets'),
      supplyCurrents: groupOf('supplyCurrents'),
      ...(Object.keys(outputs).length && { outputs }),
      ...(Object.keys(shown).length && { displays: shown }),
      ...(Object.keys(serial).length && { serial: Object.fromEntries(Object.entries(serial).map(([name, text]) => [name, text.slice(-MAX_SERIAL)])) }),
      ...(points && { samples: { time: columnOf(0), ...Object.fromEntries(tracks.filter(({ group }) => group === 'nets').map(({ name, column }) => [name, columnOf(column)])) } }),
      issues: [...Object.entries(stopped).map(([name, reason]) => ({ level: 'error', text: `${name}: firmware stopped, ${reason}` })), ...issues, ...warnings.map(warning => ({ level: 'warn', text: warningText(warning) }))]
    }
  } finally {
    engine.tranStop()
  }
}
