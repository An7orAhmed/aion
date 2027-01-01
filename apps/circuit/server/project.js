import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { HOME, expand, tilde, httpError, atomicWrite } from '../../../core/files.js'
import { placeOf } from '../../../core/output.js'
import { startJob } from '../../../core/jobs.js'
import { knownProjects, pinProject } from '../../projects/server/workspace.js'
import { broadcast } from '../../../core/ws.js'
import { checkDesign, validateDesign } from './checker.js'
import { listFirmware, loadFirmware } from './firmware.js'
import { loadEngine, readFirmwareFlags, readOptions, simulateDesign } from './simulate.js'
import { firmwareChips } from '../shared/sim/netlist.js'
import { DESIGN_FILE, listDesigns, readDesign, writeDesign, fillDefs, syncFiles, emptyDesign } from './files.js'
import { KICAD_REPOS, cloneDir, clearIndex, getPart } from './library.js'
import { importParts } from './import.js'
import { exportDesigns } from './export.js'
import { exportFolder, trimFolder } from '../shared/exportpath.js'
import { openCommand } from '../../../core/platform.js'
import { projectNotes } from './rules.js'
import { emptyCase, listCases, writeCase } from '../../enclosure/server/files.js'
import { caseNotes } from '../../enclosure/server/rules.js'
import { addVersion, inOrder, readVersions, removeVersion, renameVersion, useVersion, versionFile } from './versions.js'

const run = promisify(execFile)
const CLI = fileURLToPath(new URL('../../../bin/design.js', import.meta.url))
const CASE_CLI = fileURLToPath(new URL('../../../bin/case.js', import.meta.url))
const KINDS = { sch: ['sch'], pcb: ['pcb'], both: ['sch', 'pcb'], case: [] }

