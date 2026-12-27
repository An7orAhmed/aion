import { boardState } from './core.js'
import { checkCrosstalk } from './crosstalk.js'
import { planeMap } from './crosssection.js'
import { checkEmc } from './emc.js'
import { checkHumidity } from './humidity.js'
import { computeAllPours } from './pour.js'
import { checkPower, environmentOf } from './power.js'
import { checkHold, checkImpedance, checkTiming, signalSpace } from './signals.js'
import { stackupOf } from './stackup.js'
import { checkVibration } from './vibration.js'

export const NOT_COVERED = ['radiation from cables and the case', 'eye diagrams', 'ESD', 'shock', 'corrosion over years']

const CHECKS = {
  impedance: ({ pcb, space }) => checkImpedance(pcb, space),
  timing: ({ pcb, space }) => checkTiming(pcb, space),
  hold: ({ pcb, space }) => checkHold(pcb, space),
  crosstalk: ({ pcb, space }) => checkCrosstalk(pcb, space),
  emc: ({ pcb, pads, space }) => checkEmc(pcb, pads, space),
  heat: ({ pcb, pads, space, environment }) => checkPower(pcb, pads, space, environment),
  vibration: ({ pcb, space, environment }) => checkVibration(pcb, space, environment),
  humidity: ({ pcb, space, environment }) => checkHumidity(pcb, space, environment)
}
export const CHECK_IDS = Object.keys(CHECKS)

export function pickChecks(names) {
  if (!names) return CHECK_IDS
  const unknown = names.filter(name => !CHECKS[name])
  if (unknown.length || !names.length) throw new Error(`Checks are ${CHECK_IDS.join(', ')}`)
  return CHECK_IDS.filter(name => names.includes(name))
}

const stateOf = (issues, missing) => issues.some(({ level }) => level === 'error') ? 'failed' : missing.length ? 'not checked' : 'passed'

export function validateBoard(pcb, { checks } = {}) {
  if (pcb.kind !== 'pcb') throw new Error('Only a board can be validated')
  const picked = pickChecks(checks)
  const environment = environmentOf(pcb)
  const stackup = stackupOf(pcb)
  const { pads, ratsnest } = boardState(pcb, { pours: true })
  const pours = computeAllPours(pcb, pads, { step: 0.25 })
  const missing = []
  if (!pcb.tracks?.length) missing.push('Route the board first')
  else if (ratsnest.length) missing.push(`Route the board first, ${ratsnest.length} open`)
  if (!environment.isSet) missing.push(`No environment set, used ${environment.temps.join(', ')}°C in open air. Use env <pcb> --temps -20,25,60 --air sealed`)
  const space = signalSpace(pcb, pads, { stackup, pours, planes: planeMap(pours) }, environment.temps)
  const found = Object.fromEntries(picked.map(name => [name, CHECKS[name]({ pcb, pads, space, environment })]))
  const issues = picked.flatMap(name => found[name].issues.map(issue => ({ ...issue, check: name })))
  const { isSet, ...setup } = environment
  return {
    result: stateOf(issues, [...missing, ...picked.flatMap(name => found[name].missing)]),
    checks: Object.fromEntries(CHECK_IDS.map(name => [name, found[name] ? stateOf(found[name].issues, [...missing, ...found[name].missing]) : 'skipped'])),
    environment: setup,
    stackup: { source: stackup.source, gaps: stackup.gaps },
    ...Object.fromEntries(picked.map(name => [name, found[name].rows])),
    issues, missing: [...missing, ...picked.flatMap(name => found[name].missing)], 'not covered': NOT_COVERED
  }
}
