import { buildNetlist, spanFor } from '../sim/netlist.js'
import { createProbe } from '../sim/probe.js'
import { unwrap } from '../sim/runner.js'
import { applySettings } from '../sim/measure.js'
import { createBoardModel } from './board.js'
import { createSampler } from './sample.js'

const STEPS_PER_SPAN = 1000
const CHUNK_STEPS = 256
const WINDOWS = 20
const SAMPLES = 256
const HOTTEST = 12
const round = value => Number(value.toPrecision(4))

export function boardInput(sch, pcb, built, probe) {
  const refs = new Map(sch.parts.map(({ id, ref }) => [id, ref]))
  return {
    pcb,
    terminals: probe.terminals,
    devices: probe.devices.map(device => ({ ...device, ref: refs.get(device.id) })),
    nets: Object.fromEntries(Object.keys(built.nets).map(net => [net, probe.columnOf(net) ?? -1]))
  }
}

export function measureBoard(engine, sch, pcb, models, presets, { span, settings = {}, feeds, skip, firmware, celsius } = {}) {
  const built = buildNetlist(sch, models, presets, { feeds, skip, firmware })
  const issues = built.issues.map(({ level, text }) => ({ level, text }))
  if (built.issues.some(({ level }) => level === 'error')) return { ran: false, issues }
  applySettings(built, settings)
  const length = span || spanFor(built.netlist)
  const step = length / STEPS_PER_SPAN
  const layout = unwrap(engine.tranStart(JSON.stringify(built.netlist), JSON.stringify({ tstop: length * 2, tstep: step, tmax: step, endless: true, uic: true })))
  try {
    const model = createBoardModel(boardInput(sch, pcb, built, createProbe(built, layout)))
    const sampler = createSampler(SAMPLES)
    const first = engine.tranAdvance(0, 0, true)
    sampler.reset(first.length)
    sampler.add(first)
    for (let window = 1; window <= WINDOWS; window++) {
      const until = length * window / WINDOWS
      for (let rows = engine.tranAdvance(until, CHUNK_STEPS, false); rows.length; rows = engine.tranAdvance(until, CHUNK_STEPS, false)) sampler.add(rows)
      model.update({ ...sampler.take(), tau: length / 4 })
    }
    const warm = model.warmUp({ celsius })
    const again = model.warmUp({ celsius })
    const { found, temps } = model.findings(again || warm)
    return {
      ran: true,
      span: length,
      air: again.celsius,
      board: { max: round(again.heat.max), at: again.heat.at.map(round), watts: round(again.heat.power), copperWatts: round(again.copperWatts) },
      parts: Object.fromEntries([...temps].sort(([, a], [, b]) => b.watts - a.watts).slice(0, HOTTEST).map(([ref, { watts, board, chip }]) => [ref, { watts: round(watts), board: round(board), ...(chip !== null && { chip: round(chip) }) }])),
      findings: found.map(({ level, text, at }) => ({ level, text, ...(at && { at: at.map(round) }) })),
      issues
    }
  } finally {
    engine.tranStop()
  }
}
