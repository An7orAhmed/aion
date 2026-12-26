import fsp from 'node:fs/promises'
import path from 'node:path'
import { fetchJson } from '../../../core/web.js'

const OSV = 'https://api.osv.dev/v1'
const BATCH = 500
const DETAILS = 40
const TOGETHER = 8
const LEVELS = ['CRITICAL', 'HIGH', 'MODERATE', 'LOW', 'UNKNOWN']

const npm = text => {
  const { packages } = JSON.parse(text)
  if (!packages) throw new Error('This package-lock.json is too old, run npm install once')
  return Object.entries(packages).filter(([place, { version, resolved }]) => place.includes('node_modules/') && version && resolved?.startsWith('https://registry.npmjs.org/'))
    .map(([place, { version, name, dev }]) => ({ name: name || place.split('node_modules/').pop(), version, dev: Boolean(dev), ecosystem: 'npm' }))
}
const pip = text => [...text.matchAll(/^\s*([A-Za-z0-9._-]+)(?:\[[^\]]*\])?\s*==\s*([A-Za-z0-9.+!-]+)/gm)].map(([, name, version]) => ({ name, version, ecosystem: 'PyPI' }))
const pub = text => [...text.matchAll(/^ {2}(\w+):\n((?: {4}.*\n?)+)/gm)].filter(([, , body]) => /source: hosted/.test(body) && /https:\/\/pub\.dev/.test(body))
  .map(([, name, body]) => ({ name, version: body.match(/version: "([^"]+)"/)?.[1], ecosystem: 'Pub' })).filter(({ version }) => version)
const LOCKS = { 'package-lock.json': npm, 'requirements.txt': pip, 'pubspec.lock': pub }

const numbers = version => version.split(/[^\d]+/).filter(Boolean).map(Number)
const isAbove = (a, b) => {
  const [left, right] = [numbers(a), numbers(b)]
  for (let i = 0; i < Math.max(left.length, right.length); i++) if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) > (right[i] || 0)
  return false
}

export function fixOf(advisory, { name, version, ecosystem }) {
  const fixes = (advisory.affected || []).filter(item => item.package?.name === name && item.package.ecosystem === ecosystem)
    .flatMap(({ ranges = [] }) => ranges.filter(({ type }) => type !== 'GIT').flatMap(({ events }) => events.map(({ fixed }) => fixed)))
    .filter(fixed => fixed && isAbove(fixed, version))
  return fixes.sort((a, b) => isAbove(a, b) ? 1 : -1)[0] || 'none yet'
}

export async function readLocks(project) {
  const lists = await Promise.all(Object.entries(LOCKS).map(async ([file, read]) => {
    const text = await fsp.readFile(path.join(project, file), 'utf8').catch(() => null)
    return text === null ? null : { file, items: read(text) }
  }))
  return lists.filter(Boolean)
}

export async function packages({ project }) {
  const locks = await readLocks(project)
  if (!locks.length) throw new Error(`No lock file found. Reads ${Object.keys(LOCKS).join(', ')}`)
  const all = [...new Map(locks.flatMap(({ items }) => items).map(item => [`${item.ecosystem} ${item.name} ${item.version}`, item])).values()]
  const hits = []
  for (let at = 0; at < all.length; at += BATCH) {
    const part = all.slice(at, at + BATCH)
    const { results } = await fetchJson(`${OSV}/querybatch`, { body: { queries: part.map(({ name, version, ecosystem }) => ({ package: { name, ecosystem }, version })) } })
    results.forEach(({ vulns = [] }, i) => vulns.forEach(({ id }) => hits.push({ id, item: part[i] })))
  }
  const ids = [...new Set(hits.map(({ id }) => id))]
  const details = new Map()
  for (let at = 0; at < Math.min(ids.length, DETAILS); at += TOGETHER) {
    await Promise.all(ids.slice(at, Math.min(at + TOGETHER, DETAILS)).map(async id => details.set(id, await fetchJson(`${OSV}/vulns/${encodeURIComponent(id)}`))))
  }
  const problems = hits.map(({ id, item }) => {
    const advisory = details.get(id)
    const level = String(advisory?.database_specific?.severity || 'UNKNOWN').toUpperCase()
    return { package: `${item.name} ${item.version}`, level: LEVELS.includes(level) ? level : 'UNKNOWN', problem: advisory?.summary || advisory?.details?.slice(0, 120) || 'See the link', 'fixed in': advisory ? fixOf(advisory, item) : 'see the link', ...(item.dev ? { dev: true } : {}), link: `https://osv.dev/${id}` }
  }).sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level))
  return { checked: all.length, files: locks.map(({ file, items }) => `${file}: ${items.length}`), problems, ...(all.length ? {} : { note: 'No package with an exact version from a public registry, nothing was checked' }) }
}
