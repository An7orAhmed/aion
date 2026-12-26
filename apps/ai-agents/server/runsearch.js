import fsp from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR, httpError, readJson } from '../../../core/files.js'
import { secretsIn } from '../../security/server/secrets.js'

const RUNS_DIR = path.join(DATA_DIR, 'runs')
const SPOKEN = new Set(['user', 'text', 'error'])
const AROUND = 160
const MAX_RESULTS = 50
const wordsOf = text => [...new Set(String(text || '').toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) || [])]

function eventOf(line) {
  try {
    return JSON.parse(line)
  } catch {
    return null
  }
}

function snippet(text, words) {
  const low = text.toLowerCase()
  const at = Math.min(...words.map(word => low.indexOf(word)).filter(place => place >= 0))
  const [from, to] = [Math.max(0, at - AROUND), at + AROUND]
  return `${from ? '…' : ''}${text.slice(from, to).replace(/\s+/g, ' ').trim()}${to < text.length ? '…' : ''}`
}

async function bestIn(id, words) {
  const text = await fsp.readFile(path.join(RUNS_DIR, `${id}.jsonl`), 'utf8').catch(() => '')
  let best = null
  for (const line of text.split('\n')) {
    const event = eventOf(line)
    if (!SPOKEN.has(event?.kind) || typeof event.text !== 'string') continue
    const low = event.text.toLowerCase()
    const matched = words.filter(word => low.includes(word)).length
    if (!matched || matched < best?.matched || secretsIn(event.text).length) continue
    best = { matched, at: event.t || 0, by: event.kind === 'user' ? 'user' : 'agent', text: event.text }
  }
  return best
}

export async function searchRuns({ q, project, limit = 5 }) {
  const words = wordsOf(q)
  if (!words.length) throw httpError(400, '"q" needs a word to find')
  const names = (await fsp.readdir(RUNS_DIR).catch(() => [])).filter(name => name.endsWith('.jsonl'))
  const found = []
  for (const name of names) {
    const id = name.slice(0, -'.jsonl'.length)
    const meta = await readJson(path.join(RUNS_DIR, `${id}.json`), null)
    if (!meta || project && meta.project !== project) continue
    const best = await bestIn(id, words)
    if (best) found.push({ ...best, run: id, meta })
  }
  found.sort((a, b) => b.matched - a.matched || b.at - a.at)
  return {
    searched: names.length,
    found: found.length,
    results: found.slice(0, Math.min(Math.max(1, Number(limit) || 5), MAX_RESULTS)).map(({ run, meta, at, by, text }) => ({ run, title: meta.title, project: meta.project, agent: meta.agent, at: new Date(at).toLocaleString('sv'), by, text: snippet(text, words) }))
  }
}
