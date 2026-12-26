import { getSettings } from '../../../core/settings.js'
import { runTool } from '../../../core/tools.js'

const RUNS_COMMANDS = { claude: ['auto', 'bypassPermissions'], codex: ['full'], antigravity: ['full'] }
const DETAIL = 1500
const callTool = async (id, input) => (await runTool(id, input, { by: 'run' })).result
let turn = Promise.resolve()

async function check(run, call, isCurrent) {
  if (!isCurrent()) return null
  const { count } = await call('safety.changes', { project: run.cwd, point: run.point })
  if (!count || !isCurrent()) return null
  const { result, why = '', checks } = await call('safety.check', { project: run.cwd })
  if (!isCurrent()) return null
  return { state: result, why, checks: checks.map(({ name, state, detail = '' }) => ({ name, state, detail: detail.slice(-DETAIL) })) }
}

export async function checkAfter(run, { call = callTool, isCurrent = () => true } = {}) {
  if (!run.point || run.worktree || !RUNS_COMMANDS[run.agent]?.includes(run.permission)) return null
  if (!(await getSettings()).checkRuns) return null
  const next = turn.then(() => check(run, call, isCurrent)).catch(() => null)
  turn = next
  return next
}
