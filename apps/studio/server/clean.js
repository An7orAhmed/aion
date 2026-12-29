import fsp from 'node:fs/promises'
import path from 'node:path'
import { WORKS_DIR } from '../../../core/data.js'
import { DATA_DIR, atomicWrite, readJson } from '../../../core/files.js'
import { moveToTrash } from '../../../core/trash.js'

export const PARTS_DIR = path.join(DATA_DIR, 'cache', 'video')
export const DRAFTS_DIR = path.join(DATA_DIR, 'cache', 'drafts')
const VIDEO = /\.(mp4|m4v|mov|webm|mkv)$/i
const SOURCE = /\.(m4a|mp3|wav|json)$/i
const CREDIT = /\.credit\.json$/i
const making = new Map()

const usedFile = name => path.join(PARTS_DIR, `${name}.json`)
const readUsed = async file => {
  const used = await readJson(file, [])
  return Array.isArray(used) ? used.filter(part => typeof part === 'string').map(part => path.basename(part)) : []
}

export async function whileMaking(names, work) {
  const unique = [...new Set(names)]
  unique.forEach(name => making.set(name, (making.get(name) || 0) + 1))
  try {
    return await work()
  } finally {
    unique.forEach(name => making.get(name) > 1 ? making.set(name, making.get(name) - 1) : making.delete(name))
  }
}

export async function rememberParts(name, files) {
  const own = files.filter(file => file && path.dirname(file) === PARTS_DIR).map(file => path.basename(file))
  const file = usedFile(name)
  await atomicWrite(file, JSON.stringify([...new Set([...await readUsed(file), ...own])]))
}

async function partsOnlyOf(name) {
  const own = usedFile(name)
  const lists = (await fsp.readdir(PARTS_DIR).catch(() => [])).filter(file => file.endsWith('.json')).map(file => path.join(PARTS_DIR, file))
  const shared = new Set((await Promise.all(lists.filter(file => file !== own).map(readUsed))).flat())
  return [...(await readUsed(own)).filter(part => !shared.has(part)).map(part => path.join(PARTS_DIR, part)), own]
}

async function sizesOf(files) {
  const sizes = await Promise.all(files.map(file => fsp.stat(file).then(stat => stat.isFile() ? { file, size: stat.size } : null, () => null)))
  return sizes.filter(Boolean)
}

export async function cleanWork(name, { look, pictures, forget }) {
  const files = (await fsp.readdir(WORKS_DIR).catch(() => [])).filter(file => file.replace(/(\.[^.]+\.credit)?\.[^.]+$/, '') === name)
  if (!files.some(file => VIDEO.test(file))) throw new Error(`No video "${name}" in the Studio library`)
  if (making.has(name)) throw new Error('This video is being made right now')
  const sources = await sizesOf(files.filter(file => SOURCE.test(file) && !CREDIT.test(file)).map(file => path.join(WORKS_DIR, file)))
  const cached = await sizesOf([...await partsOnlyOf(name), path.join(DRAFTS_DIR, `${name}.jpg`), ...await pictures()])
  const found = { name, sources: sources.map(({ file }) => path.basename(file)), cached: cached.length, bytes: [...sources, ...cached].reduce((sum, { size }) => sum + size, 0) }
  if (look) return found
  if (sources.length) await moveToTrash(sources.map(({ file }) => file), `Studio: resources of ${name}`)
  await Promise.all(cached.map(({ file }) => fsp.rm(file, { force: true })))
  await forget()
  return { ...found, cleared: true }
}
