import path from 'node:path'
import { askAI } from './askai.js'
import { httpError } from '../../../core/files.js'

const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const namesOf = p => {
  const base = path.basename(p.path)
  return [...new Set([p.name, base, base.replace(/[-_.]+/g, ' ')].map(n => String(n || '').toLowerCase().trim()).filter(n => n.length >= 3))]
}

const mentions = (text, name) => new RegExp(`(^|[^a-z0-9])${escapeRe(name)}($|[^a-z0-9])`, 'i').test(text)

function byName(prompt, projects) {
  const text = prompt.toLowerCase()
  const hits = projects.map(p => ({ p, name: namesOf(p).filter(n => mentions(text, n)).sort((one, other) => other.length - one.length)[0] || '' }))
    .filter(({ p, name }) => name || text.includes(p.path.toLowerCase()))
  const isInside = ({ name }) => name && hits.some(other => other.name.length > name.length && mentions(other.name, name))
  return hits.filter(hit => !isInside(hit)).map(({ p }) => p)
}

function parsePick(out, count) {
  const json = out.match(/\{[\s\S]*\}/)?.[0]
  if (!json) return null
  try {
    const o = JSON.parse(json)
    const pick = (Array.isArray(o.pick) ? o.pick : []).map(Number).filter(n => Number.isInteger(n) && n >= 1 && n <= count)
    return { general: Boolean(o.general) && !pick.length, pick: [...new Set(pick)] }
  } catch {
    return null
  }
}

async function byAI(prompt, projects, focus) {
  const list = projects.map((p, i) => `${i + 1}. ${p.name} | ${(p.types || []).slice(0, 4).join(', ')} | ${p.path}`).join('\n')
  const ask = `You route a user request to the coding project it is about.
Projects:
${list}
${focus ? `The user has this project open: ${focus}\n` : ''}
Request:
"""${prompt.slice(0, 4000)}"""

Reply with JSON only: {"pick": [project numbers], "general": true or false}.
Pick one number when the request clearly belongs to one project. Pick several when it could be any of them. Use an empty pick and general true when the request is about the computer, about the AION window itself (its pages, theme, settings, opening something) or a general question, not a project.`
  const out = await askAI(ask, { timeout: 60000, task: 'commit' }).catch(() => '')
  return parsePick(out, projects.length)
}

export async function routeChat({ prompt, projects, focus } = {}) {
  const text = String(prompt || '').trim()
  if (!text) throw httpError(400, 'Write a message')
  const list = (Array.isArray(projects) ? projects : []).slice(0, 300)
    .filter(p => p && typeof p.path === 'string' && p.path)
    .map(p => ({ path: p.path, name: String(p.name || path.basename(p.path)).slice(0, 120), types: Array.isArray(p.types) ? p.types.map(String) : [] }))
  if (!list.length) return { project: null, general: true, how: 'none' }
  const named = byName(text, list)
  if (named.length === 1) return { project: named[0].path, how: 'name' }
  if (named.length > 1) return { project: null, candidates: named.map(p => p.path), how: 'name' }
  const ai = await byAI(text, list, focus)
  if (ai?.pick.length === 1) return { project: list[ai.pick[0] - 1].path, how: 'ai' }
  if (ai?.pick.length > 1) return { project: null, candidates: ai.pick.map(i => list[i - 1].path), how: 'ai' }
  if (ai?.general) return { project: null, general: true, how: 'ai' }
  const fallback = list.some(p => p.path === focus) ? [focus] : list.slice(0, 6).map(p => p.path)
  return { project: null, candidates: fallback, how: 'unsure' }
}
