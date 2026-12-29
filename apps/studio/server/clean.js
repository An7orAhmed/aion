import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, readJson } from '../../../core/files.js'
import { placeOf, workName } from '../../../core/output.js'
import { moveToTrash } from '../../../core/trash.js'
import { listWorks } from './library.js'

export const partsDir = () => placeOf('parts')
export const draftsDir = () => placeOf('drafts')
const SOURCE = /\.(m4a|mp3|wav|json)$/i
const CREDIT = /\.credit\.json$/i
const making = new Map()

const usedFile = name => path.join(partsDir(), `${name}.json`)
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
  const own = files.filter(file => file && path.dirname(file) === partsDir()).map(file => path.basename(file))
  const file = usedFile(name)
  await atomicWrite(file, JSON.stringify([...new Set([...await readUsed(file), ...own])]))
}

async function partsOnlyOf(name) {
  const own = usedFile(name)
  const lists = (await fsp.readdir(partsDir()).catch(() => [])).filter(file => file.endsWith('.json')).map(file => path.join(partsDir(), file))
  const shared = new Set((await Promise.all(lists.filter(file => file !== own).map(readUsed))).flat())
  return [...(await readUsed(own)).filter(part => !shared.has(part)).map(part => path.join(partsDir(), part)), own]
}

async function sizesOf(files) {
  const sizes = await Promise.all(files.map(file => fsp.stat(file).then(stat => stat.isFile() ? { file, size: stat.size } : null, () => null)))
  return sizes.filter(Boolean)
}

export async function cleanWork(name, { look, pictures, forget }) {
  const work = (await listWorks()).works.find(item => item.name === name)
  if (!work?.video) throw new Error(`No video "${name}" in the Studio library`)
  if ([name, workName(work.video.name)].some(item => making.has(item))) throw new Error('This video is being made right now')
  const sources = await sizesOf(work.files.filter(file => SOURCE.test(file) && !CREDIT.test(file)).map(file => path.join(placeOf('studio'), file)))
  const cached = await sizesOf([...await partsOnlyOf(name), path.join(draftsDir(), `${name}.jpg`), ...await pictures()])
  const found = { name, sources: sources.map(({ file }) => path.basename(file)), cached: cached.length, bytes: [...sources, ...cached].reduce((sum, { size }) => sum + size, 0) }
  if (look) return found
  if (sources.length) await moveToTrash(sources.map(({ file }) => file), `Studio: resources of ${name}`)
  await Promise.all(cached.map(({ file }) => fsp.rm(file, { force: true })))
  await forget()
  return { ...found, cleared: true }
}
