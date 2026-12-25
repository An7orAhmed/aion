import path from 'node:path'
import { DATA_DIR, readJson, atomicWrite, httpError } from '../../../core/files.js'
import { matchPrice } from '../shared/pricematch.js'

const PRICES_FILE = path.join(DATA_DIR, 'prices.json')

const metered = (input, output, cacheRead = input / 10) => ({ input, output, cacheRead, cacheWrite: input * 1.25 })
const freeWrite = (input, output, cacheRead = input / 10) => ({ input, output, cacheRead, cacheWrite: input })

export const DEFAULT_PRICES = {
  'claude-fable-5-2': metered(8, 40, 0.2),
  'claude-mythos-5-2': metered(8, 40, 0.2),
  'claude-fable-5-1': metered(10, 50),
  'claude-mythos-5-1': metered(10, 50),
  'claude-fable-5': metered(10, 50),
  'claude-opus-5-6': metered(4, 20, 0.2),
  'claude-opus-5-5': metered(4, 20, 0.2),
  'claude-opus-5': metered(5, 25),
  'claude-opus-4-8': metered(5, 25),
  'claude-opus-4-7': metered(5, 25),
  'claude-opus-4-6': metered(5, 25),
  'claude-sonnet-5-6': metered(2, 10, 0.1),
  'claude-sonnet-5-5': metered(2, 10, 0.1),
  'claude-sonnet-5': metered(2, 10),
  'claude-sonnet-4-6': metered(3, 15),
  'claude-haiku-5-5': metered(0.1, 0.5),
  'claude-haiku-4-5': metered(1, 5),
  'gpt-6.3-astra': metered(8, 40, 0.4),
  'gpt-6.2-astra': metered(8, 40, 0.4),
  'gpt-6.2-sol': metered(2, 10, 0.1),
  'gpt-6.1-sol': metered(2, 10, 0.1),
  'gpt-6.1-terra': metered(1, 5, 0.05),
  'gpt-6-astra': metered(10, 50),
  'gpt-6-sol': metered(2, 10),
  'gpt-6-luna': metered(0.1, 0.5),
  'gpt-5.3-codex': freeWrite(1.75, 14),
  'gemini-4-carbon': freeWrite(4, 20, 0.2),
  'gemini-4-neon': freeWrite(3, 15, 0.15),
  'gemini-4-hydrogen': freeWrite(1.5, 7.5, 0.075),
  'gemini-helium': freeWrite(1.5, 7.5, 0.075)
}

const FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite']

let custom = null

export async function loadPrices() {
  custom ??= await readJson(PRICES_FILE, {})
  return custom
}

export async function getPrices() {
  await loadPrices()
  return { defaults: DEFAULT_PRICES, custom }
}

export async function setPrices(next) {
  if (!next || typeof next !== 'object') throw httpError(400, 'Bad prices')
  const clean = {}
  for (const [model, p] of Object.entries(next)) {
    const name = String(model).trim()
    if (!name || !p) continue
    clean[name] = Object.fromEntries(FIELDS.map(f => [f, Math.max(0, Number(p[f]) || 0)]))
  }
  await atomicWrite(PRICES_FILE, JSON.stringify(clean, null, 2))
  custom = clean
  return getPrices()
}

export const priceFor = model => matchPrice({ custom, defaults: DEFAULT_PRICES }, model)

export function costOf(tokens, model) {
  const p = priceFor(model)
  if (!p) return null
  const hourExtra = (tokens.cacheWrite1h || 0) * (writePrice(p, 60) - p.cacheWrite)
  return (FIELDS.reduce((sum, f) => sum + (tokens[f] || 0) * p[f], 0) + hourExtra) / 1e6
}

export const writePrice = (p, ttl) => ttl >= 60 ? p.input * 2 : p.cacheWrite

export function usageCost(u, model) {
  const p = priceFor(model)
  if (!p || !u) return null
  const hour = u.cache_creation?.ephemeral_1h_input_tokens || 0
  const short = Math.max(0, (u.cache_creation_input_tokens || 0) - hour)
  return ((u.input_tokens || 0) * p.input + (u.output_tokens || 0) * p.output + (u.cache_read_input_tokens || 0) * p.cacheRead + short * p.cacheWrite + hour * writePrice(p, 60)) / 1e6
}
