import fsp from 'node:fs/promises'
import path from 'node:path'
import { WORKS_DIR } from '../../../core/data.js'

const NAME_WORDS = 6
const MAX_NAME = 60

const nameOf = text => (text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || ['story']).slice(0, NAME_WORDS).join('-').slice(0, MAX_NAME)

export async function newPlace(text, type) {
  const files = await fsp.readdir(WORKS_DIR).catch(() => [])
  const taken = new Set(files.filter(file => type !== 'mp4' || file.endsWith('.mp4')).map(file => path.parse(file).name))
  const name = nameOf(text)
  let free = name
  for (let i = 2; taken.has(free); i++) free = `${name}-${i}`
  return path.join(WORKS_DIR, `${free}.${type}`)
}
