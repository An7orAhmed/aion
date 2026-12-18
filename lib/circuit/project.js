import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { HOME, expand, tilde, httpError, atomicWrite } from '../files.js'
import { startJob } from '../manager.js'
import { knownProjects, pinProject } from '../workspace.js'
import { broadcast } from '../ws.js'
import { check } from '../../public/circuit/core.js'
import { DESIGN_FILE, listDesigns, readDesign, writeDesign, fillDefs, syncFiles, emptyDesign } from './files.js'
import { KICAD_REPOS, cloneDir, clearIndex, getPart } from './library.js'
import { importParts } from './import.js'
import { exportDesigns, EXPORTS } from './export.js'

const CLI = fileURLToPath(new URL('../../bin/design.js', import.meta.url))
const KINDS = { sch: ['sch'], pcb: ['pcb'], both: ['sch', 'pcb'] }

const rules = name => `# ${name}: circuit project

Design files are JSON: \`${name}.ahsch\` (schematic), \`${name}.ahpcb\` (board). The canvas reloads when they change.

Use the CLI, \`node "${CLI}"\` (run it without arguments for all commands):

1. \`show <file>\` first. Read every HIGHLIGHT line, it is the user pointing at things
2. \`search <words>\` before adding, never guess part ids or pin numbers
3. Schematic: \`add\`, \`connect\`, \`set\`, \`check\`
4. Board: \`sync\`, \`set --at\`, \`route\`, \`check\`
5. Part from other software: \`import <file>\` takes KiCad .kicad_sym .kicad_mod, Eagle or Fusion .lbr, saved for all projects
6. Finish: \`export kicad|gerber|bom <outdir> --sch f --pcb f\`
7. Part missing: write its JSON and \`mkpart\`, it is saved for all projects. Take pins and pads from the datasheet

Edit JSON directly only for what the CLI cannot do. Units are mm, y points down.
`

export async function createCircuit(body) {
  const name = String(body?.name || '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/.test(name)) throw httpError(400, 'Name: letters, numbers, - or _')
  const kinds = KINDS[body.kind]
  if (!kinds) throw httpError(400, 'Pick schematic, PCB or both')
  const parent = path.resolve(expand(String(body.parent || '~/MyWork')))
  if (parent !== HOME && !parent.startsWith(HOME + path.sep)) throw httpError(400, 'Pick a folder inside your home folder')
  const dir = path.join(parent, name)
  if (fs.existsSync(dir)) throw httpError(409, `${tilde(dir)} already exists`)
  await fsp.mkdir(dir, { recursive: true })
  for (const kind of kinds) await writeDesign(path.join(dir, `${name}.ah${kind}`), emptyDesign(kind))
  await atomicWrite(path.join(dir, 'AGENTS.md'), rules(name))
  await atomicWrite(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n')
  await pinProject(dir)
  broadcast({ type: 'changed', topic: 'tracker', at: Date.now() })
  return { path: tilde(dir) }
}

async function projectDir(project) {
  const { list } = await knownProjects()
  if (!list.some(item => item.path === project)) throw httpError(404, 'Unknown project')
  return expand(project)
}

async function designPath(project, file) {
  if (!DESIGN_FILE.test(file || '') || path.basename(file) !== file) throw httpError(400, 'Invalid design file')
  return path.join(await projectDir(project), file)
}

export async function designList(project) {
  return { files: await listDesigns(await projectDir(project)), cli: CLI }
}

export async function openDesign(project, file, known) {
  const current = await readDesign(await designPath(project, file))
  if (known === current.stamp) return { stamp: current.stamp }
  await fillDefs(current.design)
  return { ...current, issues: check(current.design) }
}

export async function saveDesign({ project, file, design, stamp }) {
  if (!design || !Array.isArray(design.parts) || !['sch', 'pcb'].includes(design.kind)) throw httpError(400, 'Invalid design')
  const saved = await writeDesign(await designPath(project, file), design, stamp)
  return { ...saved, issues: check(design) }
}

export async function syncDesign({ project, sch }) {
  if (!sch?.endsWith('.ahsch')) throw httpError(400, 'Pick a schematic')
  const source = await designPath(project, sch)
  return syncFiles(source, source.replace(/sch$/, 'pcb'))
}

export async function partDef(id, kind) {
  const def = await getPart(id, kind)
  if (!def) throw httpError(404, 'Part not found')
  return def
}

export function installKicad() {
  const steps = Object.entries(KICAD_REPOS).map(([folder, url]) => {
    const target = cloneDir(folder)
    return fs.existsSync(target) ? ['git', ['-C', target, 'pull', '--ff-only']] : ['git', ['clone', '--depth', '1', url, target]]
  })
  fs.mkdirSync(path.dirname(cloneDir('symbols')), { recursive: true })
  return startJob('circuit', 'get KiCad libraries', steps, {
    onDone: () => {
      clearIndex()
      broadcast({ type: 'changed', topic: 'circuit', at: Date.now() })
    }
  })
}

export async function importPartsFile({ name, text }) {
  const result = await importParts(name, text)
  clearIndex()
  broadcast({ type: 'changed', topic: 'circuit', at: Date.now() })
  return result
}

export async function exportProject({ project, format }) {
  const dir = await projectDir(project)
  const files = await listDesigns(dir)
  const schFile = files.find(file => file.endsWith('.ahsch'))
  const pcbFile = files.find(file => file.endsWith('.ahpcb'))
  const load = async file => file ? fillDefs((await readDesign(path.join(dir, file))).design) : null
  const name = (schFile || pcbFile).replace(DESIGN_FILE, '')
  let made
  try {
    made = exportDesigns({ sch: await load(schFile), pcb: await load(pcbFile), format, name })
  } catch (error) {
    throw httpError(400, error.message)
  }
  const out = path.join(dir, 'export', format)
  for (const [file, text] of Object.entries(made)) await atomicWrite(path.join(out, file), text)
  return { folder: tilde(out), files: Object.keys(made) }
}

export const exportFormats = () => EXPORTS
