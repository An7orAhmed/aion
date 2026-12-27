import { check } from '../shared/core.js'
import { reviewDesign } from '../shared/review.js'
import { cleanDesign } from '../shared/clean.js'
import { alignSafely, polishSafely, routeAndPolish } from '../shared/touchup.js'
import { wireLabels } from '../shared/wire.js'
import { validateBoard } from '../shared/validate.js'
import { validationHints } from '../shared/report.js'

const validated = design => {
  if (design.kind !== 'pcb' || !design.tracks.length) return []
  try {
    return validationHints(validateBoard(design))
  } catch (error) {
    return [{ level: 'error', text: `Validate: ${error.message}`, ids: [] }]
  }
}
const checkAll = design => ({ issues: check(design), hints: [...validated(design), ...reviewDesign(design).map(text => ({ level: 'info', text }))] })
const TASKS = { check: checkAll, route: routeAndPolish, clean: cleanDesign, align: alignSafely, polish: polishSafely, wire: wireLabels }

addEventListener('message', ({ data: { task, design, options } }) => {
  const result = TASKS[task](design, options)
  postMessage({ design, result })
})
