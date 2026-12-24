import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { DATA_DIR, expand, readJson, atomicWrite } from './files.js'
import { ENV_PATH } from './manager.js'
import { childEnv, IS_MAC } from './platform.js'
import { broadcast } from './ws.js'

const exec$ = promisify(execFile)
const QUOTAS_FILE = path.join(DATA_DIR, 'quotas.json')
const TTL = 300000
const CLAUDE_TTL = 90000
const CLAUDE_USAGE_URL = 'https://api.anthropic.com/api/oauth/usage'

let store = null
const inflight = new Map()

const clampPct = v => Math.max(0, Math.min(100, Math.round(v)))

async function loadStore() {
  store ??= await readJson(QUOTAS_FILE, {})
  return store
}

async function saveStore() {
  if (!store) return
  await atomicWrite(QUOTAS_FILE, JSON.stringify(store, null, 2)).catch(() => {})
}

function windowMeta(mins) {
  if (!mins) return { window: 'short', label: '5h' }
  if (mins <= 360) return { window: '5h', label: `${Math.round(mins / 60)}h` }
  if (mins <= 1500) return { window: 'daily', label: '24h' }
  if (mins >= 7200) return { window: 'weekly', label: 'Wk' }
  return { window: 'other', label: `${Math.round(mins / 60)}h` }
}

export function parseAgyQuota(raw) {
  const data = typeof raw === 'string' ? JSON.parse(raw) : raw
  const groups = (data?.command?.data?.groups || []).map(g => {
    const match = /claude|gpt/i.test(g.name) ? '3p' : 'gemini'
    const buckets = (g.buckets || []).map(b => {
      const win = b.window === 'weekly' ? 'weekly' : b.window === '5h' ? '5h' : String(b.window || 'other')
      return {
        window: win,
        label: win === 'weekly' ? 'Wk' : win === '5h' ? '5h' : win,
        name: b.name || win,
        remaining: clampPct((b.remaining_fraction ?? 0) * 100),
        resetAt: b.reset_time ? Date.parse(b.reset_time) || null : null
      }
    }).sort((a, b) => (a.window === 'weekly') - (b.window === 'weekly'))
    return { name: g.name, match, buckets }
  })
  return groups.length ? { updatedAt: Date.now(), groups } : null
}

async function fetchAntigravity() {
  const { stdout } = await exec$('agy', ['usage', '--json'], { timeout: 15000, env: childEnv({ PATH: ENV_PATH }) })
  const i = stdout.indexOf('{')
  if (i < 0) return null
  return parseAgyQuota(stdout.slice(i))
}

export function parseCodexRateLimits(rl) {
  if (!rl) return null
  const buckets = []
  for (const slot of [rl.primary, rl.secondary]) {
    if (!slot) continue
    const used = slot.usedPercent ?? slot.used_percent
    if (used == null) continue
    const mins = slot.windowDurationMins ?? slot.window_minutes
    const resets = slot.resetsAt ?? slot.resets_at
    const { window, label } = windowMeta(mins)
    buckets.push({
      window,
      label,
      name: `${label} limit remaining`,
      remaining: clampPct(100 - used),
      resetAt: resets ? (resets > 1e12 ? resets : resets * 1000) : null
    })
  }
  return buckets.length ? { updatedAt: Date.now(), plan: rl.planType || rl.plan_type || null, buckets } : null
}

