const LOW_PCT = 10
const DAY = 24 * 60 * 60 * 1000
const IN_USE_MS = 7 * DAY
const NAMES = { claude: 'Claude', codex: 'Codex', antigravity: 'Antigravity' }

export function limitBuckets(agent, model, data) {
  if (!data) return { buckets: [], group: '' }
  if (agent !== 'antigravity') return { buckets: data.buckets || [], group: '' }
  const groups = data.groups || []
  const wanted = /claude|gpt|o[134]/i.test(model || '') ? '3p' : 'gemini'
  const group = groups.find(({ match }) => match === wanted) || groups[0]
  return { buckets: group?.buckets || [], group: group?.name || '' }
}

const lastUsed = run => run.turnStartedAt || run.startedAt || run.createdAt

export function runsInUse(runs, now) {
  const latest = new Map()
  for (const run of runs) {
    if (!NAMES[run.agent] || now - lastUsed(run) > IN_USE_MS) continue
    if (!latest.has(run.agent) || lastUsed(run) > lastUsed(latest.get(run.agent))) latest.set(run.agent, run)
  }
  return [...latest.values()]
}

const pad = number => String(number).padStart(2, '0')

function backAt(resetAt, now) {
  if (!resetAt) return ''
  const date = new Date(resetAt)
  if (resetAt - now < DAY) return `, back at ${pad(date.getHours())}:${pad(date.getMinutes())}`
  return `, back on ${date.toLocaleDateString('en-US', { weekday: 'long' })}`
}

export function lowLimits(runs, quotas, now) {
  return runsInUse(runs, now).flatMap(run => {
    const [tightest] = limitBuckets(run.agent, run.liveModel || run.model, quotas[run.agent]).buckets
      .filter(({ remaining, resetAt }) => remaining != null && remaining <= LOW_PCT && !(resetAt && resetAt <= now))
      .sort((a, b) => a.remaining - b.remaining || (b.resetAt || 0) - (a.resetAt || 0))
    if (!tightest) return []
    const left = Math.round(tightest.remaining)
    const state = left > 0 ? `has ${left}% left` : 'limit is used up'
    return [{ key: `limit:${run.agent}:${tightest.window}:${left > 0 ? 'low' : 'out'}`, text: `${NAMES[run.agent]} ${state}${backAt(tightest.resetAt, now)}` }]
  })
}
