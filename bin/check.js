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

console.log(problems.join('\n') || `${Object.keys(manifests).length} apps, all fine`)
process.exitCode = problems.length ? 1 : 0
