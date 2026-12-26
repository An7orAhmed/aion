import { runTool } from '../../../core/tools.js'

const WAIT_MS = 5000
const READ_ONLY = new Set(['plan', 'read-only'])
const saveProject = run => runTool('safety.save', { project: run.cwd, note: `Before: ${run.title}` }, { by: 'run' })

export async function pointBefore(run, { save = saveProject, wait = WAIT_MS } = {}) {
  if (run.worktree || READ_ONLY.has(run.permission)) return null
  let timer
  const late = new Promise(resolve => (timer = setTimeout(resolve, wait)))
  const saved = await Promise.race([Promise.resolve().then(() => save(run)).catch(() => null), late])
  clearTimeout(timer)
  const point = saved?.result?.point
  return point && point !== run.point ? point : null
}
