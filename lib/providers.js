import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { DATA_DIR, readJson, httpError, expand } from './files.js'
import { parseToml } from './toml.js'
import { ENV_PATH } from './manager.js'
import { childEnv } from './platform.js'

const PROVIDERS_FILE = path.join(DATA_DIR, 'providers.json')
const KEYS_FILE = path.join(DATA_DIR, 'credentials.json')
const AGENTS = ['claude', 'codex', 'antigravity']

const CLAUDE_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']

const BUILTIN = [
  { id: 'anthropic', agent: 'claude', name: 'Anthropic', builtin: true },
  { id: 'openai', agent: 'codex', name: 'OpenAI', builtin: true },
  { id: 'antigravity', agent: 'antigravity', name: 'Google Antigravity', builtin: true },
  { id: 'ollama', agent: 'codex', name: 'Ollama', builtin: true, oss: 'ollama', local: true },
  { id: 'lmstudio', agent: 'codex', name: 'LM Studio', builtin: true, oss: 'lmstudio', local: true }
]

const slug = v => String(v || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

async function writePrivate(file, data) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await fsp.writeFile(tmp, JSON.stringify(data, null, 2), { mode: 0o600 })
  await fsp.rename(tmp, file)
}

const loadCustom = () => readJson(PROVIDERS_FILE, [])
const loadKeys = () => readJson(KEYS_FILE, {})

async function codexModels() {
  const cache = await readJson('~/.codex/models_cache.json', {})
  const list = (cache.models || []).map(m => m.slug || m.id).filter(m => m && !/auto-review|reserve/.test(m))
  return list
}

async function defaults() {
  const settings = await readJson('~/.claude/settings.json', {})
  const toml = fs.existsSync(expand('~/.codex/config.toml')) ? parseToml(await fsp.readFile(expand('~/.codex/config.toml'), 'utf8')) : {}
  return { claude: settings.model || null, codex: toml.model || null, codexEffort: toml.model_reasoning_effort || null }
}

export async function listProviders() {
  const [custom, keys, codex, def] = await Promise.all([loadCustom(), loadKeys(), codexModels(), defaults()])
  const all = await Promise.all([...BUILTIN, ...custom].map(async p => {
    const base = p.builtin ? (p.agent === 'claude' ? CLAUDE_MODELS : p.agent === 'antigravity' ? await antigravityModels() : p.local ? [] : codex) : []
    return { ...p, models: [...new Set([...base, ...(p.models || [])])], hasKey: Boolean(keys[p.id]) }
  }))
  return { providers: all, defaults: def }
}

const EFFORT_SUFFIX = /-(low|medium|high|xhigh|max)$/i
const EFFORT_FALLBACK = {
  max: ['max', 'xhigh', 'high', 'medium', 'low'],
  xhigh: ['xhigh', 'high', 'medium', 'low'],
  high: ['high', 'medium', 'xhigh', 'low'],
  medium: ['medium', 'high', 'low', 'xhigh'],
  low: ['low', 'medium', 'high', 'xhigh'],
  '': ['medium', 'high', 'low', 'xhigh', 'max']
}

let agyModels = { at: 0, list: [], raw: new Set(), variants: new Map() }

let agyReq = null
const AGY_TTL = 600000
const AGY_WAIT = 1500

async function fetchAgyModels() {
  const { stdout } = await promisify(execFile)('agy', ['models'], { timeout: 15000, env: childEnv({ PATH: ENV_PATH }) }).catch(() => ({ stdout: '' }))
  const rawList = [...new Set(stdout.split(/\r?\n/).filter(x => x.includes('\t')).map(x => x.split('\t')[0].trim()).filter(Boolean))]
  if (!rawList.length) {
    agyModels = { ...agyModels, at: Date.now() }
    return
  }
  const raw = new Set(rawList)
  const variants = new Map()
  const baseList = []
  const seenBase = new Set()
  for (const id of rawList) {
    const m = EFFORT_SUFFIX.exec(id)
    const base = m ? id.slice(0, m.index) : id
    if (m) {
      if (!variants.has(base)) variants.set(base, [])
      variants.get(base).push(m[1].toLowerCase())
    }
    if (!seenBase.has(base)) {
      seenBase.add(base)
      baseList.push(base)
    }
  }
  agyModels = { at: Date.now(), list: baseList, raw, variants }
}