function fetchCodexRpc() {
  return new Promise(resolve => {
    const child = spawn('codex', ['app-server'], { env: childEnv({ PATH: ENV_PATH }), stdio: ['pipe', 'pipe', 'ignore'] })
    let buf = ''
    let done = false
    const finish = val => {
      if (done) return
      done = true
      clearTimeout(timer)
      try { child.kill('SIGTERM') } catch {}
      resolve(val)
    }
    const timer = setTimeout(() => finish(null), 6000)
    child.on('error', () => finish(null))
    child.on('exit', () => finish(null))
    child.stdout.on('data', chunk => {
      buf += chunk.toString()
      const lines = buf.split('\n')
      buf = lines.pop()
      for (const line of lines) {
        if (!line.trim()) continue
        try {
          const o = JSON.parse(line)
          if (o.id === 1) {
            child.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`)
            child.stdin.write(`${JSON.stringify({ id: 2, method: 'account/rateLimits/read', params: {} })}\n`)
          } else if (o.id === 2) {
            finish(parseCodexRateLimits(o.result?.rateLimits))
          }
        } catch {}
      }
    })
    child.stdin.write(`${JSON.stringify({ id: 1, method: 'initialize', params: { clientInfo: { name: 'agent-hub', version: '1.0.0' }, capabilities: {} } })}\n`)
  })
}

async function fetchCodexFromSessions() {
  const root = expand('~/.codex/sessions')
  if (!fs.existsSync(root)) return null
  let latest = null
  async function walk(dir) {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) await walk(full)
      else if (e.name.endsWith('.jsonl')) {
        const st = await fsp.stat(full).catch(() => null)
        if (st && (!latest || st.mtimeMs > latest.mtime)) latest = { file: full, mtime: st.mtimeMs }
      }
    }
  }
  await walk(root)
  if (!latest) return null
  const text = await fsp.readFile(latest.file, 'utf8').catch(() => '')
  for (const line of text.split('\n').reverse()) {
    if (!line.includes('rate_limits')) continue
    try {
      const o = JSON.parse(line)
      const parsed = parseCodexRateLimits(o.payload?.rate_limits)
      if (parsed) return parsed
    } catch {}
  }
  return null
}

async function fetchCodex() {
  return (await fetchCodexRpc()) || (await fetchCodexFromSessions())
}

const CLAUDE_WINDOWS = {
  five_hour: { window: '5h', label: '5h', name: '5-hour limit remaining' },
  seven_day: { window: 'weekly', label: 'Wk', name: 'Weekly limit remaining' },
  seven_day_opus: { window: 'weekly_opus', label: 'Opus', name: 'Weekly Opus remaining' },
  seven_day_sonnet: { window: 'weekly_sonnet', label: 'Sonnet', name: 'Weekly Sonnet remaining' },
  overage: { window: 'overage', label: 'Extra', name: 'Extra usage remaining' }
}
const CLAUDE_ORDER = ['5h', 'weekly', 'weekly_opus', 'weekly_sonnet', 'overage']

const toMs = ts => ts ? (ts > 1e12 ? ts : ts * 1000) : null
const toPct = v => v == null || !Number.isFinite(Number(v)) ? null : Number(v) <= 1 ? Number(v) * 100 : Number(v)

function claudeUsedPct(info, prev, resetAt) {
  const util = toPct(info.utilization ?? info.used_percent)
  if (util != null) return util
  if (info.status === 'rejected') return 100
  const threshold = toPct(info.surpassedThreshold ?? info.surpassed_threshold)
  if (info.status === 'allowed_warning' && threshold != null) return threshold
  if (prev && prev.remaining != null && prev.resetAt === resetAt) return 100 - prev.remaining
  return null
}

export async function claudeToken() {
  let raw = ''
  if (IS_MAC) raw = await exec$('security', ['find-generic-password', '-s', 'Claude Code-credentials', '-w'], { timeout: 5000 }).then(r => r.stdout).catch(() => '')
  if (!raw) raw = await fsp.readFile(expand('~/.claude/.credentials.json'), 'utf8').catch(() => '')
  if (!raw) return null
  try {
    const auth = JSON.parse(raw).claudeAiOauth
    if (!auth?.accessToken || (auth.expiresAt && auth.expiresAt <= Date.now())) return null
    return { token: auth.accessToken, plan: auth.subscriptionType || null }
  } catch {
    return null
  }
}

export function parseClaudeUsage(data, plan = null) {
  if (!data || typeof data !== 'object') return null
  const buckets = []
  for (const [key, meta] of Object.entries(CLAUDE_WINDOWS)) {
    const slot = key === 'overage' ? (data.extra_usage?.is_enabled ? data.extra_usage : null) : data[key]
    const used = slot?.utilization_precise ?? slot?.utilization
    if (used == null || !Number.isFinite(Number(used))) continue
    buckets.push({ ...meta, remaining: clampPct(100 - Number(used)), resetAt: slot.resets_at ? Date.parse(slot.resets_at) || null : null, source: 'api' })
  }
  return buckets.length ? { updatedAt: Date.now(), plan, source: 'api', buckets } : null
}

async function fetchClaudeUsage() {
  const auth = await claudeToken()
  if (!auth) return null
  const res = await fetch(CLAUDE_USAGE_URL, {
    headers: { Authorization: `Bearer ${auth.token}`, 'anthropic-beta': 'oauth-2025-04-20', 'User-Agent': 'agent-hub' },
    signal: AbortSignal.timeout(10000)
  })
  if (!res.ok) return null
  return parseClaudeUsage(await res.json(), auth.plan)
}

export function freshClaude(data, now = Date.now()) {
  if (!data?.buckets) return data || null
  const buckets = data.buckets.map(b => b.resetAt && b.resetAt <= now ? { ...b, remaining: 100, resetAt: null, stale: true } : b)
  return { ...data, buckets }
}

export async function recordClaudeRateLimit(info) {
  if (!info || typeof info !== 'object') return
  const type = info.rateLimitType || info.rate_limit_type || 'five_hour'
  const meta = CLAUDE_WINDOWS[type] || { window: type, label: type, name: type }
  const resetAt = toMs(info.resetsAt ?? info.resets_at)
  const s = await loadStore()
  if (s.claude?.source === 'api') {
    refreshAgent('claude', true).catch(() => {})
    return
  }
  const prev = s.claude?.buckets || []
  const used = claudeUsedPct(info, prev.find(b => b.window === meta.window), resetAt)
  const bucket = {
    window: meta.window,
    label: meta.label,
    name: meta.name,
    remaining: used == null ? null : clampPct(100 - used),
    status: info.status || null,
    resetAt
  }
  const rank = b => (CLAUDE_ORDER.indexOf(b.window) + 1) || 99
  const buckets = [...prev.filter(b => b.window !== bucket.window), bucket].sort((a, b) => rank(a) - rank(b))
  s.claude = { updatedAt: Date.now(), status: info.status || null, buckets }
  await saveStore()
  broadcast({ type: 'changed', topic: 'quotas', agent: 'claude', at: Date.now() })
}

export async function recordCodexRateLimits(rl) {
  const parsed = parseCodexRateLimits(rl)
  if (!parsed) return
  const s = await loadStore()
  s.codex = parsed
  await saveStore()
  broadcast({ type: 'changed', topic: 'quotas', agent: 'codex', at: Date.now() })
}

export function invalidateQuota(agent) {
  if (store?.[agent]) store[agent].updatedAt = 0
}

export function refreshClaudeSoon() {
  setTimeout(() => refreshAgent('claude', true).catch(() => {}), 1500)
}

async function refreshAgent(agent, force = false) {
  const s = await loadStore()
  const cur = agent === 'claude' ? freshClaude(s[agent]) : s[agent]
  const ttl = agent === 'claude' ? CLAUDE_TTL : TTL
  if (!force && cur && Date.now() - (cur.updatedAt || 0) < ttl) return cur
  const fn = { antigravity: fetchAntigravity, codex: fetchCodex, claude: fetchClaudeUsage }[agent]
  if (!fn) return null
  if (!inflight.has(agent)) {
    const job = fn().then(async res => {
      if (res) {
        s[agent] = res
        await saveStore()
        broadcast({ type: 'changed', topic: 'quotas', agent, at: Date.now() })
      }
      return (agent === 'claude' ? freshClaude(s[agent]) : s[agent]) || null
    }).catch(() => (agent === 'claude' ? freshClaude(s[agent]) : s[agent]) || null).finally(() => inflight.delete(agent))
    inflight.set(agent, job)
  }
  if (!force && cur) return cur
  return inflight.get(agent)
}

export async function getQuotas({ agent, force = false } = {}) {
  if (agent) {
    const data = await refreshAgent(agent, force)
    return { [agent]: data }
  }
  const [antigravity, codex, claude] = await Promise.all([
    refreshAgent('antigravity', force),
    refreshAgent('codex', force),
    refreshAgent('claude', force)
  ])
  return { antigravity, codex, claude }
}
