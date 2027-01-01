import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, httpError, isSecret } from '../../../core/files.js'
import { currentPlace } from '../../../core/output.js'
import { parseMeta } from '../shared/meta.js'
import { siteOf } from '../shared/sites.js'

const VIDEOS = new Set(['.mp4', '.m4v', '.mov', '.webm', '.mkv'])
const MAX_TITLE = 100
const MAX_YOUTUBE_BYTES = 5000
const MAX_TAGS = 500
const MAX_LETTERS = { facebook: 60000, linkedin: 3000 }

const refuse = (text, status = 400) => {
  throw httpError(status, text)
}

export async function videoAt(given) {
  const file = currentPlace(path.resolve(expand(String(given || ''))))
  if (!VIDEOS.has(path.extname(file).toLowerCase()) || isSecret(file)) refuse('The video must be mp4, m4v, mov, webm or mkv')
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile() || !stat.size) refuse('The video was not found', 404)
  return file
}

async function readOptional(file) {
  try {
    return await fsp.readFile(file, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return ''
    throw error
  }
}

async function creditOf(file) {
  const text = await readOptional(`${file}.credit.json`)
  const { credit } = text ? JSON.parse(text) : {}
  return typeof credit === 'string' ? credit.trim() : ''
}

function forYoutube({ title, description, tags }, withCredit) {
  const text = withCredit(description).replace(/[<>]/g, '')
  if (!title || [...title].length > MAX_TITLE) refuse('The YouTube title has 1 to 100 characters')
  if (Buffer.byteLength(text) > MAX_YOUTUBE_BYTES) refuse('The YouTube description is longer than 5000 bytes')
  const list = tags.join(', ')
  if (list.length > MAX_TAGS) refuse('All YouTube tags together have up to 500 characters')
  return { title: title.replace(/[<>]/g, ''), text, tags: list }
}

export async function readPost(id, file) {
  const site = siteOf(id)
  if (!site) refuse('"site" is youtube, facebook or linkedin')
  const [raw, credit] = await Promise.all([readOptional(file.replace(/\.[^.]+$/, '.txt')), creditOf(file)])
  const meta = parseMeta(raw)
  const own = id === 'youtube' ? meta.description : meta[id]
  if (!own) throw httpError(409, `No text for ${site.name} yet`, { needsText: true })
  const withCredit = text => credit && !text.includes(credit) ? `${text}\n\n${credit}` : text
  if (id === 'youtube') return forYoutube(meta, withCredit)
  const text = withCredit(own)
  if ([...text].length > MAX_LETTERS[id]) refuse(`The ${site.name} text is longer than ${MAX_LETTERS[id]} characters`)
  return { text }
}
