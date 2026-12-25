import { cleanDesign } from './clean.js'
import { alignSafely, polishSafely, routeAndPolish } from './touchup.js'
import { wireLabels } from './wire.js'

const TASKS = { route: routeAndPolish, clean: cleanDesign, align: alignSafely, polish: polishSafely, wire: wireLabels }

addEventListener('message', ({ data: { task, design, options } }) => {
  const result = TASKS[task](design, options)
  postMessage({ design, result })
})
