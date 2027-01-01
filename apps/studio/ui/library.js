import { api } from '../../shell/ui/core.js'
import { metaFileOf, parseMeta } from '../../share/shared/meta.js'

export let LIBRARY = ''
const THUMB_WIDTH = 480
const place = file => `project=${encodeURIComponent(LIBRARY)}&path=${encodeURIComponent(file)}`

export const rawUrl = file => `/api/media/raw?${place(file)}`
export const thumbUrl = ({ name, mtime }, width = THUMB_WIDTH) => `/api/media/thumb?${place(name)}&w=${width}&v=${Math.round(mtime)}`
export const pageUrl = name => `#/studio/${encodeURIComponent(name)}`
export const titleOf = name => name.replaceAll('-', ' ').replace(/^./u, first => first.toUpperCase())
export const workTitle = work => work.title || titleOf(work.name)
export const coverOf = ({ tallCover, cover }) => tallCover || cover
export const mainOf = ({ video, audio }) => video || audio

export function clock(seconds) {
  const whole = Math.floor(seconds)
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, String(whole % 60).padStart(2, '0')]
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

export async function readWorks() {
  const [{ folders }, { works }] = await Promise.all([api('/api/output'), api('/api/media/works')])
  LIBRARY = folders.studio
  return works
}

export async function readLines(work) {
  const plan = mainOf(work).name.replace(/\.[^.]+$/, '.json')
  if (!work.files.includes(plan)) return []
  const response = await fetch(rawUrl(plan))
  const { lines } = response.ok ? await response.json() : {}
  return Array.isArray(lines) ? lines.filter(({ text, start }) => typeof text === 'string' && Number.isFinite(start)) : []
}

export async function readMeta(work) {
  const file = metaFileOf(work)
  if (!file) return null
  const response = await fetch(rawUrl(file))
  if (response.status === 404) return null
  if (!response.ok) throw new Error(response.statusText || 'Could not read video details')
  return parseMeta(await response.text())
}
