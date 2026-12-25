import { autoRoute } from './router.js'
import { cleanDesign } from './clean.js'

const TASKS = { route: autoRoute, clean: cleanDesign }

addEventListener('message', ({ data: { task, design, options } }) => {
  const result = TASKS[task](design, options)
  postMessage({ design, result })
})
