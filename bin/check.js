import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const IMPORT = /(?:\bfrom|\bimport|\bimport\(|new URL\()\s*'(\.{1,2}\/[^']+)'/g
const BROWSER_DIRS = new Set(['ui', 'shared', 'library', 'vendor'])
const problems = []

const relative = file => path.relative(ROOT, file)
const partsOf = file => {
  const [top, app, folder] = relative(file).split(path.sep)
  return top === 'apps' ? { app, folder } : { app: null, folder: top }
}
const sources = dir => fs.readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile() && entry.name.endsWith('.js') && !entry.parentPath.includes('vendor'))
  .map(entry => path.join(entry.parentPath, entry.name))

const manifests = Object.fromEntries(fs.readdirSync(path.join(ROOT, 'apps'), { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(({ name }) => [name, JSON.parse(fs.readFileSync(path.join(ROOT, 'apps', name, 'app.json'), 'utf8'))]))
const used = Object.fromEntries(Object.keys(manifests).map(id => [id, new Set()]))

for (const file of ['core', 'apps', 'bin'].flatMap(sources)) {
  const from = partsOf(file)
  for (const [, spec] of fs.readFileSync(file, 'utf8').matchAll(IMPORT)) {
    const target = path.resolve(path.dirname(file), spec)
    if (!fs.existsSync(target)) problems.push(`${relative(file)}: missing ${spec}`)
    const to = partsOf(target)
    if (from.folder === 'core' && to.app && !spec.endsWith('/')) problems.push(`${relative(file)}: core must not import ${to.app}`)
    if (from.app && to.app && from.app !== to.app) used[from.app].add(to.app)
    if (from.app && BROWSER_DIRS.has(from.folder) && !BROWSER_DIRS.has(to.folder)) problems.push(`${relative(file)}: browser code imports ${relative(target)}`)
  }
}

for (const [id, manifest] of Object.entries(manifests)) {
  if (!manifest.does) problems.push(`${id}: add "does", AION tells every agent what the app can do from it`)
  const declared = new Set(manifest.uses || [])
  for (const app of used[id]) if (!declared.has(app)) problems.push(`${id}: add "${app}" to uses`)
  for (const app of declared) if (!used[id].has(app)) problems.push(`${id}: "${app}" in uses is not needed`)
  for (const file of [manifest.server, manifest.ui, ...(manifest.styles || []), ...(manifest.stylesLast || [])].filter(Boolean)) {
    if (!fs.existsSync(path.join(ROOT, 'apps', id, file))) problems.push(`${id}: missing ${file}`)
  }
}

const ROUTE = /route\('(\w+)', '([^']+)'/g
const routesOf = id => {
  const file = path.join(ROOT, 'apps', id, 'server', 'index.js')
  return fs.existsSync(file) ? [...fs.readFileSync(file, 'utf8').matchAll(ROUTE)].map(([, method, route]) => `${method} ${route}`) : []
}
const shapeOf = route => route.replace(/:\w+/g, ':')
const allRoutes = new Set(Object.keys(manifests).flatMap(routesOf).map(shapeOf))
const fits = route => allRoutes.has(shapeOf(route)) || [...allRoutes].some(known => known.endsWith('/:') && route.startsWith(known.slice(0, -1)))
const TYPES = new Set(['text', 'number', 'yes', 'path', 'project', 'list', 'numbers', 'object', 'choice'])

for (const [id, manifest] of Object.entries(manifests)) {
  if (manifest.load === 'demand') {
    for (const route of routesOf(id)) if (!(manifest.api || []).some(prefix => `${route.split(' ')[1]}/`.startsWith(`${prefix}/`))) problems.push(`${id}: ${route} is not under "api", it never wakes the app`)
  }
  const file = path.join(ROOT, 'apps', id, 'tools.json')
  if (!fs.existsSync(file)) {
    if (manifest.host === 'process') problems.push(`${id}: add tools.json`)
    continue
  }
  const tools = JSON.parse(fs.readFileSync(file, 'utf8'))
  const { tools: code, asks } = manifest.host === 'process' ? await import(path.join(ROOT, 'apps', id, manifest.server)) : {}
  for (const [name, { kind, does, api, ask, input = {}, example = {} }] of Object.entries(tools)) {
    const say = text => problems.push(`${id}.${name}: ${text}`)
    if (!['sense', 'act'].includes(kind)) say('kind must be sense or act')
    if (!does) say('add "does"')
    if ((ask === 'sometimes') !== Boolean(asks?.[name])) say('"ask": "sometimes" and code in "asks" go together')
    if (code ? !code[name] : !api || !fits(api)) say(code ? 'no code' : `no route ${api}`)
    for (const [key, spec] of Object.entries(input)) {
      if (!TYPES.has(spec.type)) say(`${key} has a bad type`)
      if (!spec.does) say(`${key} needs "does"`)
      if (spec.type === 'choice' && !spec.options?.length) say(`${key} needs options`)
      if (spec.need && example[key] === undefined) say(`the example needs ${key}`)
    }
    for (const key of Object.keys(example)) if (!input[key]) say(`the example has ${key}, it is not an input`)
  }
  for (const name of Object.keys(code || {})) if (!tools[name]) problems.push(`${id}.${name}: code without an entry in tools.json`)
}

console.log(problems.join('\n') || `${Object.keys(manifests).length} apps, all fine`)
process.exitCode = problems.length ? 1 : 0
