import { $$ } from '../../shell/ui/core.js'
import { subscribe, allRuns, getRunMeta, ACTIVE } from '../../shell/ui/live.js'
import { POPOUT, renderTaskbar } from '../../shell/ui/dockwin.js'

const KEY = 'hub.runtray'
const MAX_FINISHED = 8

function read() {
  try {
    return new Map(JSON.parse(localStorage.getItem(KEY) || '[]'))
  } catch {
    return new Map()
  }
}

const tray = POPOUT ? new Map() : read()
let savedTray = JSON.stringify([...tray])
let shownSign = ''

const isActive = run => ACTIVE.has(run.status)
const signOf = run => `${run.status}:${run.turns || 0}:${run.asks?.length || 0}`

function alertOf(run) {
  if (run.asks?.length) return 'ask'
  if (['failed', 'interrupted'].includes(run.status)) return 'bad'
  if (run.status === 'attention') return 'ask'
  return run.status === 'done' ? 'ok' : ''
}

function save() {
  const next = JSON.stringify([...tray])
  if (next === savedTray) return
  savedTray = next
  try {
    localStorage.setItem(KEY, next)
  } catch {}
}

function sync(openIds) {
  for (const run of allRuns()) {
    if (isActive(run)) tray.set(run.id, { isSeen: false, ackSign: '' })
  }
  const finished = []
  for (const [id, entry] of tray) {
    const run = getRunMeta(id)
    if (!run || isActive(run)) continue
    if (openIds.has(id)) entry.isSeen = true
    else if (entry.isSeen) {
      tray.delete(id)
      continue
    }
    finished.push(run)
  }
  finished.sort((a, b) => (b.endedAt || b.createdAt) - (a.endedAt || a.createdAt))
  for (const run of finished.slice(MAX_FINISHED)) {
    if (!openIds.has(run.id)) tray.delete(run.id)
  }
  save()
}

export function trayRuns(poppedIds = new Set()) {
  const openIds = new Set([...poppedIds, ...$$('.run-drawer[data-run]').map(el => el.dataset.run)])
  sync(openIds)
  return [...tray].flatMap(([id, entry]) => {
    const run = getRunMeta(id)
    if (!run) return []
    const isOpen = openIds.has(id)
    return [{ run, isOpen, isLive: isActive(run), alert: !isOpen && signOf(run) !== entry.ackSign && alertOf(run) }]
  })
}

export function keepInTray(id) {
  const run = getRunMeta(id)
  if (!run) return
  tray.set(id, { isSeen: false, ackSign: signOf(run) })
  renderTaskbar()
}

export function dropFromTray(id) {
  tray.delete(id)
  save()
  renderTaskbar()
}

function refresh() {
  const sign = allRuns().filter(run => isActive(run) || tray.has(run.id)).map(run => `${run.id}:${signOf(run)}:${run.title}`).join('|')
  if (sign === shownSign) return
  shownSign = sign
  renderTaskbar()
}

if (!POPOUT) {
  subscribe('run.update', refresh)
  subscribe('run.delete', ({ id }) => dropFromTray(id))
  subscribe('hello', () => {
    for (const id of tray.keys()) if (!getRunMeta(id)) tray.delete(id)
    shownSign = ''
    refresh()
    save()
  })
}
