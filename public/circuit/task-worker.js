import { check } from './core.js'
import { reviewDesign } from './review.js'
import { cleanDesign } from './clean.js'
import { alignSafely, polishSafely, routeAndPolish } from './touchup.js'
import { wireLabels } from './wire.js'

const checkAll = design => ({ issues: check(design), hints: reviewDesign(design).map(text => ({ level: 'info', text })) })
const TASKS = { check: checkAll, route: routeAndPolish, clean: cleanDesign, align: alignSafely, polish: polishSafely, wire: wireLabels }

addEventListener('message', ({ data: { task, design, options } }) => {
  const result = TASKS[task](design, options)
  postMessage({ design, result })
})
