const UNREAD_MS = 24 * 60 * 60 * 1000
const MAX = 99
const WORKING = new Set(['queued', 'running'])

export const countText = count => count > MAX ? `${MAX}+` : String(count)
const badge = (count, tone, label, mark = '') => count > 0 ? { text: mark + countText(count), tone, title: `${count} ${label}` } : null
const isNews = (item, isRead, status = 'failed') => item.status === status && Date.now() - (item.endedAt || 0) < UNREAD_MS && !isRead(item.id)

export function runsBadge(runs, isRead) {
  const working = runs.filter(run => WORKING.has(run.status))
  return badge(working.filter(run => run.asks?.length).length, 'ask', 'waiting for you')
    || badge(runs.filter(run => isNews(run, isRead)).length, 'bad', 'failed')
    || badge(runs.filter(run => isNews(run, isRead, 'attention')).length, 'ask', 'need attention')
    || badge(working.length, 'live', 'working')
}

export function procsBadge(procs, isRead, external = []) {
  const latest = new Map()
  for (const proc of procs) {
    const key = JSON.stringify([proc.project, proc.commandId])
    if (!latest.has(key) || latest.get(key).startedAt < proc.startedAt) latest.set(key, proc)
  }
  const running = procs.filter(proc => proc.status === 'running').length + external.filter(({ self }) => !self).length
  return {
    failed: badge([...latest.values()].filter(proc => isNews(proc, isRead)).length, 'bad', 'failed'),
    running: badge(running, 'live', 'running')
  }
}

export const gitBadge = git => git
  ? badge(git.conflicts, 'bad', 'in conflict') || badge(git.changed, 'live', 'changed') || badge(git.behind, 'ask', 'to pull', '↓') || badge(git.ahead, 'quiet', 'to push', '↑')
  : null
export const tasksBadge = tasks => tasks ? badge(tasks.total - tasks.done, 'quiet', 'left') : null

export function ordersBadge({ ship, tickets }) {
  const labels = [ship && `${ship} to ship`, tickets && `${tickets} open tickets`].filter(Boolean)
  return labels.length ? { text: countText(ship + tickets), tone: 'ask', title: labels.join(' · ') } : null
}

export function uploadsBadge(uploads) {
  const count = status => uploads.filter(upload => upload.status === status).length
  return badge(count('paused'), 'ask', 'paused') || badge(count('sending'), 'live', 'uploading')
}
