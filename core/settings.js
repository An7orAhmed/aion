import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from './files.js'

export const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json')
const UNITS = ['usd', 'tokens']
const PERIODS = ['daily', 'weekly', 'monthly']
const listeners = new Set()

export const onSettings = fn => listeners.add(fn)

export const DEFAULT_SETTINGS = {
  budgets: { daily: null, weekly: null, monthly: null },
  liveMinutes: 10,
  maxParallel: 3,
  checkRuns: true,
  budgetStop: false,
  cacheEngine: { enabled: false, ttl: 5, hours: 12, cap: null, breakEven: false },
  ai: { agent: 'claude', providerId: '', model: '', effort: '', commitModel: '' },
  businessAi: { agent: '', providerId: '', model: '', effort: '' },
  businessEnabled: true,
  personalEnabled: true,
  studioEnabled: false,
  dictationEnabled: false,
  dictationLanguage: 'auto',
  wakeEnabled: false,
  wakeOwnerOnly: false,
  wakeMicrophone: '',
  microphoneMuted: false,
  outputDir: '',
  outputPast: []
}

const LANGUAGES = ['auto', 'bn', 'en']
const AI_EFFORTS = { claude: ['low', 'medium', 'high', 'xhigh', 'max'], codex: ['minimal', 'low', 'medium', 'high', 'xhigh'], antigravity: ['low', 'medium', 'high', 'xhigh', 'max'] }

function aiSettings(next = {}, current) {
  const a = { ...current, ...next }
  const agent = AI_EFFORTS[a.agent] ? a.agent : 'claude'
  const clean = v => String(v || '').trim().slice(0, 120)
  if (/\s/.test(clean(a.model) + clean(a.commitModel))) throw httpError(400, 'Model name has spaces')
  return { agent, providerId: clean(a.providerId), model: clean(a.model), effort: AI_EFFORTS[agent].includes(a.effort) ? a.effort : '', commitModel: clean(a.commitModel) }
}

function businessAiSettings(next = {}, current) {
  const a = { ...current, ...next }
  if (!AI_EFFORTS[a.agent]) return { agent: '', providerId: '', model: '', effort: '' }
  const clean = v => String(v || '').trim().slice(0, 120)
  if (/\s/.test(clean(a.model))) throw httpError(400, 'Model name has spaces')
  return { agent: a.agent, providerId: clean(a.providerId), model: clean(a.model), effort: AI_EFFORTS[a.agent].includes(a.effort) ? a.effort : '' }
}

export const ENGINE_TTLS = [5, 60]
export const ENGINE_HOURS = [1, 4, 12, 24]

function engineSettings(next = {}, current) {
  const e = { ...current, ...next }
  const cap = Number(e.cap)
  return {
    enabled: Boolean(e.enabled),
    ttl: ENGINE_TTLS.includes(Number(e.ttl)) ? Number(e.ttl) : current.ttl,
    hours: ENGINE_HOURS.includes(Number(e.hours)) ? Number(e.hours) : current.hours,
    cap: cap > 0 ? cap : null,
    breakEven: Boolean(e.breakEven)
  }
}

export async function getSettings() {
  const saved = await readJson(SETTINGS_FILE, {})
  return { ...DEFAULT_SETTINGS, ...saved, budgets: { ...DEFAULT_SETTINGS.budgets, ...saved.budgets }, cacheEngine: { ...DEFAULT_SETTINGS.cacheEngine, ...saved.cacheEngine }, ai: { ...DEFAULT_SETTINGS.ai, ...saved.ai }, businessAi: { ...DEFAULT_SETTINGS.businessAi, ...saved.businessAi } }
}

export async function setSettings(body) {
  const current = await getSettings()
  const budgets = { ...current.budgets }
  for (const period of PERIODS) {
    const b = body?.budgets?.[period]
    if (b === undefined) continue
    const limit = Number(b?.limit)
    budgets[period] = limit > 0 && UNITS.includes(b.unit) ? { limit, unit: b.unit } : null
  }
  const liveMinutes = Number(body?.liveMinutes ?? current.liveMinutes)
  if (!(liveMinutes >= 1 && liveMinutes <= 120)) throw httpError(400, 'Live window must be 1 to 120 minutes')
  const maxParallel = Number(body?.maxParallel ?? current.maxParallel)
  if (!(maxParallel >= 1 && maxParallel <= 8)) throw httpError(400, 'Parallel runs must be 1 to 8')
  const cacheEngine = engineSettings(body?.cacheEngine, current.cacheEngine)
  const ai = aiSettings(body?.ai, current.ai)
  const businessAi = businessAiSettings(body?.businessAi, current.businessAi)
  const businessEnabled = body?.businessEnabled !== undefined ? Boolean(body.businessEnabled) : current.businessEnabled
  const personalEnabled = Boolean(body?.personalEnabled ?? current.personalEnabled)
  const checkRuns = Boolean(body?.checkRuns ?? current.checkRuns)
  const budgetStop = Boolean(body?.budgetStop ?? current.budgetStop)
  const dictationLanguage = LANGUAGES.includes(body?.dictationLanguage) ? body.dictationLanguage : current.dictationLanguage
  const next = { ...current, dictationLanguage, budgets, liveMinutes, maxParallel, checkRuns, budgetStop, cacheEngine, ai, businessAi, businessEnabled, personalEnabled }
  return save(next)
}

async function save(next) {
  await atomicWrite(SETTINGS_FILE, JSON.stringify(next, null, 2))
  listeners.forEach(fn => fn(next))
  return next
}

export const setOutput = async (outputDir, outputPast) => save({ ...await getSettings(), outputDir, outputPast })
export const setStudio = async isOn => save({ ...await getSettings(), studioEnabled: Boolean(isOn) })
export const setDictation = async isOn => save({ ...await getSettings(), dictationEnabled: Boolean(isOn) })
export const setMuted = async isMuted => save({ ...await getSettings(), microphoneMuted: isMuted })
export async function setWake({ wakeEnabled, wakeOwnerOnly, wakeMicrophone }) {
  const current = await getSettings()
  return save({
    ...current,
    wakeEnabled: Boolean(wakeEnabled ?? current.wakeEnabled),
    wakeOwnerOnly: Boolean(wakeOwnerOnly ?? current.wakeOwnerOnly),
    wakeMicrophone: String(wakeMicrophone ?? current.wakeMicrophone).slice(0, 200)
  })
}
