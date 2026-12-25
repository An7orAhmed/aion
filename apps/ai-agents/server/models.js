import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite } from '../../../core/files.js'
import { claudeToken } from './quotas.js'
import { broadcast } from '../../../core/ws.js'

const MODELS_FILE = path.join(DATA_DIR, 'models.json')
const MODELS_URL = 'https://api.anthropic.com/v1/models?limit=1000'
const DAY = 86400000
const CHECK_EVERY = 3600000
const FAMILY_ORDER = ['opus', 'sonnet', 'haiku', 'fable']

export const DEFAULT_CLAUDE_MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'claude-fable-5-2']

let store = null
let scanning = null

async function loadStore() {
  store ??= await readJson(MODELS_FILE, {})
  return store
}

async function authHeaders() {
  const key = process.env.ANTHROPIC_API_KEY
  if (key) return { 'x-api-key': key }
  const auth = await claudeToken()
  return auth ? { Authorization: `Bearer ${auth.token}`, 'anthropic-beta': 'oauth-2025-04-20' } : null
}

const familyOf = id => /^claude-([a-z]+)-/.exec(id)?.[1] || ''
const rank = family => {
  const i = FAMILY_ORDER.indexOf(family)
  return i < 0 ? FAMILY_ORDER.length : i
}

export function latestPerFamily(models) {
  const newest = new Map()
  for (const m of models) {
    const family = familyOf(m.id)
    if (!family || /-\d{8}$/.test(m.id)) continue
    const prev = newest.get(family)
    if (!prev || Date.parse(m.created_at) > Date.parse(prev.created_at)) newest.set(family, m)
  }
  return [...newest.entries()].sort((a, b) => rank(a[0]) - rank(b[0])).map(([, m]) => m.id)
}

async function fetchClaudeModels() {
  const headers = await authHeaders()
  if (!headers) throw new Error('No Claude credentials')
  const res = await fetch(MODELS_URL, {
    headers: { ...headers, 'anthropic-version': '2023-06-01', 'User-Agent': 'aion' },
    signal: AbortSignal.timeout(15000)
  })
  if (!res.ok) throw new Error(`Models API ${res.status}`)
  const { data = [] } = await res.json()
  return data.filter(m => m?.id?.startsWith('claude-'))
}

async function runScan() {
  const s = await loadStore()
  const prev = s.claude || DEFAULT_CLAUDE_MODELS
  try {
    const all = await fetchClaudeModels()
    const latest = latestPerFamily(all)
    if (!latest.length) throw new Error('Empty model list')
    const added = latest.filter(id => !prev.includes(id))
    store = { checkedAt: Date.now(), claude: latest, available: all.map(m => m.id), added, error: null }
    if (added.length) broadcast({ type: 'models', added })
  } catch (e) {
    store = { ...s, checkedAt: Date.now(), error: e.message }
  }
  await atomicWrite(MODELS_FILE, JSON.stringify(store, null, 2)).catch(() => {})
  return modelStatus()
}

export function scanModels() {
  scanning ??= runScan().finally(() => { scanning = null })
  return scanning
}

export async function claudeModels() {
  const s = await loadStore()
  return s.claude?.length ? s.claude : DEFAULT_CLAUDE_MODELS
}

export async function modelStatus() {
  const s = await loadStore()
  return { checkedAt: s.checkedAt || null, claude: await claudeModels(), added: s.added || [], error: s.error || null }
}

export function startModelScan() {
  const tick = async () => {
    const s = await loadStore()
    if (!s.checkedAt || Date.now() - s.checkedAt >= DAY) await scanModels()
  }
  tick().catch(() => {})
  setInterval(() => tick().catch(() => {}), CHECK_EVERY).unref()
}
