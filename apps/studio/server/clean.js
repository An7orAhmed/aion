import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, readJson } from '../../../core/files.js'
import { placeOf, workName } from '../../../core/output.js'
import { moveToTrash } from '../../../core/trash.js'
import { boardDir, boardPrefix } from './board.js'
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

export async function resourceSizes(works) {
  const videos = works.filter(work => work.video)
  const sizes = new Map()
  if (!videos.length) return sizes
  const [partEntries, draftEntries, boardEntries] = await Promise.all([
    fsp.readdir(partsDir()).catch(() => []),
    fsp.readdir(draftsDir()).catch(() => []),
    fsp.readdir(boardDir()).catch(() => [])
  ])
  const usedBy = new Map()
  const ownerCount = new Map()
  await Promise.all(partEntries.filter(file => file.endsWith('.json')).map(async file => {
    const parts = await readUsed(path.join(partsDir(), file))
    usedBy.set(file, parts)
    for (const part of parts) ownerCount.set(part, (ownerCount.get(part) || 0) + 1)
  }))
  const drafts = new Set(draftEntries)
  const studio = placeOf('studio')
  await Promise.all(videos.map(async work => {
    const files = work.files.filter(file => SOURCE.test(file) && !CREDIT.test(file)).map(file => path.join(studio, file))
    const manifest = `${work.name}.json`
    if (usedBy.has(manifest)) {
      files.push(path.join(partsDir(), manifest))
      for (const part of usedBy.get(manifest)) {
        if (ownerCount.get(part) === 1) files.push(path.join(partsDir(), part))
      }
    }
    if (drafts.has(`${work.name}.jpg`)) files.push(path.join(draftsDir(), `${work.name}.jpg`))
    const prefix = boardPrefix(work.name)
    for (const file of boardEntries) {
      if (file.startsWith(prefix)) files.push(path.join(boardDir(), file))
    }
    const total = (await sizesOf(files)).reduce((sum, { size }) => sum + size, 0)
    if (total > 0) sizes.set(work.name, total)
  }))
  return sizes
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