async function antigravityModels(wait = false) {
  if (Date.now() - agyModels.at < AGY_TTL) return agyModels.list
  agyReq ??= fetchAgyModels().finally(() => { agyReq = null })
  if (wait) await agyReq
  else if (!agyModels.at) await Promise.race([agyReq, new Promise(r => setTimeout(r, AGY_WAIT))])
  return agyModels.list
}

export async function resolveAntigravityModel(model, effort = '') {
  if (!model) return ''
  await antigravityModels(true)
  const eff = String(effort || '').toLowerCase()
  if (agyModels.raw.has(model) && (!eff || !EFFORT_SUFFIX.test(model))) return model
  const base = model.replace(EFFORT_SUFFIX, '')
  const avail = agyModels.variants.get(base)
  if (!avail?.length) return model
  const order = EFFORT_FALLBACK[eff] || EFFORT_FALLBACK['']
  const pick = order.find(x => avail.includes(x)) || avail[0]
  return `${base}-${pick}`
}

export async function saveProvider(body) {
  const agent = body?.agent
  if (!AGENTS.includes(agent)) throw httpError(400, 'Pick an agent')
  const name = String(body.name || '').trim()
  const baseUrl = String(body.baseUrl || '').trim()
  if (!name) throw httpError(400, 'Name is required')
  if (!/^https?:\/\/[^\s]+$/.test(baseUrl)) throw httpError(400, 'Base URL must start with http:// or https://')
  const id = body.id && !BUILTIN.some(b => b.id === body.id) ? body.id : `${agent}-${slug(name)}`
  if (BUILTIN.some(b => b.id === id)) throw httpError(400, 'Name is taken')
  const provider = {
    id,
    agent,
    name,
    baseUrl,
    models: String(body.models || '').split(/[\s,]+/).map(s => s.trim()).filter(Boolean),
    authHeader: body.authHeader === 'x-api-key' ? 'x-api-key' : 'bearer',
    wireApi: body.wireApi === 'chat' ? 'chat' : 'responses'
  }
  const list = (await loadCustom()).filter(p => p.id !== id)
  await writePrivate(PROVIDERS_FILE, [...list, provider])
  if (typeof body.key === 'string' && body.key.trim()) {
    const keys = await loadKeys()
    keys[id] = body.key.trim()
    await writePrivate(KEYS_FILE, keys)
  }
  return listProviders()
}

export async function deleteProvider(id) {
  if (BUILTIN.some(b => b.id === id)) throw httpError(400, 'Built in provider')
  await writePrivate(PROVIDERS_FILE, (await loadCustom()).filter(p => p.id !== id))
  const keys = await loadKeys()
  delete keys[id]
  await writePrivate(KEYS_FILE, keys)
  return listProviders()
}

export async function providerRuntime(id, agent) {
  const { providers } = await listProviders()
  const p = providers.find(x => x.id === id) || providers.find(x => x.agent === agent && x.builtin && !x.local)
  if (!p || p.agent !== agent) throw httpError(400, 'Provider does not match agent')
  if (p.builtin && !p.oss) return { provider: p, env: {}, args: [] }
  if (p.oss) return { provider: p, env: {}, args: ['--oss', '--local-provider', p.oss] }
  const key = (await loadKeys())[p.id] || ''
  if (agent === 'claude') {
    const env = { ANTHROPIC_BASE_URL: p.baseUrl }
    if (key) env[p.authHeader === 'x-api-key' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN'] = key
    return { provider: p, env, args: [] }
  }
  const section = `model_providers.${p.id.replace(/[^a-z0-9_-]/gi, '_')}`
  const args = ['-c', `${section}.name="${p.name.replace(/"/g, '')}"`, '-c', `${section}.base_url="${p.baseUrl}"`, '-c', `${section}.wire_api="${p.wireApi}"`, '-c', `model_provider="${section.split('.')[1]}"`]
  if (key) args.push('-c', `${section}.env_key="AGENT_HUB_PROVIDER_KEY"`)
  return { provider: p, env: key ? { AGENT_HUB_PROVIDER_KEY: key } : {}, args }
}
