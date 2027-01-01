import fsp from 'node:fs/promises'
import path from 'node:path'
import { DATA_DIR, atomicWrite, httpError } from '../../../core/files.js'
import { placeOf, workName } from '../../../core/output.js'
import { tallOf } from '../../../core/videoshape.js'
import { metaFileOf, parseMeta } from '../../share/shared/meta.js'
import { resourceSizes } from './clean.js'

const UPLOADED_FILE = path.join(DATA_DIR, 'uploaded.json')
const NAME_WORDS = 6
const MAX_NAME = 60
const VIDEO = /\.(mp4|m4v|mov|webm|mkv)$/i
const AUDIO = /\.(m4a|mp3|wav)$/i
const IMAGE = /\.(png|jpe?g|webp)$/i

const nameOf = text => (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || ['story']).slice(0, NAME_WORDS).join('-').slice(0, MAX_NAME)

async function filesIn(dir, within = '') {
  const entries = await fsp.readdir(path.join(dir, within), { withFileTypes: true }).catch(error => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  if (!entries) return { files: [], folders: [] }
  const files = await Promise.all(entries.filter(entry => entry.isFile() && !entry.name.startsWith('.')).map(async ({ name }) => {
    const stat = await fsp.stat(path.join(dir, within, name)).catch(() => null)
    return stat && { name: path.posix.join(within, name), size: stat.size, mtime: stat.mtimeMs }
  }))
  return { files: files.filter(Boolean), folders: entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(({ name }) => name) }
}

function mainOf(files, type, name) {
  const fitting = files.filter(file => type.test(file.name)).sort((a, b) => b.mtime - a.mtime)
  return fitting.find(file => workName(file.name) === name) || fitting[0]
}

function coverOf(files, name) {
  const images = files.filter(file => IMAGE.test(file.name)).sort((a, b) => b.mtime - a.mtime)
  return images.find(file => workName(file.name) === name)
    || images.find(file => /^(thumbnail|cover)$/i.test(workName(file.name)))
    || images.find(file => /(?:^|[-_])(thumb|thumbnail|cover)$/i.test(workName(file.name)))
}

function workOf(name, files, folder) {
  const [video, audio, cover] = [mainOf(files, VIDEO, name), mainOf(files, AUDIO, name), coverOf(files, name)]
  return { name, ...(folder ? { folder } : {}), files: files.map(file => file.name), images: files.filter(file => IMAGE.test(file.name)), ...(video ? { video } : {}), ...(audio ? { audio } : {}), ...(cover ? { cover } : {}), at: Math.max(video?.mtime || 0, audio?.mtime || 0) }
}

async function readUploaded() {
  const text = await fsp.readFile(UPLOADED_FILE, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '{}'
    throw error
  })
  return JSON.parse(text)
}

const withFlag = (work, uploaded) => work.video && Object.hasOwn(uploaded, work.name) && uploaded[work.name] >= work.video.mtime ? { ...work, isUploaded: true } : work
const withResource = (work, resources) => resources.has(work.name) ? { ...work, resourceBytes: resources.get(work.name) } : work

function withShape(work, tall, studio) {
  if (!work.video || !tall.has(path.join(studio, work.video.name))) return work
  const tallCover = work.images.find(file => workName(file.name) === `${workName(work.video.name)}-9x16`)
  return { ...work, isTall: true, ...(tallCover ? { tallCover } : {}) }
}

async function withMeta(studio, work) {
  const file = metaFileOf(work)
  if (!file) return work
  const text = await fsp.readFile(path.join(studio, file), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''
    console.error(`Studio meta ${file}: ${error.message}`)
    return ''
  })
  const { title } = parseMeta(text)
  return title ? { ...work, title } : work
}

export async function listWorks() {
  const studio = placeOf('studio')
  const { files, folders } = await filesIn(studio)
  const inFolders = await Promise.all(folders.map(async folder => workOf(folder, (await filesIn(studio, folder)).files, folder)))
  const loose = Object.entries(Object.groupBy(files, file => workName(file.name))).filter(([name]) => !folders.includes(name)).map(([name, own]) => workOf(name, own))
  const uploaded = await readUploaded().catch(error => {
    console.error(`Uploaded marks: ${error.message}`)
    return {}
  })
  const list = [...inFolders, ...loose].filter(({ video, audio }) => video || audio).sort((a, b) => b.at - a.at).map(work => withFlag(work, uploaded))
  const resources = await resourceSizes(list).catch(error => {
    console.error(`Studio resources: ${error.message}`)
    return new Map()
  })
  const tall = await tallOf(list.filter(({ video }) => video).map(({ video }) => path.join(studio, video.name)))
  return { works: await Promise.all(list.map(work => {
    const { images, ...shaped } = withShape(work, tall, studio)
    return withMeta(studio, withResource(shaped, resources))
  })) }
}

let marking = Promise.resolve()

async function saveMark(name, isUploaded) {
  const work = (await listWorks()).works.find(item => item.name === name)
  if (!work?.video) throw httpError(404, `No video "${name}" in the Studio library`)
  const { [name]: old, ...others } = await readUploaded()
  await atomicWrite(UPLOADED_FILE, JSON.stringify(isUploaded ? { ...others, [name]: Math.max(Date.now(), work.video.mtime) } : others))
  return { name, isUploaded }
}

export const markUploaded = ({ name, isUploaded }) => (marking = marking.catch(() => {}).then(() => saveMark(name, Boolean(isUploaded))))

export async function newPlace(text, type) {
  const studio = placeOf('studio')
  const { files, folders } = await filesIn(studio)
  const isTaken = async name => {
    const own = [...files, ...folders.includes(name) ? (await filesIn(studio, name)).files : []].filter(file => workName(file.name) === name)
    return type === 'mp4' ? own.some(file => VIDEO.test(file.name)) : own.length > 0 || folders.includes(name)
  }
  const name = nameOf(text)
  let free = name
  for (let i = 2; await isTaken(free); i++) free = `${name}-${i}`
  return path.join(studio, free, `${free}.${type}`)
}
