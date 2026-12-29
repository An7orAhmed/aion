import { api } from '../../shell/ui/core.js'

export const LIBRARY = '~/Movies/AION'
const THUMB_WIDTH = 480
const place = file => `project=${encodeURIComponent(LIBRARY)}&path=${encodeURIComponent(file)}`

export const rawUrl = file => `/api/media/raw?${place(file)}`
export const thumbUrl = ({ name, mtime }) => `/api/media/thumb?${place(name)}&w=${THUMB_WIDTH}&v=${Math.round(mtime)}`
export const pageUrl = name => `#/studio/${encodeURIComponent(name)}`
export const titleOf = name => name.replaceAll('-', ' ').replace(/^./u, first => first.toUpperCase())
export const mainOf = ({ video, audio }) => video || audio

export function clock(seconds) {
  const whole = Math.floor(seconds)
  const [hours, minutes, rest] = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, String(whole % 60).padStart(2, '0')]
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`
}

export async function readWorks() {
  const { items } = await api(`/api/media/list?project=${encodeURIComponent(LIBRARY)}&path=`).catch(error => {
    if (/not found/i.test(error.message)) return { items: [] }
    throw error
  })
  const byName = new Map()
  for (const item of items.filter(({ dir }) => !dir)) {
    const name = item.name.replace(/(\.[^.]+\.credit)?\.[^.]+$/, '')
    const work = byName.get(name) || { name, files: [], at: 0 }
    work.files.push(item.name)
    if (item.kind === 'video' || item.kind === 'audio') {
      work[item.kind] = item
      work.at = Math.max(work.at, item.mtime)
    }
    byName.set(name, work)
  }
  return [...byName.values()].filter(mainOf).sort((a, b) => b.at - a.at)
}

export async function readLines({ name, files }) {
  if (!files.includes(`${name}.json`)) return []
  const response = await fetch(rawUrl(`${name}.json`))
  const { lines } = response.ok ? await response.json() : {}
  return Array.isArray(lines) ? lines.filter(({ text, start }) => typeof text === 'string' && Number.isFinite(start)) : []
}
