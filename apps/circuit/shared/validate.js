import { boardState } from './core.js'
import { planeMap } from './crosssection.js'
import { computeAllPours } from './pour.js'
import { checkPower, environmentOf } from './power.js'
import { checkSignals } from './signals.js'
import { stackupOf } from './stackup.js'

export const NOT_COVERED = ['crosstalk', 'EMC', 'hold time', 'vibration', 'humidity']

export function validateBoard(pcb) {
  if (pcb.kind !== 'pcb') throw new Error('Only a board can be validated')
  const environment = environmentOf(pcb)
  const stackup = stackupOf(pcb)
  const { pads, ratsnest } = boardState(pcb, { pours: true })
  const pours = computeAllPours(pcb, pads, { step: 0.25 })
  const missing = []
  if (!pcb.tracks?.length) missing.push('Route the board first')
  else if (ratsnest.length) missing.push(`Route the board first, ${ratsnest.length} open`)
  if (!environment.isSet) missing.push(`No environment set, used ${environment.temps.join(', ')}°C in open air. Use env <pcb> --temps -20,25,60 --air sealed`)
  const signals = checkSignals(pcb, pads, { stackup, planes: planeMap(pours) }, environment.temps)
  if (stackup.source === 'guess' && signals.impedance.length) missing.push('Impedance needs the real stackup of the fab. Use stackup <pcb>')
  const power = checkPower(pcb, pads, { stackup, pours }, environment)
  const issues = [...signals.issues, ...power.issues]
  missing.push(...signals.missing, ...power.missing)
  const { isSet, ...setup } = environment
  return {
    result: issues.some(({ level }) => level === 'error') ? 'failed' : missing.length ? 'not checked' : 'passed',
    environment: setup,
    stackup: { source: stackup.source, gaps: stackup.gaps },
    impedance: signals.impedance, timing: signals.timing, heat: power.heat,
    issues, missing, 'not covered': NOT_COVERED
  }
}
