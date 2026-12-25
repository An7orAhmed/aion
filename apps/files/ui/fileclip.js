import { api, run, toast } from '../../shell/ui/core.js'

let clip = null
let board = { supported: true, change: 0, count: 0 }
const listeners = new Set()
const emit = () => listeners.forEach(fn => fn())

export const onClip = fn => listeners.add(fn)
export const pasteCount = () => board.supported ? board.count : clip?.paths.length || 0
export const isCut = (project, rel) => Boolean(clip?.mode === 'cut' && clip.project === project && clip.set.has(rel))

export async function syncClip() {
  const next = await api('/api/clipboard').catch(() => null)
  if (!next) return
  const changed = next.change !== board.change || next.count !== board.count || next.supported !== board.supported
  board = next
  if (next.supported && clip && clip.change !== next.change) clip = null
  if (changed) emit()
}

export async function copyFiles(mode, project, paths) {
  if (!paths.length) return
  const out = await run(api('/api/clipboard', { method: 'POST', body: { items: paths.map(path => ({ project, path })) } })).catch(() => null)
  if (!out) return
  board = out
  clip = { mode, project, paths, set: new Set(paths), change: out.change }
  toast(`${mode === 'cut' ? 'Cut' : 'Copied'} ${paths.length}`)
  emit()
}

export async function pasteFiles(project, dest) {
  if (board.supported) {
    const cut = clip?.mode === 'cut' ? clip.change : null
    const out = await run(api('/api/media/op', { method: 'POST', body: { op: 'paste', project, dest, cut } })).catch(() => null)
    if (!out) return null
    toast(`${out.moved ? 'Moved' : 'Pasted'} ${out.done}`)
    if (out.moved) clip = null
    await syncClip()
    emit()
    return out
  }
  if (!clip) return null
  const move = clip.mode === 'cut'
  const out = await run(api('/api/media/op', { method: 'POST', body: { from: 'Files', op: move ? 'move' : 'copy', project, dest, items: clip.paths.map(path => ({ project: clip.project, path })) } }), `${move ? 'Moved' : 'Pasted'} ${clip.paths.length}`).catch(() => null)
  if (out && move) clip = null
  emit()
  return out
}

addEventListener('focus', syncClip)
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && syncClip())
syncClip()
