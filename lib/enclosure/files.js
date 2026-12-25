import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { atomicWrite, backup, httpError } from '../files.js'
import { fillDefs, readDesign } from '../circuit/files.js'
import { readModel } from '../circuit/models.js'
import { primeModel } from '../../public/circuit/models.js'
import { modelNames } from '../../public/circuit/parts3d.js'
import { boardContext, plainBoard } from '../../public/enclosure/board.js'
import { buildCase } from '../../public/enclosure/build.js'
import { readStl } from '../../public/enclosure/mesh.js'
import { CASE_FILE, CaseError, emptyCase, normalizeCase } from '../../public/enclosure/model.js'
import loadWasm from '../../public/vendor/manifold/manifold.js'

const BACKUP_EVERY = 5 * 60 * 1000
const BUNDLED = new URL('../../public/circuit/models/', import.meta.url)
export const MESH_FILE = /^[^/\\]+\.stl$/i
const backedUp = new Map()
let engine = null

const stampOf = text => createHash('sha1').update(text).digest('hex').slice(0, 16)

export async function loadEngine() {
  engine ||= loadWasm().then(wasm => {
    wasm.setup()
    return wasm
  })
  return engine
}

export async function listCases(dir) {
  return (await fsp.readdir(dir)).filter(name => CASE_FILE.test(name)).sort()
}

export async function readCase(file) {
  const text = await fsp.readFile(file, 'utf8').catch(() => null)
  if (text === null) throw httpError(404, 'Case not found')
  try {
    return { doc: normalizeCase(JSON.parse(text)), stamp: stampOf(text) }
  } catch (error) {
    throw httpError(400, `${path.basename(file)}: ${error instanceof CaseError ? error.message : `invalid JSON, ${error.message}`}`)
  }
}

export async function writeCase(file, doc, baseStamp) {
  const text = JSON.stringify(normalizeCase(doc), null, 1) + '\n'
  if (baseStamp) {
    const now = await fsp.readFile(file, 'utf8').catch(() => null)
    if (now !== null && stampOf(now) !== baseStamp) throw httpError(409, 'Changed on disk')
  }
  if (Date.now() - (backedUp.get(file) || 0) > BACKUP_EVERY) {
    if (fs.existsSync(file)) await backup(file)
    backedUp.set(file, Date.now())
  }
  await atomicWrite(file, text)
  return { stamp: stampOf(text) }
}

export async function loadModels(design) {
  for (const name of new Set(modelNames(design))) {
    const mesh = name.startsWith('my-') ? await readModel(name).catch(() => null) : await fsp.readFile(new URL(`${name}.json`, BUNDLED), 'utf8').then(JSON.parse, () => null)
    primeModel(name, mesh)
  }
}

export async function loadBoard(dir, doc) {
  if (!doc.board) return { board: null, pcb: null }
  if (doc.board.size) return { board: plainBoard(doc.board.size), pcb: null }
  const { design } = await readDesign(path.join(dir, doc.board.file))
  await fillDefs(design)
  await loadModels(design)
  return { board: boardContext(design), pcb: design }
}

export async function loadMeshes(dir, doc) {
  const names = [...new Set(doc.items.filter(item => item.type === 'mesh' && MESH_FILE.test(item.file)).map(item => item.file))]
  return Object.fromEntries(await Promise.all(names.map(async name => [name, await fsp.readFile(path.join(dir, name)).then(readStl, () => null)])))
}

export async function buildFile(file, doc) {
  const dir = path.dirname(file)
  const [wasm, { board, pcb }, meshes] = await Promise.all([loadEngine(), loadBoard(dir, doc), loadMeshes(dir, doc)])
  return { built: buildCase(wasm, doc, board, meshes), board, pcb }
}

export { emptyCase }
