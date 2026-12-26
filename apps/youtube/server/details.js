import fsp from 'node:fs/promises'
import path from 'node:path'
import { httpError } from '../../../core/files.js'

const PRIVACY = ['private', 'unlisted', 'public']
const PEOPLE_AND_BLOGS = '22'
const MAX_TITLE = 100
const MAX_DESCRIPTION_BYTES = 5000
const MAX_TAG = 100
const MAX_TAGS = 500

const refuse = text => {
  throw httpError(400, text)
}

function readTags(value) {
  if (!Array.isArray(value)) refuse('"tags" is a list')
  const tags = [...new Set(value.map(tag => String(tag).trim().replace(/^#/, '')).filter(Boolean))]
  if (tags.some(tag => tag.length > MAX_TAG || /[<>,]/.test(tag))) refuse('A tag has up to 100 characters, without < > or a comma')
  const size = tags.reduce((sum, tag) => sum + tag.length + (tag.includes(' ') ? 2 : 0), Math.max(0, tags.length - 1))
  if (size > MAX_TAGS) refuse(`All tags together have ${size} characters, YouTube takes 500`)
  return tags
}

export function readDetails({ title, description, tags, privacy, kids, ai }, credits) {
  const name = String(title ?? '').trim()
  if (!name || [...name].length > MAX_TITLE) refuse('The title has 1 to 100 characters')
  const own = String(description ?? '').trim()
  const text = [own, ...credits.filter(credit => !own.includes(credit))].filter(Boolean).join('\n\n')
  if (/[<>]/.test(name + text)) refuse('YouTube does not take < or > in title and description')
  if (Buffer.byteLength(text) > MAX_DESCRIPTION_BYTES) refuse('The description is longer than 5000 bytes')
  const privacyStatus = privacy || 'private'
  if (!PRIVACY.includes(privacyStatus)) refuse(`"privacy" is ${PRIVACY.join(', ')}`)
  if (typeof kids !== 'boolean') refuse('"kids" must say if the video is made for kids')
  return {
    snippet: { title: name, description: text, tags: readTags(tags || []), categoryId: PEOPLE_AND_BLOGS },
    status: { privacyStatus, selfDeclaredMadeForKids: kids, containsSyntheticMedia: Boolean(ai) }
  }
}

export async function creditsOf(file) {
  const text = await fsp.readFile(`${file}.credit.json`, 'utf8').catch(() => '')
  if (!text) return []
  const { credit } = JSON.parse(text)
  return typeof credit === 'string' && credit.trim() ? [credit.trim().replace(/[<>]/g, '')] : []
}

export async function draftOf(file) {
  const name = path.parse(file).name.replace(/[-_]+/g, ' ').trim()
  return { title: name.replace(/^./u, first => first.toUpperCase()).slice(0, MAX_TITLE), description: (await creditsOf(file)).join('\n\n') }
}
