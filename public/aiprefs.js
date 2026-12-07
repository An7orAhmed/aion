import { shortPath } from './core.js'

const KEY = 'hub.aiprefs'
const FIELDS = ['providerId', 'model', 'permission', 'effort']

const load = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '{}')
  } catch {
    return {}
  }
}
const prefs = load()
const keyOf = project => shortPath(String(project || '').trim().replace(/\/+$/, ''))

let globalAi = { agent: 'claude', providerId: '', model: '', effort: '' }

export const setGlobalAi = ai => {
  if (ai?.agent) globalAi = ai
}

export const getGlobalAi = () => globalAi

let learnAi = { agent: '' }

export const setLearnAi = ai => {
  learnAi = ai?.agent ? ai : { agent: '' }
}

export const getLearnAi = () => learnAi

export const projectAgent = (project, fallback) => prefs[keyOf(project)]?.agent || fallback || globalAi.agent

export function agentPrefs(project, agent) {
  const own = prefs[keyOf(project)]?.[agent]
  if (own) return { agent, ...own }
  return agent === globalAi.agent ? { agent, providerId: globalAi.providerId, model: globalAi.model, effort: globalAi.effort } : { agent }
}

export const projectPrefs = project => agentPrefs(project, projectAgent(project))

export const learnPrefs = project => learnAi.agent ? { ...learnAi } : projectPrefs(project)

export function saveAiPrefs(project, rows) {
  const key = keyOf(project)
  if (!key || !rows.length) return
  const next = { ...prefs[key], agent: rows[0].agent }
  rows.forEach(row => {
    next[row.agent] = Object.fromEntries(FIELDS.map(f => [f, String(row[f] ?? '').trim()]))
  })
  prefs[key] = next
  localStorage.setItem(KEY, JSON.stringify(prefs))
}
