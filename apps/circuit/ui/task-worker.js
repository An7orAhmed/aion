import { check } from '../shared/core.js'
import { reviewDesign } from '../shared/review.js'
import { cleanDesign } from '../shared/clean.js'
import { alignSafely, polishSafely, routeAndPolish } from '../shared/touchup.js'
import { wireLabels } from '../shared/wire.js'
import { CHECK_IDS, validateBoard } from '../shared/validate.js'
import { validationHints } from '../shared/report.js'

const validated = (design, checks) => {
  if (design.kind !== 'pcb' || !design.tracks.length || !checks.length) return { hints: [], states: {} }
  try {
    const out = validateBoard(design, { checks })
    return { hints: validationHints(out), states: out.checks }
  } catch (error) {
    return { hints: [{ level: 'error', text: `Validate: ${error.message}`, ids: [] }], states: Object.fromEntries(checks.map(name => [name, 'failed'])) }
  }
}
const stateOf = issues => issues.some(({ level }) => level === 'error') ? 'failed' : 'passed'
function checkAll(design, { checks = ['rules', 'layout', ...CHECK_IDS] } = {}) {
  const has = name => checks.includes(name)
  const real = validated(design, CHECK_IDS.filter(has))
  const issues = has('rules') ? check(design) : []
  const layout = has('layout') ? reviewDesign(design).map(text => ({ level: 'info', text })) : []
  return { issues, hints: [...real.hints, ...layout], states: { ...real.states, ...(has('rules') && { rules: stateOf(issues) }), ...(has('layout') && { layout: 'passed' }) } }
}
const TASKS = { check: checkAll, route: routeAndPolish, clean: cleanDesign, align: alignSafely, polish: polishSafely, wire: wireLabels }

addEventListener('message', ({ data: { task, design, options } }) => {
  const result = TASKS[task](design, options)
  postMessage({ design, result })
})
