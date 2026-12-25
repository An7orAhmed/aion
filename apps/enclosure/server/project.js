import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { atomicWrite, httpError, tilde } from '../../../core/files.js'
import { projectDir, rememberExport, saveFolder } from '../../circuit/server/project.js'
import { inOrder } from '../../circuit/server/versions.js'
import { exportFolder } from '../../circuit/shared/exportpath.js'
import { CASE_FILE } from '../shared/model.js'
import { FORMATS } from './export.js'
import { MESH_FILE, readCase, writeCase } from './files.js'
import { caseNotes } from './rules.js'

const run = promisify(execFile)
export const CASE_CLI = fileURLToPath(new URL('../../../bin/case.js', import.meta.url))
const MAX_MESH = 20 * 1024 * 1024

async function casePath(project, file, pattern = CASE_FILE) {
  if (!pattern.test(file || '') || path.basename(file) !== file) throw httpError(400, 'Invalid file name')
  return path.join(await projectDir(project), file)
}

const runCli = (...args) => run(process.execPath, [CASE_CLI, ...args], { timeout: 120000, maxBuffer: 8 * 1024 * 1024 }).catch(error => {
  throw httpError(400, String(error.stderr || error.message).trim().split('\n').at(-1))
})

export async function openCase(project, file, known) {
  const current = await readCase(await casePath(project, file))
  return known === current.stamp ? { stamp: current.stamp } : current
}

export async function saveCase({ project, file, doc, stamp }) {
  const full = await casePath(project, file)
  if (!doc) throw httpError(400, 'Invalid case')
  return inOrder(path.dirname(full), () => writeCase(full, doc, stamp)).catch(error => {
    throw error.status ? error : httpError(400, error.message)
  })
}

async function addNotes(dir, name) {
  const file = path.join(dir, 'AGENTS.md')
  const text = await fsp.readFile(file, 'utf8').catch(() => null)
  if (text === null || text.includes('.ahcase')) return
  await atomicWrite(file, `${text.trimEnd()}\n\n${caseNotes(name, CASE_CLI)}`)
}

export async function createCase({ project, board }) {
  const dir = await projectDir(project)
  const source = board ? await casePath(project, board, /\.ahpcb$/) : null
  if (source && !fs.existsSync(source)) throw httpError(404, 'Board not found')
  const name = board ? board.replace(/\.ahpcb$/, '') : path.basename(dir).replace(/[^\w.-]+/g, '-')
  const file = `${name}.ahcase`
  if (fs.existsSync(path.join(dir, file))) throw httpError(409, `${file} already exists`)
  await runCli('new', path.join(dir, file), ...(board ? ['--board', board] : []))
  await addNotes(dir, name)
  return { file }
}

export async function readMesh(project, file) {
  const data = await fsp.readFile(await casePath(project, file, MESH_FILE)).catch(() => null)
  if (!data) throw httpError(404, 'File not found')
  return { __raw: { data, type: 'model/stl' } }
}

export async function saveMesh({ project, name, data }) {
  const file = String(name || '').replace(/[^\w.-]+/g, '-')
  const full = await casePath(project, file, MESH_FILE)
  const bytes = Buffer.from(String(data || ''), 'base64')
  if (!bytes.length) throw httpError(400, 'Empty file')
  if (bytes.length > MAX_MESH) throw httpError(413, 'STL is over 20 MB')
  const old = await fsp.readFile(full).catch(() => null)
  if (old && !old.equals(bytes)) throw httpError(409, `${file} exists already, rename yours`)
  if (!old) await atomicWrite(full, bytes)
  return { file }
}

export async function exportCase({ project, file, formats, folder }) {
  const wanted = FORMATS.filter(format => formats?.includes(format))
  if (!wanted.length) throw httpError(400, 'Pick a format')
  const full = await casePath(project, file)
  const dir = path.dirname(full)
  const target = await saveFolder(folder, dir)
  const out = path.normalize(exportFolder(target, dir, 'print', path.basename(file, '.ahcase')))
  const { stdout } = await runCli('export', full, wanted.join(), out)
  return { folder: rememberExport(out), files: stdout.trim().split('\n').map(line => path.basename(line)) }
}
