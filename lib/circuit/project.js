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
import { projectNotes } from './rules.js'
import { addVersion, inOrder, readVersions, useVersion, versionFile } from './versions.js'

const CLI = fileURLToPath(new URL('../../bin/design.js', import.meta.url))
const KINDS = { sch: ['sch'], pcb: ['pcb'], both: ['sch', 'pcb'] }
const issueCache = new Map()
const MAX_ISSUE_CACHE = 32

function cachedCheck(stamp, design) {
  if (stamp && issueCache.has(stamp)) return issueCache.get(stamp)
  const issues = check(design)
  if (stamp) {
    if (issueCache.size >= MAX_ISSUE_CACHE) issueCache.delete(issueCache.keys().next().value)
    issueCache.set(stamp, issues)
  }
  return issues
}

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
  await atomicWrite(path.join(dir, 'AGENTS.md'), projectNotes(name, CLI))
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
  const dir = await projectDir(project)
  const [files, { current }] = await Promise.all([listDesigns(dir), readVersions(dir)])
  return { files, cli: CLI, version: current }
}

export async function openDesign(project, file, known) {
  const full = await designPath(project, file)
  const [current, { current: version }] = await inOrder(path.dirname(full), () => Promise.all([readDesign(full), readVersions(path.dirname(full))]))
  if (known === current.stamp) return { stamp: current.stamp, version }
  await fillDefs(current.design)
  return { ...current, version, issues: cachedCheck(current.stamp, current.design) }
}

export async function saveDesign({ project, file, design, stamp }) {
  if (!design || !Array.isArray(design.parts) || !['sch', 'pcb'].includes(design.kind)) throw httpError(400, 'Invalid design')
  const full = await designPath(project, file)
  const saved = await inOrder(path.dirname(full), () => writeDesign(full, design, stamp))
  return { ...saved, issues: cachedCheck(saved.stamp, design) }
}

export async function versionList(project) {
  return readVersions(await projectDir(project))
}

export async function duplicateVersion({ project, name, note }) {
  const dir = await projectDir(project)
  return inOrder(dir, () => addVersion(dir, { name, note }))
}

export async function switchVersion({ project, name }) {
  const dir = await projectDir(project)
  return inOrder(dir, () => useVersion(dir, name))
}

export async function openVersion(project, name, file) {
  const dir = path.dirname(await designPath(project, file))
  const { design } = await readDesign(await versionFile(dir, name, file))
  return { design: await fillDefs(design) }
}

export async function syncDesign({ project, sch }) {
  if (!sch?.endsWith('.ahsch')) throw httpError(400, 'Pick a schematic')
  const source = await designPath(project, sch)
  return inOrder(path.dirname(source), () => syncFiles(source, source.replace(/sch$/, 'pcb')))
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