export async function createCircuit(body) {
  const name = String(body?.name || '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,49}$/.test(name)) throw httpError(400, 'Name: letters, numbers, - or _')
  const kinds = KINDS[body.kind]
  if (!kinds) throw httpError(400, 'Pick schematic, PCB, both or enclosure')
  const parent = path.resolve(expand(String(body.parent || placeOf('projects'))))
  if (parent !== HOME && !parent.startsWith(HOME + path.sep)) throw httpError(400, 'Pick a folder inside your home folder')
  const dir = path.join(parent, name)
  if (fs.existsSync(dir)) throw httpError(409, `${tilde(dir)} already exists`)
  await fsp.mkdir(dir, { recursive: true })
  for (const kind of kinds) await writeDesign(path.join(dir, `${name}.ah${kind}`), emptyDesign(kind))
  if (body.kind === 'case') await writeCase(path.join(dir, `${name}.ahcase`), emptyCase())
  await atomicWrite(path.join(dir, 'AGENTS.md'), body.kind === 'case' ? `# ${name}: enclosure project\n\n${caseNotes(name, CASE_CLI)}` : projectNotes(name, CLI))
  await atomicWrite(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n')
  await pinProject(dir)
  broadcast({ type: 'changed', topic: 'tracker', at: Date.now() })
  return { path: tilde(dir) }
}

export async function projectDir(project) {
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
  const [files, [enclosure = null], { current }] = await Promise.all([listDesigns(dir), listCases(dir), readVersions(dir)])
  return { files, enclosure, cli: CLI, caseCli: CASE_CLI, version: current }
}

export async function openDesign(project, file, known) {
  const full = await designPath(project, file)
  const [current, { current: version }] = await inOrder(path.dirname(full), () => Promise.all([readDesign(full), readVersions(path.dirname(full))]))
  if (known === current.stamp) return { stamp: current.stamp, version }
  await fillDefs(current.design)
  return { ...current, version, issues: await checkDesign(current.stamp, current.design) }
}

export async function saveDesign({ project, file, design, stamp }) {
  if (!design || !Array.isArray(design.parts) || !['sch', 'pcb'].includes(design.kind)) throw httpError(400, 'Invalid design')
  const full = await designPath(project, file)
  const saved = await inOrder(path.dirname(full), () => writeDesign(full, design, stamp))
  return { ...saved, issues: await checkDesign(saved.stamp, design) }
}

export async function validateBoardFile(project, file, temps, checks) {
  if (!file?.endsWith('.ahpcb')) throw httpError(400, 'Pick a board, .ahpcb')
  const { design } = await readDesign(await designPath(project, file))
  await fillDefs(design)
  if (temps) design.environment = { ...design.environment, temps: temps.split(',').map(Number) }
  return validateDesign(design, checks ? { checks: checks.split(',') } : {}).catch(error => {
    throw httpError(400, error.message)
  })
}

export const firmwareList = async project => listFirmware(await projectDir(project))

export async function firmwareText(project, file, model) {
  const { models } = loadEngine()
  if (!Object.hasOwn(models, model || '') || models[model].attrs.kit_category !== 'mcu') throw httpError(400, 'Pick the chip first')
  return { hex: await loadFirmware(await projectDir(project), file, model) }
}

async function firmwareOf(dir, design, given) {
  const { models, presets } = loadEngine()
  const chips = firmwareChips(design, models, presets)
  const unknown = Object.keys(given).find(ref => !chips.some(chip => chip.ref === ref))
  if (unknown) throw httpError(400, `${unknown} is no chip that runs firmware, there are: ${chips.map(({ ref }) => ref).join(', ') || 'none'}`)
  const texts = await Promise.all(chips.map(async ({ ref, firmware, model }) => [ref, given[ref] || firmware ? await loadFirmware(dir, given[ref] || firmware, model) : '']))
  return Object.fromEntries(texts.filter(([, text]) => text))
}

export async function simulateFile({ project, file, firmware, board, ...settings }) {
  if (!file?.endsWith('.ahsch')) throw httpError(400, 'Pick a schematic, .ahsch')
  if (board && !board.endsWith('.ahpcb')) throw httpError(400, 'Pick a board, .ahpcb')
  const options = readOptions(settings)
  const full = await designPath(project, file)
  const design = await fillDefs((await readDesign(full)).design)
  const pcb = board ? await fillDefs((await readDesign(await designPath(project, board))).design) : null
  return simulateDesign(design, { ...options, firmware: await firmwareOf(path.dirname(full), design, readFirmwareFlags(firmware)) }, undefined, pcb)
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

export async function deleteVersion({ project, name }) {
  const dir = await projectDir(project)
  return inOrder(dir, () => removeVersion(dir, name))
}

export async function editVersion({ project, name, to, note }) {
  const dir = await projectDir(project)
  return inOrder(dir, () => renameVersion(dir, name, { to, note }))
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

const exportedFolders = new Set()

export function rememberExport(folder) {
  exportedFolders.add(tilde(folder))
  return tilde(folder)
}

export async function saveFolder(folder, dir) {
  const wanted = trimFolder(folder)
  if (!wanted) return dir
  const full = expand(wanted)
  if (!path.isAbsolute(full)) throw httpError(400, 'Use a full folder path')
  const stat = await fsp.stat(full).catch(() => null)
  if (!stat?.isDirectory()) throw httpError(404, `Folder not found: ${wanted}`)
  return path.resolve(full)
}

export async function exportProject({ project, formats, folder }) {
  if (!Array.isArray(formats) || !formats.length) throw httpError(400, 'Pick a format')
  const dir = await projectDir(project)
  const target = await saveFolder(folder, dir)
  const files = await listDesigns(dir)
  const schFile = files.find(file => file.endsWith('.ahsch'))
  const pcbFile = files.find(file => file.endsWith('.ahpcb'))
  if (!schFile && !pcbFile) throw httpError(404, 'No design files')
  const load = async file => file ? fillDefs((await readDesign(path.join(dir, file))).design) : null
  const name = (schFile || pcbFile).replace(DESIGN_FILE, '')
  const [sch, pcb] = await Promise.all([load(schFile), load(pcbFile)])
  let exports
  try {
    exports = [...new Set(formats)].map(format => ({ format, made: exportDesigns({ sch, pcb, format, name }) }))
  } catch (error) {
    throw httpError(400, error.message)
  }
  const results = []
  for (const { format, made } of exports) {
    const out = path.normalize(exportFolder(target, dir, format, name))
    try {
      for (const [file, text] of Object.entries(made)) await atomicWrite(path.join(out, file), text)
    } catch (error) {
      throw httpError(400, `Cannot save in ${tilde(out)}: ${error.code || error.message}`)
    }
    results.push({ format, folder: rememberExport(out), files: Object.keys(made) })
  }
  return { results }
}

export async function openExport({ folder }) {
  if (!exportedFolders.has(folder)) throw httpError(404, 'Export again to open this folder')
  const [bin, args] = openCommand(expand(folder), 'finder')
  await run(bin, args, { timeout: 8000 }).catch(error => {
    throw httpError(500, error.code === 'ENOENT' ? `${bin} not found` : error.message)
  })
  return { ok: true }
}
