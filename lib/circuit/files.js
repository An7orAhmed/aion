import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { atomicWrite, backup, httpError } from '../files.js'
import { normalize, emptyDesign, addPart, connect, removeItems, syncBoard, newId, defOf } from '../../public/circuit/core.js'
import { getPart } from './library.js'

export const DESIGN_FILE = /\.ah(sch|pcb)$/
const BACKUP_EVERY = 5 * 60 * 1000
const backedUp = new Map()

const stampOf = text => createHash('sha1').update(text).digest('hex').slice(0, 16)

export async function listDesigns(dir) {
  return (await fsp.readdir(dir)).filter(name => DESIGN_FILE.test(name)).sort()
}

export async function readDesign(file) {
  const text = await fsp.readFile(file, 'utf8').catch(() => null)
  if (text === null) throw httpError(404, 'Design not found')
  try {
    return { design: normalize(JSON.parse(text)), stamp: stampOf(text) }
  } catch (error) {
    throw httpError(400, `Invalid JSON in ${path.basename(file)}: ${error.message}`)
  }
}

export async function writeDesign(file, design, baseStamp) {
  if (baseStamp && fs.existsSync(file) && (await readDesign(file)).stamp !== baseStamp) throw httpError(409, 'Changed on disk')
  if (Date.now() - (backedUp.get(file) || 0) > BACKUP_EVERY) {
    await backup(file)
    backedUp.set(file, Date.now())
  }
  const text = JSON.stringify(design, null, 1) + '\n'
  await atomicWrite(file, text)
  return { stamp: stampOf(text) }
}

const hasOversizedHole = def => def?.pads?.some(pad => pad.drill > Math.min(pad.w, pad.h) + 0.001)

export async function fillDefs(design) {
  for (const part of design.parts) {
    const id = design.kind === 'sch' ? part.part : part.footprint
    const known = defOf(design, part)
    if (known && !hasOversizedHole(known)) continue
    const def = await getPart(id, design.kind === 'sch' ? 'symbol' : 'footprint')
    if (def) design.defs[id] = def
  }
  return design
}

async function requirePart(id, kind) {
  const def = await getPart(id, kind)
  if (!def) throw httpError(404, `No ${kind} ${id}`)
  return def
}

export async function place(design, partId, options) {
  const def = await requirePart(partId, design.kind === 'sch' ? 'symbol' : 'footprint')
  return addPart(design, def, partId, options)
}

export async function syncFiles(schFile, pcbFile) {
  const { design: sch } = await readDesign(schFile)
  const current = fs.existsSync(pcbFile) ? await readDesign(pcbFile) : { design: emptyDesign('pcb') }
  await fillDefs(sch)
  const footprints = new Map()
  for (const id of new Set(sch.parts.map(part => part.footprint).filter(Boolean))) footprints.set(id, await getPart(id, 'footprint'))
  const result = syncBoard(sch, current.design, id => footprints.get(id))
  await writeDesign(pcbFile, current.design, current.stamp)
  return result
}

export { emptyDesign, connect, removeItems, newId }
