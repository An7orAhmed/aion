import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, backup, httpError } from '../files.js'
import { moveToTrash } from '../trash.js'
import { listDesigns } from './files.js'

const FOLDER = 'versions'
const INDEX = 'versions.json'
const FIRST = 'V1.0.0'
const VERSION = /^V\d{1,4}\.\d{1,4}\.\d{1,4}$/
const MAX_NOTE = 80
const queues = new Map()

const indexFile = dir => path.join(dir, FOLDER, INDEX)
const versionDir = (dir, name) => path.join(dir, FOLDER, name)

export function inOrder(dir, task) {
  const next = (queues.get(dir) || Promise.resolve()).then(task)
  const settled = next.catch(() => {}).then(() => queues.get(dir) === settled && queues.delete(dir))
  queues.set(dir, settled)
  return next
}

export async function readVersions(dir) {
  const text = await fsp.readFile(indexFile(dir), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  if (!text) return { current: FIRST, list: [{ name: FIRST }] }
  try {
    const { current, list } = JSON.parse(text)
    if (list.every(item => VERSION.test(item.name)) && list.some(item => item.name === current)) return { current, list }
  } catch {}
  throw httpError(500, `${FOLDER}/${INDEX} is damaged`)
}

const writeVersions = (dir, versions) => atomicWrite(indexFile(dir), JSON.stringify(versions, null, 2) + '\n')

async function mirrorDesigns(from, to) {
  const files = await listDesigns(from)
  await fsp.mkdir(to, { recursive: true })
  for (const file of files) await atomicWrite(path.join(to, file), await fsp.readFile(path.join(from, file)))
  for (const file of await listDesigns(to)) if (!files.includes(file)) await fsp.rm(path.join(to, file))
}

export async function addVersion(dir, { name, note }) {
  if (!VERSION.test(name || '')) throw httpError(400, 'Version looks like V1.2.3')
  const { current, list } = await readVersions(dir)
  if (list.some(item => item.name === name)) throw httpError(409, `${name} already exists`)
  await mirrorDesigns(dir, versionDir(dir, current))
  const versions = { current: name, list: [...list, { name, from: current, at: Date.now(), note: String(note || '').trim().slice(0, MAX_NOTE) }] }
  await writeVersions(dir, versions)
  return versions
}

export async function useVersion(dir, name) {
  const { current, list } = await readVersions(dir)
  if (name === current) return { current, list }
  const source = versionDir(dir, name)
  if (!list.some(item => item.name === name) || !fs.existsSync(source) || !(await listDesigns(source)).length) throw httpError(404, `No saved files for ${name}`)
  for (const file of await listDesigns(dir)) await backup(path.join(dir, file))
  await mirrorDesigns(dir, versionDir(dir, current))
  await mirrorDesigns(source, dir)
  const versions = { current: name, list }
  await writeVersions(dir, versions)
  return versions
}

export async function removeVersion(dir, name) {
  const { current, list } = await readVersions(dir)
  const removed = list.find(item => item.name === name)
  if (!removed) throw httpError(404, `No version ${name}`)
  if (name === current) throw httpError(409, `${name} is open, switch to another version first`)
  const rest = list.filter(item => item !== removed).map(item => item.from === name ? { ...item, from: removed.from } : item)
  const versions = { current, list: rest }
  await writeVersions(dir, versions)
  await moveToTrash([versionDir(dir, name)], `${path.basename(dir)} ${name}`)
  return versions
}

export async function versionFile(dir, name, file) {
  const { current, list } = await readVersions(dir)
  if (!list.some(item => item.name === name)) throw httpError(404, `No version ${name}`)
  return path.join(name === current ? dir : versionDir(dir, name), file)
}
