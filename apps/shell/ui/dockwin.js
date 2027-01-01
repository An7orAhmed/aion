import { $, $$, esc, toast, takeLayerCloseHandler, setLayerCloseHandler } from './core.js'
import { icon } from './icons.js'

const RECT_KEY = 'hub.popup.rects'
const LEGACY_RECT_KEY = 'hub.popup.rect'
const MIN_W = 340
const MIN_H = 240
const MARGIN = 12
const GAP = 10
const BASE_Z = 34
const TASKBAR_H = 46
const HOVER_DELAY = 380
const HOLD_DELAY = 340
const LEAVE_DELAY = 220
const DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
const INTERACTIVE = 'button, a, input, select, textarea, .btn, .chip, .pp-copy, .dw-rh, .dw-capsule'

function parsePopout() {
  const q = new URLSearchParams(location.search)
  const kind = q.get('popout')
  if (!kind) return null
  return {
    kind,
    path: q.get('path') || '',
    tab: q.get('tab') || '',
    node: q.get('node') || '',
    id: q.get('id') || '',
    readonly: q.get('readonly') === '1',
    title: q.get('title') || ''
  }
}

export const POPOUT = parsePopout()

export function dockWinBtns({ sm = false, popout = true, closeAct = 'close', closeTitle = 'Close', extra = '' } = {}) {
  const inner = POPOUT
    ? `<button class="dw-btn" data-act="dockBack" title="Dock back in main window" aria-label="Dock back in main window">${icon('dockRight')}</button>${extra}<button class="dw-btn dw-close" data-act="${esc(closeAct)}" title="${esc(closeTitle)}" aria-label="${esc(closeTitle)}">${icon('x')}</button>`
    : `<button class="dw-btn" data-act="dockMin" title="Minimize to taskbar" aria-label="Minimize to taskbar">${icon('minus')}</button><button class="dw-btn dw-menu-btn" data-act="dockWinMenu" data-popout="${popout ? '1' : '0'}" title="Float as window (hold or hover for options)" aria-label="Float as window">${icon('winPopup')}</button><button class="dw-btn dw-close" data-act="${esc(closeAct)}" title="${esc(closeTitle)}" aria-label="${esc(closeTitle)}">${icon('x')}</button>`
  return `<div class="dw-capsule${sm ? ' sm' : ''}">${inner}</div>`
}

const wins = new Map()
const popouts = new Map()
let winSeq = 0
let zSeq = BASE_Z
let activeWinId = null
let tbMenuOpen = false
let runProvider = null
let popoutHandler = null
let hiddenBeforeCanvas = null
const taskbarStart = []
const taskbarEnd = []
let shownTaskbar = ''
const taskbarStatus = document.createElement('div')
taskbarStatus.className = 'tb-status'

const bottomInset = () => TASKBAR_H + (parseFloat(document.documentElement.style.getPropertyValue('--term-h')) || 0)

export function addTaskbarStart(fn) {
  taskbarStart.push(fn)
  renderTaskbar()
}

export function addTaskbarEnd(fn) {
  taskbarEnd.push(fn)
  renderTaskbar()
}

export function markTaskbarButton(act, isOn) {
  const button = $(`#taskbar [data-act="${act}"]`)
  button?.classList.toggle('on', isOn)
  button?.setAttribute('aria-expanded', isOn)
}

export function setTaskbarStatus(nodes) {
  taskbarStatus.replaceChildren(...nodes)
}

export function setTaskbarRunProvider(fn) {
  runProvider = fn
  renderTaskbar()
}

export function setPopoutHandler(fn) {
  popoutHandler = fn
}

function readRects() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECT_KEY) || 'null')
    if (raw && typeof raw === 'object') return raw
    const legacy = JSON.parse(localStorage.getItem(LEGACY_RECT_KEY) || 'null')
    if (legacy && Number.isFinite(legacy.w)) return { default: legacy }
  } catch {}
  return {}
}

function saveKindRect(kind, rect) {
  try {
    const all = readRects()
    all[kind || 'default'] = rect
    localStorage.setItem(RECT_KEY, JSON.stringify(all))
  } catch {}
}

function getKindRect(kind) {
  const all = readRects()
  const r = all[kind] || all.default
  return r && Number.isFinite(r.w) && Number.isFinite(r.h) ? r : null
}

const pinnedWindow = () => [...wins.values()].find(rec => rec.snap === 'pin' && rec.el.isConnected)
const pinWidth = () => {
  const rec = pinnedWindow()
  return rec && !rec.minimized ? Math.round(rec.el.getBoundingClientRect().width) : 0
}
const syncPin = () => {
  const pinned = pinnedWindow()
  for (const { el } of wins.values()) el.classList.toggle('dw-pinned', el === pinned?.el)
  document.body.classList.toggle('has-pin', Boolean(pinned) && !pinned.minimized)
}

export const hasPinnedDock = () => Boolean(pinnedWindow())

export function togglePin(box) {
  const rec = wins.get(box.dataset.winId)
  if (rec?.snap !== 'pin') return snapWindow(box, 'pin')
  const home = box.matches('.biz-panel') ? '.biz-canvas' : '.home'
  if (box.matches('.ppanel') && !$(home)) snapWindow(rec.id, null)
  else setPopup(box, false)
}

function tileArea() {
  const sideEl = !POPOUT ? $('#side') : null
  const sideRect = sideEl && getComputedStyle(sideEl).display !== 'none' && getComputedStyle(sideEl).position !== 'fixed'
    ? sideEl.getBoundingClientRect()
    : null
  const left = Math.round(sideRect?.right || 0)
  const top = 0
  const right = Math.max(left + MIN_W, innerWidth - pinWidth())
  const bottom = Math.max(top + MIN_H, innerHeight - (POPOUT ? 0 : bottomInset()))
  return { left, top, right, bottom, w: right - left, h: bottom - top }
}

export function workArea() {
  const ta = tileArea()
  const left = ta.left + MARGIN
  const top = ta.top + MARGIN
  const right = Math.max(left + MIN_W, ta.right - MARGIN)
  const bottom = Math.max(top + MIN_H, ta.bottom - MARGIN)
  return { left, top, right, bottom, w: right - left, h: bottom - top }
}

function clampRect(r) {
  const wa = workArea()
  const maxW = Math.max(MIN_W, wa.w)
  const maxH = Math.max(MIN_H, wa.h)
  const w = Math.round(Math.min(maxW, Math.max(MIN_W, r.w)))
  const h = Math.round(Math.min(maxH, Math.max(MIN_H, r.h)))
  const minX = Math.max(MARGIN - w + 96, wa.left - w + 120)
  const maxX = Math.max(wa.left, innerWidth - 96)
  const x = Math.round(Math.min(maxX, Math.max(minX, r.x)))
  const y = Math.round(Math.min(Math.max(wa.top, wa.bottom - 44), Math.max(wa.top, r.y)))
  return { x, y, w, h }
}

function inferMeta(el) {
  if (el.id === 'bizpanel' || el.classList.contains('biz-panel')) {
    const node = el.dataset.node || 'business'
    const title = $('.pp-head b', el)?.textContent?.trim() || 'Business'
    return {
      kind: 'business',
      key: `business:${node}`,
      title,
      sub: $('.pp-head .small', el)?.textContent?.trim() || 'Business panel',
      iconName: 'store',
      isPanel: el.id === 'bizpanel'
    }
  }
  if (el.id === 'ppanel' || el.classList.contains('ppanel')) {
    const proj = el.dataset.project || ''
    if (el.dataset.solo) return { kind: 'project', key: `tab:${proj}:${el.dataset.tab}`, title: el.dataset.winTitle, sub: proj, iconName: el.dataset.winIcon, isPanel: false }
    const title = $('.pp-head b', el)?.textContent?.trim() || (proj ? proj.split('/').pop() : 'My PC')
    return {
      kind: proj ? 'project' : 'machine',
      key: proj ? `project:${proj}` : 'machine',
      title,
      sub: proj || 'Machine overview',
      iconName: proj ? 'folder' : 'laptop',
      isPanel: el.id === 'ppanel'
    }
  }
  if (el.classList.contains('run-drawer') || el.dataset.run) {
    const runId = el.dataset.run || ''
    const title = $('.run-head .rh-top b, .drawer-head .t', el)?.textContent?.trim() || 'Agent Run'
    const sub = $('.drawer-head .small', el)?.textContent?.trim() || ''
    const dotEl = $('.run-head .agent-dot', el)
    const accent = dotEl?.style?.color || ''
    return {
      kind: 'run',
      key: runId ? `run:${runId}` : `win:${Date.now()}`,
      title,
      sub,
      iconName: 'bot',
      accent,
      runId,
      isPanel: false
    }
  }
  if (el.classList.contains('mirror-drawer')) {
    return {
      kind: 'mirror',
      key: el.dataset.winKey || `mirror:${el.dataset.serial || ''}`,
      title: $('.drawer-head .t', el)?.textContent?.trim() || 'Phone',
      sub: 'Screen mirror',
      iconName: el.dataset.winIcon || 'phone',
      isPanel: false
    }
  }
  if (el.classList.contains('sketch-drawer')) return { kind: 'sketch', key: 'sketch', title: 'Sketch', sub: '', iconName: 'brush', isPanel: false }
  if (el.classList.contains('show-list')) return { kind: 'shows', key: 'shows', title: 'Presenter', sub: '', iconName: 'eye', isPanel: false }
  if (el.dataset.show) return { kind: 'show', key: `show:${el.dataset.show}`, title: $('.drawer-head .t', el)?.textContent?.trim() || 'Show', sub: '', iconName: 'eye', isPanel: false }
  if (el.classList.contains('note-drawer')) return { kind: 'note', key: 'notepad', title: el.dataset.noteTitle || 'Notepad', sub: el.dataset.notePath || '', iconName: 'notebook', isPanel: false }
  if (el.dataset.filePath) {
    const fp = el.dataset.filePath
    const title = el.dataset.fileTitle || $('.drawer-head .t', el)?.textContent?.trim() || fp.split('/').pop()
    return {
      kind: 'file',
      key: `file:${fp}`,
      title,
      sub: fp,
      iconName: 'file',
      isPanel: false
    }
  }
  const title = $('.drawer-head .t', el)?.textContent?.trim() || 'Window'
  const sub = $('.drawer-head .small', el)?.textContent?.trim() || ''
  return {
    kind: 'drawer',
    key: el.dataset.winKey || `drawer:${title}:${++winSeq}`,
    title,
    sub,
    iconName: el.dataset.winIcon || 'winPopup',
    isPanel: false
  }
}

function cascadeRect(base, ignoreId = null) {
  const wa = workArea()
  let { x, y, w, h } = clampRect(base)
  const visible = [...wins.values()].filter(r => !r.minimized && r.id !== ignoreId && r.el.isConnected)
  for (let tries = 0; tries < 10; tries++) {
    const hit = visible.some(other => {
      const or = other.el.getBoundingClientRect()
      return Math.abs(or.left - x) < 22 && Math.abs(or.top - y) < 22
    })
    if (!hit) break
    x += 28
    y += 28
    if (x + w > wa.right) x = wa.left + 16
    if (y + h > wa.bottom) y = wa.top + 16
  }
  return clampRect({ x, y, w, h })
}

function defaultRect(el, kind) {
  const wa = workArea()
  const saved = getKindRect(kind)
  if (saved) return cascadeRect(saved, el.dataset.winId)
  const cur = el.getBoundingClientRect()
  const prefW = kind === 'file' ? 760 : kind === 'run' ? 600 : kind === 'shows' ? 480 : 680
  const w = ['sketch', 'note'].includes(kind) ? Math.min(960, wa.w) : Math.min(prefW, Math.max(480, Math.round(cur.width || prefW)), wa.w)
  const h = Math.min(680, Math.max(440, Math.round(wa.h * 0.82)), wa.h)
  const base = {
    x: Math.round(wa.left + (wa.w - w) / 2),
    y: Math.round(wa.top + (wa.h - h) / 2),
    w,
    h
  }
  return cascadeRect(base, el.dataset.winId)
}

function applyRect(el, rect, { flush = false } = {}) {
  const r = flush
    ? { x: Math.round(rect.x), y: Math.round(rect.y), w: Math.round(rect.w), h: Math.round(rect.h) }
    : clampRect(rect)
  el.style.left = `${r.x}px`
  el.style.top = `${r.y}px`
  el.style.width = `${r.w}px`
  el.style.height = `${r.h}px`
  return r
}

function rectOf(el) {
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }
}

export function resizeWindow(el, w, h) {
  const rec = wins.get(el?.dataset?.winId)
  if (!rec || rec.snap) return
  const area = workArea()
  const { x, y } = rectOf(el)
  applyRect(el, { x: Math.max(area.left, Math.min(x, area.right - w)), y: Math.max(area.top, Math.min(y, area.bottom - h)), w, h })
}

function snapTargetRect(zone) {
  const ta = tileArea()
  const halfW = Math.floor(ta.w / 2)
  const halfH = Math.floor(ta.h / 2)
  if (zone === 'pin') return { x: innerWidth - MIN_W, y: ta.top, w: MIN_W, h: ta.h }
  if (zone === 'max') return { x: ta.left, y: ta.top, w: ta.w, h: ta.h }
  if (zone === 'left') return { x: ta.left, y: ta.top, w: halfW, h: ta.h }
  if (zone === 'right') return { x: ta.left + halfW, y: ta.top, w: ta.w - halfW, h: ta.h }
  if (zone === 'tl') return { x: ta.left, y: ta.top, w: halfW, h: halfH }
  if (zone === 'tr') return { x: ta.left + halfW, y: ta.top, w: ta.w - halfW, h: halfH }
  if (zone === 'bl') return { x: ta.left, y: ta.top + halfH, w: halfW, h: ta.h - halfH }
  if (zone === 'br') return { x: ta.left + halfW, y: ta.top + halfH, w: ta.w - halfW, h: ta.h - halfH }
  return null
}

function holdScroll(el) {
  const saved = [el, ...$$('*', el)]
    .filter(n => n.scrollTop || n.scrollLeft)
    .map(n => ({ n, top: n.scrollTop, left: n.scrollLeft, atEnd: n.scrollTop > 0 && n.scrollTop + n.clientHeight >= n.scrollHeight - 40 }))
  return () => {
    for (const { n, top, left, atEnd } of saved) {
      n.scrollTop = atEnd ? n.scrollHeight : top
      n.scrollLeft = left
    }
  }
}

function ensureHandles(el) {
  if ($('.dw-rh', el)) return
  const frag = document.createDocumentFragment()
  for (const dir of DIRS) {
    const h = document.createElement('div')
    h.className = `dw-rh dw-${dir}`
    h.dataset.dir = dir
    frag.append(h)
  }
  el.append(frag)
}

function syncHost(el, on) {
  if (el.matches('.ppanel')) {
    el.closest('.home')?.classList.toggle('panel-floating', on)
  } else if (el.matches('.drawer')) {
    const inLayer = $('#layer')?.contains(el)
    if (inLayer) {
      document.body.classList.toggle('dock-floating', on)
      const ov = el.previousElementSibling
      if (ov?.classList.contains('overlay')) ov.hidden = on
    }
  }
}

export function syncPopupBtns(el) {
  if (!el) return
  const on = el.classList.contains('is-popup')
  el.querySelectorAll('[data-act="dockWinMenu"]').forEach(b => {
    b.innerHTML = icon(on ? 'dockRight' : 'winPopup')
    b.title = on ? 'Dock to side (hold or hover for options)' : 'Float as window (hold or hover for options)'
    b.setAttribute('aria-label', on ? 'Dock to side' : 'Float as window')
    b.classList.toggle('on', on)
  })
}

let activeWinMenu = null
let activeWinMenuBtn = null
let hoverTimer = null
let leaveTimer = null
let holdTimer = null
let holdOrigin = null
let suppressNextClick = false

function clearWinMenuTimers() {
  clearTimeout(hoverTimer)
  clearTimeout(leaveTimer)
  clearTimeout(holdTimer)
  hoverTimer = null
  leaveTimer = null
  holdTimer = null
  holdOrigin = null
}

export function closeWinMenu() {
  clearTimeout(leaveTimer)
  leaveTimer = null
  if (activeWinMenu) {
    activeWinMenu.remove()
    activeWinMenu = null
    activeWinMenuBtn = null
  }
}

export function openWinMenu(btn, { onPopup, onMax, onSnap, onPopout } = {}) {
  if (POPOUT) return
  const box = btn?.closest('.drawer, .ppanel')
  if (!box || !btn.isConnected) return
  const winKey = box.dataset.winId || box.id || 'dock'
  if (activeWinMenu && activeWinMenuBtn === btn && activeWinMenu.dataset.forWin === winKey) return
  closeWinMenu()
  const on = box.classList.contains('is-popup')
  const rec = wins.get(box.dataset.winId)
  const isPinned = rec?.snap === 'pin'
  const isMax = Boolean(rec?.snap === 'max' || box.classList.contains('full'))
  const allowPopout = btn.dataset.popout !== '0'
  const popoutFn = onPopout || popoutHandler
  const m = document.createElement('div')
  m.className = 'dw-win-menu'
  m.dataset.forWin = winKey

  const groups = [
    `<div class="dw-wm-group" role="group" aria-label="Window mode">
      <button type="button" class="dw-wm-icon${on ? ' on' : ''}" data-wm="popup" title="${on ? 'Dock to side' : 'Float as window'}" aria-label="${on ? 'Dock to side' : 'Float as window'}">${icon(on ? 'dockRight' : 'winPopup')}</button>
      <button type="button" class="dw-wm-icon${isMax ? ' on' : ''}" data-wm="max" title="${isMax ? 'Restore' : 'Maximize'}" aria-label="${isMax ? 'Restore' : 'Maximize'}">${icon(isMax ? 'winRestore' : 'winMax')}</button>
      <button type="button" class="dw-wm-icon${isPinned ? ' on' : ''}" data-wm="pin" aria-pressed="${isPinned}" title="${isPinned ? 'Unpin' : 'Pin to side'}" aria-label="${isPinned ? 'Unpin' : 'Pin to side'}">${icon(isPinned ? 'pinOff' : 'pin')}</button>
    </div>`,
    `<div class="dw-wm-group" role="group" aria-label="Snap layout">
      <button type="button" class="dw-wm-icon${rec?.snap === 'left' ? ' on' : ''}" data-wm="left" title="Snap left" aria-label="Snap left">${icon('snapLeft')}</button>
      <button type="button" class="dw-wm-icon${rec?.snap === 'right' ? ' on' : ''}" data-wm="right" title="Snap right" aria-label="Snap right">${icon('snapRight')}</button>
    </div>`
  ]
  if (allowPopout) {
    groups.push(`<div class="dw-wm-group" role="group" aria-label="Browser window">
      <button type="button" class="dw-wm-icon" data-wm="popout" title="Pop out to browser" aria-label="Pop out to browser">${icon('external')}</button>
    </div>`)
  }
  m.innerHTML = groups.join('<span class="dw-wm-vsep"></span>')
  document.body.append(m)
  const r = btn.getBoundingClientRect()
  const mr = m.getBoundingClientRect()
  const maxBottom = innerHeight - bottomInset() - 8
  const left = Math.max(8, Math.min(innerWidth - mr.width - 8, r.left + (r.width - mr.width) / 2))
  const top = r.bottom + 6 + mr.height <= maxBottom ? r.bottom + 6 : Math.max(8, r.top - mr.height - 6)
  m.style.left = `${Math.round(left)}px`
  m.style.top = `${Math.round(top)}px`
  activeWinMenu = m
  activeWinMenuBtn = btn
  m.addEventListener('pointerenter', () => {
    clearTimeout(leaveTimer)
    leaveTimer = null
  })
  m.addEventListener('pointerleave', e => {
    if (e.relatedTarget?.closest?.('[data-act="dockWinMenu"]') === btn) return
    leaveTimer = setTimeout(closeWinMenu, LEAVE_DELAY)
  })
  m.addEventListener('click', e => {
    const item = e.target.closest('[data-wm]')
    if (!item) return
    const act = item.dataset.wm
    closeWinMenu()
    if (act === 'popup') onPopup ? onPopup(box) : setPopup(box, !on)
    else if (act === 'max') onMax ? onMax(box) : toggleMaximize(box)
    else if (act === 'left' || act === 'right') onSnap ? onSnap(box, act) : snapWindow(box, act)
    else if (act === 'pin') togglePin(box)
    else if (act === 'popout') popoutFn?.(box)
  })
}

export function handleCenterBtnClick(btn) {
  if (POPOUT) return
  if (suppressNextClick) {
    suppressNextClick = false
    return
  }
  clearWinMenuTimers()
  closeWinMenu()
  const box = btn?.closest('.drawer, .ppanel')
  if (!box) return
  setPopup(box, !box.classList.contains('is-popup'))
}

document.addEventListener('pointerover', e => {
  if (POPOUT || e.pointerType === 'touch') return
  const btn = e.target.closest?.('[data-act="dockWinMenu"]')
  if (!btn) return
  clearTimeout(leaveTimer)
  leaveTimer = null
  if (activeWinMenu && activeWinMenuBtn === btn) return
  clearTimeout(hoverTimer)
  hoverTimer = setTimeout(() => {
    hoverTimer = null
    if (btn.isConnected && btn.matches(':hover')) openWinMenu(btn)
  }, HOVER_DELAY)
})

document.addEventListener('pointerout', e => {
  if (POPOUT || e.pointerType === 'touch') return
  const btn = e.target.closest?.('[data-act="dockWinMenu"]')
  if (!btn) return
  if (btn.contains(e.relatedTarget)) return
  clearTimeout(hoverTimer)
  hoverTimer = null
  if (activeWinMenu && !e.relatedTarget?.closest?.('.dw-win-menu')) {
    clearTimeout(leaveTimer)
    leaveTimer = setTimeout(closeWinMenu, LEAVE_DELAY)
  }
})

document.addEventListener('pointerdown', e => {
  if (POPOUT) return
  if (activeWinMenu && !e.target.closest('.dw-win-menu, [data-act="dockWinMenu"]')) closeWinMenu()
  if (e.button !== 0) return
  const btn = e.target.closest?.('[data-act="dockWinMenu"]')
  if (!btn) return
  clearTimeout(hoverTimer)
  hoverTimer = null
  clearTimeout(leaveTimer)
  leaveTimer = null
  suppressNextClick = false
  holdOrigin = { btn, x: e.clientX, y: e.clientY }
  clearTimeout(holdTimer)
  holdTimer = setTimeout(() => {
    holdTimer = null
    if (!holdOrigin || !btn.isConnected) return
    suppressNextClick = true
    openWinMenu(btn)
  }, HOLD_DELAY)
}, true)

document.addEventListener('pointermove', e => {
  if (!holdOrigin || !holdTimer) return
  if (Math.hypot(e.clientX - holdOrigin.x, e.clientY - holdOrigin.y) > 8) {
    clearTimeout(holdTimer)
    holdTimer = null
    holdOrigin = null
  }
})

const endHold = () => {
  if (holdTimer) {
    clearTimeout(holdTimer)
    holdTimer = null
  }
  holdOrigin = null
  if (suppressNextClick) {
    setTimeout(() => { suppressNextClick = false }, 250)
  }
}
document.addEventListener('pointerup', endHold, true)
document.addEventListener('pointercancel', endHold, true)

document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeWinMenu()
})

function syncActiveClasses() {
  for (const rec of wins.values()) {
    const active = rec.id === activeWinId && !rec.minimized
    rec.el.classList.toggle('dw-active', active)
  }
  const activeRec = activeWinId ? wins.get(activeWinId) : null
  window.dispatchEvent(new CustomEvent('dock:active', {
    detail: activeRec && !activeRec.minimized
      ? { kind: activeRec.kind, node: activeRec.el.dataset.node || '', project: activeRec.el.dataset.project || '' }
      : null
  }))
}

function topVisibleWinId(excludeId = null) {
  let best = null
  for (const rec of wins.values()) {
    if (rec.id === excludeId || rec.minimized || !rec.el.isConnected) continue
    if (!best || rec.z > best.z) best = rec
  }
  return best?.id || null
}

export function focusWindow(idOrEl) {
  const id = typeof idOrEl === 'string' ? idOrEl : idOrEl?.dataset?.winId
  const rec = wins.get(id)
  if (!rec) return false
  if (rec.minimized) {
    rec.minimized = false
    rec.el.classList.remove('dw-minimized')
    rec.el.hidden = false
  }
  if (zSeq >= 850) {
    const sorted = [...wins.values()].sort((a, b) => a.z - b.z)
    zSeq = BASE_Z
    for (const item of sorted) {
      item.z = ++zSeq
      item.el.style.zIndex = String(item.z)
    }
  }
  rec.z = ++zSeq
  rec.el.style.zIndex = String(rec.z)
  activeWinId = rec.id
  syncActiveClasses()
  renderTaskbar()
  return true
}

export function findWindowByKey(key) {
  if (!key) return null
  for (const rec of wins.values()) {
    if (rec.key === key && rec.el.isConnected) return rec
  }
  return null
}

export function isWindowOpen(fits) {
  const floating = [...wins.values()].filter(({ el }) => el.isConnected)
  const outside = [...popouts.values()].filter(({ win }) => win && !win.closed)
  return [...floating, ...outside, ...$$('#layer .drawer').map(inferMeta)].some(fits)
}

export function focusWindowByKey(key) {
  const rec = findWindowByKey(key)
  if (!rec) return false
  focusWindow(rec.id)
  rec.el.classList.remove('dw-pulse')
  void rec.el.offsetWidth
  rec.el.classList.add('dw-pulse')
  return true
}

export function updateWindowMeta(el) {
  const rec = wins.get(el?.dataset?.winId)
  if (!rec) return
  const meta = inferMeta(el)
  Object.assign(rec, { title: meta.title, sub: meta.sub, iconName: meta.iconName, accent: meta.accent || rec.accent, runId: meta.runId || rec.runId, key: meta.key })
  renderTaskbar()
}

export function minimizeWindow(elOrId) {
  const el = typeof elOrId === 'string' ? wins.get(elOrId)?.el : elOrId
  if (!el || POPOUT) return
  if (!el.classList.contains('is-popup')) {
    const wasFull = el.classList.contains('full')
    setPopup(el, true)
    if (wasFull) snapWindow(el, 'max')
  }
  const rec = wins.get(el.dataset.winId)
  if (!rec) return
  rec.minimized = true
  rec.el.classList.add('dw-minimized')
  if (activeWinId === rec.id) activeWinId = topVisibleWinId(rec.id)
  syncActiveClasses()
  renderTaskbar()
}

export function toggleWindowFromTaskbar(id) {
  const rec = wins.get(id)
  if (!rec) return
  if (rec.minimized || activeWinId !== rec.id) {
    focusWindow(id)
  } else {
    minimizeWindow(id)
  }
}

export function snapWindow(elOrId, zone) {
  let rec = typeof elOrId === 'string' ? wins.get(elOrId) : wins.get(elOrId?.dataset?.winId)
  let fromDock = false
  if (!rec && elOrId instanceof Element && !POPOUT && zone) {
    fromDock = !elOrId.classList.contains('is-popup')
    setPopup(elOrId, true)
    rec = wins.get(elOrId.dataset.winId)
  }
  if (!rec) return
  if (rec.minimized) focusWindow(rec.id)
  const prevMax = rec.el.classList.contains('dw-maximized')
  if (!zone || rec.snap === zone) {
    if (rec.restoreToDock && prevMax) {
      rec.restoreToDock = false
      setPopup(rec.el, false)
      return
    }
    if (rec.restoreToPin && prevMax) return snapWindow(rec.id, 'pin')
    const target = rec.restoreRect || defaultRect(rec.el, rec.kind)
    rec.snap = null
    rec.restoreToDock = false
    rec.el.classList.remove('dw-snapped', 'dw-maximized')
    syncPin()
    applyRect(rec.el, target)
    syncPopupBtns(rec.el)
    if (prevMax) rec.el.dispatchEvent(new CustomEvent('fullchange'))
    return
  }
  const restoreScroll = holdScroll(rec.el)
  if (!rec.snap) rec.restoreRect = rectOf(rec.el)
  if (fromDock && zone === 'max') rec.restoreToDock = true
  else if (zone !== 'max') rec.restoreToDock = false
  const target = snapTargetRect(zone)
  if (!target) return
  const pinned = pinnedWindow()
  if (zone === 'pin' && pinned) snapWindow(pinned.id, null)
  rec.restoreToPin = zone === 'max' && rec.snap === 'pin'
  rec.snap = zone
  rec.el.classList.toggle('dw-snapped', zone !== 'max')
  rec.el.classList.toggle('dw-maximized', zone === 'max')
  applyRect(rec.el, target, { flush: true })
  focusWindow(rec.id)
  syncPin()
  syncPopupBtns(rec.el)
  const nextMax = rec.el.classList.contains('dw-maximized')
  if (prevMax !== nextMax) rec.el.dispatchEvent(new CustomEvent('fullchange'))
  restoreScroll()
}

export function toggleMaximize(elOrId) {
  if (elOrId instanceof Element && !elOrId.classList.contains('is-popup')) {
    if (elOrId.classList.contains('full')) {
      elOrId.classList.remove('full')
      elOrId.dispatchEvent(new CustomEvent('fullchange'))
      return
    }
    snapWindow(elOrId, 'max')
    return
  }
  const rec = typeof elOrId === 'string' ? wins.get(elOrId) : wins.get(elOrId?.dataset?.winId)
  if (!rec) return
  snapWindow(rec.id, rec.snap === 'max' ? null : 'max')
}

export function closeFloatingWindow(elOrId, { force = false } = {}) {
  const id = typeof elOrId === 'string' ? elOrId : elOrId?.dataset?.winId
  const rec = wins.get(id)
  if (!rec) return false
  if (!force && rec.onClose && rec.onClose() === false) return false
  const { el, isPanel } = rec
  wins.delete(id)
  if (activeWinId === id) activeWinId = topVisibleWinId()
  if (isPanel) {
    resetPopup(el)
    if (el.id === 'ppanel') {
      el.hidden = true
      el.closest('.home')?.classList.remove('with-panel', 'panel-floating')
    } else if (el.id === 'bizpanel') {
      el.hidden = true
      el.dataset.node = ''
      el.closest('.biz-canvas')?.classList.remove('with-panel', 'panel-floating')
    }
  } else {
    el.remove()
  }
  syncActiveClasses()
  renderTaskbar()
  return true
}

export function resetPopup(el) {
  if (!el) return
  const wasMax = el.classList.contains('dw-maximized') || el.classList.contains('full')
  const id = el.dataset.winId
  if (id && wins.has(id)) {
    wins.delete(id)
    if (activeWinId === id) activeWinId = topVisibleWinId()
  }
  delete el.dataset.winId
  el.classList.remove('is-popup', 'dw-active', 'dw-minimized', 'dw-snapped', 'dw-maximized', 'dw-pulse', 'dw-pinned')
  el.style.left = ''
  el.style.top = ''
  el.style.width = ''
  el.style.height = ''
  el.style.zIndex = ''
  syncHost(el, false)
  syncPopupBtns(el)
  syncActiveClasses()
  renderTaskbar()
  if (wasMax) el.dispatchEvent(new CustomEvent('fullchange'))
}

export function setPopup(el, on, { onClose: customOnClose } = {}) {
  if (!el || POPOUT) return
  closeWinMenu()
  const restoreScroll = holdScroll(el)
  if (on) {
    if (el.classList.contains('full')) {
      el.classList.remove('full')
      el.dispatchEvent(new CustomEvent('fullchange'))
    }
    let onClose = customOnClose || null
    const layer = $('#layer')
    const stage = $('#win-stage')
    if (el.matches('.drawer') && layer?.contains(el) && stage) {
      onClose = onClose || takeLayerCloseHandler()
      const ov = $('.overlay', layer)
      if (ov) ov.remove()
      stage.append(el)
      document.body.classList.remove('has-dock', 'dock-floating')
    } else if (el.id === 'ppanel' && stage) {
      const host = el.parentElement
      const fresh = document.createElement('aside')
      fresh.className = 'ppanel'
      fresh.id = 'ppanel'
      fresh.hidden = true
      el.removeAttribute('id')
      host?.append(fresh)
      host?.classList.remove('with-panel', 'panel-floating')
      stage.append(el)
    } else if (el.id === 'bizpanel' && stage) {
      const host = el.parentElement
      const fresh = document.createElement('aside')
      fresh.className = 'ppanel biz-panel'
      fresh.id = 'bizpanel'
      fresh.hidden = true
      el.removeAttribute('id')
      host?.append(fresh)
      host?.classList.remove('with-panel', 'panel-floating')
      stage.append(el)
    }
    const meta = inferMeta(el)
    el.classList.add('is-popup')
    ensureHandles(el)
    const id = el.dataset.winId || `w${++winSeq}`
    el.dataset.winId = id
    const rec = wins.get(id) || {
      id,
      el,
      ...meta,
      minimized: false,
      snap: null,
      restoreRect: null,
      z: ++zSeq,
      onClose
    }
    if (onClose) rec.onClose = onClose
    wins.set(id, rec)
    applyRect(el, defaultRect(el, rec.kind))
    syncHost(el, true)
    focusWindow(id)
  } else {
    const rec = wins.get(el.dataset.winId)
    const stage = $('#win-stage')
    const layer = $('#layer')
    if (el.matches('.drawer') && stage?.contains(el) && layer) {
      const pinned = pinnedWindow()
      if (pinned && pinned.el !== el) snapWindow(pinned.id, null)
      const existingDrawer = $('.drawer', layer)
      if (existingDrawer && existingDrawer !== el) setPopup(existingDrawer, true)
      const onClose = rec?.onClose || null
      resetPopup(el)
      layer.innerHTML = el.classList.contains('docked') ? '' : '<div class="overlay" data-act="close"></div>'
      layer.append(el)
      setLayerCloseHandler(onClose)
      document.body.classList.toggle('has-dock', el.classList.contains('docked'))
    } else if (el.classList.contains('ppanel') && stage?.contains(el)) {
      const detail = el.classList.contains('biz-panel')
        ? { kind: 'business', node: el.dataset.node || '' }
        : { kind: 'project', project: el.dataset.project || null, tab: el.dataset.tab }
      closeFloatingWindow(el.dataset.winId, { force: true })
      window.dispatchEvent(new CustomEvent('dock:redock', { detail }))
      return
    } else {
      resetPopup(el)
    }
  }
  syncPopupBtns(el)
  renderTaskbar()
  restoreScroll()
  el.dispatchEvent(new CustomEvent('popupchange', { detail: { popup: on } }))
}

export function hasFloatingWindows() {
  cleanupDetachedWindows()
  return wins.size > 0
}

export function ensurePopupHandles(el) {
  if (el?.classList.contains('is-popup')) {
    ensureHandles(el)
    syncPopupBtns(el)
    updateWindowMeta(el)
  }
}

export function cleanupDetachedWindows() {
  let changed = false
  for (const [id, rec] of wins) {
    if (!rec.el.isConnected) {
      wins.delete(id)
      if (activeWinId === id) activeWinId = null
      changed = true
    }
  }
  if (changed) {
    if (!activeWinId) activeWinId = topVisibleWinId()
    syncActiveClasses()
    renderTaskbar()
  }
}

export function arrangeWindows(mode) {
  cleanupDetachedWindows()
  const all = [...wins.values()].filter(r => r.el.isConnected && (r.snap !== 'pin' || mode === 'closeAll' || mode === 'restoreAll'))
  if (!all.length) return

  if (mode === 'minimizeAll') {
    for (const r of all) {
      r.minimized = true
      r.el.classList.add('dw-minimized')
    }
    activeWinId = null
    syncActiveClasses()
    renderTaskbar()
    return
  }

  if (mode === 'restoreAll') {
    for (const r of all) {
      r.minimized = false
      r.el.classList.remove('dw-minimized')
      r.el.hidden = false
    }
    activeWinId = topVisibleWinId()
    syncActiveClasses()
    renderTaskbar()
    return
  }

  if (mode === 'closeAll') {
    for (const r of [...all]) closeFloatingWindow(r.id)
    return
  }

  let list = all.filter(r => !r.minimized)
  if (!list.length) {
    for (const r of all) {
      r.minimized = false
      r.el.classList.remove('dw-minimized')
      r.el.hidden = false
    }
    list = all
  }
  list.sort((a, b) => b.z - a.z)
  const wa = workArea()

  if (mode === 'split') {
    const pair = list.slice(0, 2)
    if (pair.length === 1) {
      snapWindow(pair[0].id, 'left')
    } else {
      snapWindow(pair[0].id, 'left')
      snapWindow(pair[1].id, 'right')
      focusWindow(pair[0].id)
    }
    return
  }

  if (mode === 'tile') {
    const ta = tileArea()
    const n = list.length
    const cols = Math.ceil(Math.sqrt(n))
    const rows = Math.ceil(n / cols)
    const rowH = Math.floor(ta.h / rows)
    list.forEach((rec, i) => {
      const row = Math.floor(i / cols)
      const col = i % cols
      const inRow = row === rows - 1 ? n - row * cols : cols
      const colW = Math.floor(ta.w / inRow)
      if (!rec.snap) rec.restoreRect = rectOf(rec.el)
      rec.snap = 'tile'
      rec.el.classList.add('dw-snapped')
      rec.el.classList.remove('dw-maximized')
      applyRect(rec.el, {
        x: ta.left + col * colW,
        y: ta.top + row * rowH,
        w: col === inRow - 1 ? ta.right - (ta.left + col * colW) : colW,
        h: row === rows - 1 ? ta.bottom - (ta.top + row * rowH) : rowH
      }, { flush: true })
      syncPopupBtns(rec.el)
    })
    focusWindow(list[0].id)
    return
  }

  if (mode === 'cascade') {
    const w = Math.round(Math.min(720, Math.max(460, wa.w * 0.66)))
    const h = Math.round(Math.min(620, Math.max(400, wa.h * 0.78)))
    const ordered = [...list].reverse()
    ordered.forEach((rec, i) => {
      rec.snap = null
      rec.el.classList.remove('dw-snapped', 'dw-maximized')
      const x = wa.left + 14 + (i * 30) % Math.max(30, wa.w - w - 20)
      const y = wa.top + 14 + (i * 30) % Math.max(30, wa.h - h - 20)
      applyRect(rec.el, { x, y, w, h })
      rec.z = ++zSeq
      rec.el.style.zIndex = String(rec.z)
      syncPopupBtns(rec.el)
    })
    activeWinId = ordered[ordered.length - 1]?.id || null
    syncActiveClasses()
    renderTaskbar()
  }
}

let snapOverlay = null
function showSnapPreview(zone) {
  if (!zone) {
    if (snapOverlay) snapOverlay.hidden = true
    return
  }
  const rect = snapTargetRect(zone)
  if (!rect) return
  if (!snapOverlay) {
    snapOverlay = document.createElement('div')
    snapOverlay.className = 'dw-snap-preview'
    document.body.append(snapOverlay)
  }
  snapOverlay.hidden = false
  snapOverlay.style.left = `${rect.x}px`
  snapOverlay.style.top = `${rect.y}px`
  snapOverlay.style.width = `${rect.w}px`
  snapOverlay.style.height = `${rect.h}px`
}

function detectSnapZone(cx, cy) {
  const wa = workArea()
  const nearL = cx <= wa.left + 16
  const nearR = cx >= wa.right - 16
  const nearT = cy <= wa.top + 10
  const nearCornerL = cx <= wa.left + 32
  const nearCornerR = cx >= wa.right - 32
  const nearCornerT = cy <= wa.top + 40
  const nearCornerB = cy >= wa.bottom - 40
  if (nearCornerL && nearCornerT) return 'tl'
  if (nearCornerR && nearCornerT) return 'tr'
  if (nearCornerL && nearCornerB) return 'bl'
  if (nearCornerR && nearCornerB) return 'br'
  if (nearT) return 'max'
  if (nearL) return 'left'
  if (nearR) return 'right'
  return null
}

let activeBox = null
let activeDrag = null

function startDrag(e, box) {
  e.preventDefault()
  const rect = box.getBoundingClientRect()
  const rec = wins.get(box.dataset.winId)
  activeBox = box
  activeDrag = {
    mode: 'move',
    sx: e.clientX,
    sy: e.clientY,
    x: rect.left,
    y: rect.top,
    w: rect.width,
    h: rect.height,
    unsnapped: false,
    wasSnapped: Boolean(rec?.snap),
    ratioX: rect.width ? (e.clientX - rect.left) / rect.width : 0.5,
    snapZone: null
  }
  box.classList.add('dw-dragging')
  document.body.classList.add('dw-busy')
}

function startResize(e, box, dir) {
  e.preventDefault()
  const rect = box.getBoundingClientRect()
  const rec = wins.get(box.dataset.winId)
  if (rec?.snap) {
    const wasMax = box.classList.contains('dw-maximized')
    rec.snap = null
    rec.restoreToDock = false
    box.classList.remove('dw-snapped', 'dw-maximized')
    syncPopupBtns(box)
    if (wasMax) box.dispatchEvent(new CustomEvent('fullchange'))
  }
  activeBox = box
  activeDrag = { mode: 'resize', dir, sx: e.clientX, sy: e.clientY, x: rect.left, y: rect.top, w: rect.width, h: rect.height }
  box.classList.add('dw-resizing')
  document.body.classList.add('dw-busy')
}

document.addEventListener('pointerdown', e => {
  if (POPOUT) return
  const popBox = e.target.closest('.is-popup')
  if (popBox?.dataset.winId && popBox.dataset.winId !== activeWinId) {
    focusWindow(popBox.dataset.winId)
  }
  if (e.button !== 0) return
  const rh = e.target.closest('.dw-rh')
  if (rh) {
    const box = rh.closest('.is-popup')
    if (box) return startResize(e, box, rh.dataset.dir)
  }
  const head = e.target.closest('.is-popup > .pp-head, .is-popup > .drawer-head, .is-popup .run-head')
  if (!head || e.target.closest(INTERACTIVE)) return
  const box = head.closest('.is-popup')
  if (box) startDrag(e, box)
}, true)

let dragRaf = 0
let lastMoveEvt = null

function applyDragMove() {
  dragRaf = 0
  const e = lastMoveEvt
  if (!e || !activeBox || !activeDrag) return
  const dx = e.clientX - activeDrag.sx
  const dy = e.clientY - activeDrag.sy
  if (activeDrag.mode === 'move') {
    const rec = wins.get(activeBox.dataset.winId)
    if (activeDrag.wasSnapped && !activeDrag.unsnapped && Math.hypot(dx, dy) > 6) {
      activeDrag.unsnapped = true
      const base = rec?.restoreRect || { w: Math.min(680, activeDrag.w), h: Math.min(580, activeDrag.h) }
      activeDrag.w = base.w
      activeDrag.h = base.h
      activeDrag.x = Math.round(e.clientX - base.w * activeDrag.ratioX)
      activeDrag.y = Math.round(e.clientY - 20)
      activeDrag.sx = e.clientX
      activeDrag.sy = e.clientY
      if (rec) {
        const wasMax = activeBox.classList.contains('dw-maximized')
        rec.snap = null
        rec.restoreToDock = false
        activeBox.classList.remove('dw-snapped', 'dw-maximized')
        syncPin()
        syncPopupBtns(activeBox)
        if (wasMax) activeBox.dispatchEvent(new CustomEvent('fullchange'))
      }
    }
    const nx = activeDrag.x + (e.clientX - activeDrag.sx)
    const ny = activeDrag.y + (e.clientY - activeDrag.sy)
    applyRect(activeBox, { x: nx, y: ny, w: activeDrag.w, h: activeDrag.h })
    const zone = detectSnapZone(e.clientX, e.clientY)
    if (zone !== activeDrag.snapZone) {
      activeDrag.snapZone = zone
      showSnapPreview(zone)
    }
    return
  }
  let { x, y, w, h, dir } = activeDrag
  if (dir.includes('e')) w = Math.max(MIN_W, w + dx)
  if (dir.includes('s')) h = Math.max(MIN_H, h + dy)
  if (dir.includes('w')) {
    const nw = Math.max(MIN_W, w - dx)
    x += w - nw
    w = nw
  }
  if (dir.includes('n')) {
    const nh = Math.max(MIN_H, h - dy)
    y += h - nh
    h = nh
  }
  applyRect(activeBox, { x, y, w, h })
}

document.addEventListener('pointermove', e => {
  if (!activeBox || !activeDrag) return
  lastMoveEvt = e
  if (!dragRaf) dragRaf = requestAnimationFrame(applyDragMove)
})

function finishDrag() {
  if (dragRaf) {
    cancelAnimationFrame(dragRaf)
    dragRaf = 0
  }
  if (lastMoveEvt && activeBox && activeDrag) applyDragMove()
  lastMoveEvt = null
  if (!activeBox || !activeDrag) return
  const box = activeBox
  const drag = activeDrag
  const rec = wins.get(box.dataset.winId)
  showSnapPreview(null)
  box.classList.remove('dw-dragging', 'dw-resizing')
  document.body.classList.remove('dw-busy')
  activeBox = null
  activeDrag = null
  if (drag.mode === 'move' && drag.snapZone && rec) {
    rec.restoreRect = { x: Math.round(drag.x), y: Math.round(drag.y), w: Math.round(drag.w), h: Math.round(drag.h) }
    snapWindow(rec.id, drag.snapZone)
    return
  }
  const r = rectOf(box)
  if (rec) saveKindRect(rec.kind, r)
}

document.addEventListener('pointerup', finishDrag)
document.addEventListener('pointercancel', finishDrag)

document.addEventListener('dblclick', e => {
  if (POPOUT) return
  const head = e.target.closest('.is-popup > .pp-head, .is-popup > .drawer-head, .is-popup .run-head')
  if (!head || e.target.closest(INTERACTIVE)) return
  const box = head.closest('.is-popup')
  if (box?.dataset.winId) toggleMaximize(box.dataset.winId)
})

export function relayoutWindows() {
  const updates = []
  let hasTiled = false
  for (const rec of wins.values()) {
    if (!rec.el.isConnected || rec.minimized) continue
    if (rec.snap === 'tile') {
      hasTiled = true
    } else if (rec.snap) {
      const target = snapTargetRect(rec.snap)
      if (target) updates.push([rec.el, target, true])
    } else {
      updates.push([rec.el, rectOf(rec.el), false])
    }
  }
  for (const [el, rect, flush] of updates) applyRect(el, rect, { flush })
  if (hasTiled) arrangeWindows('tile')
}

let resizeRaf = 0
window.addEventListener('resize', () => {
  if (resizeRaf) return
  resizeRaf = requestAnimationFrame(() => {
    resizeRaf = 0
    relayoutWindows()
  })
})

document.addEventListener('click', e => {
  if (tbMenuOpen && !e.target.closest('#taskbar')) {
    tbMenuOpen = false
    renderTaskbar()
  }
})

function popupFeatures(box) {
  const isFloat = box.classList.contains('is-popup')
  const meta = inferMeta(box)
  const r = isFloat ? box.getBoundingClientRect() : defaultRect(box, meta.kind)
  const w = Math.round(Math.max(MIN_W, isFloat ? r.width : r.w))
  const h = Math.round(Math.max(MIN_H, isFloat ? r.height : r.h))
  const chromeY = Math.max(0, (window.outerHeight || innerHeight) - innerHeight)
  const chromeX = Math.max(0, Math.round(((window.outerWidth || innerWidth) - innerWidth) / 2))
  const left = Math.round((window.screenX || 0) + chromeX + (isFloat ? r.left : r.x))
  const top = Math.round((window.screenY || 0) + chromeY + (isFloat ? r.top : r.y))
  return `popup=yes,width=${w},height=${h},left=${left},top=${top},menubar=no,toolbar=no,location=no,status=no,resizable=yes,scrollbars=yes`
}

let channel = null
try {
  channel = new BroadcastChannel('aion-dock')
} catch {}

let onDockBackCb = null
export function onDockBack(fn) {
  onDockBackCb = fn
}

if (channel) {
  channel.addEventListener('message', e => {
    if (e.data?.type === 'dock-back' && !POPOUT && onDockBackCb) {
      onDockBackCb(e.data.popout)
      prunePopouts()
    }
  })
}

export function triggerDockBack() {
  if (!POPOUT) return
  try {
    channel?.postMessage({ type: 'dock-back', popout: POPOUT })
  } catch {}
  try {
    window.opener?.focus()
  } catch {}
  window.close()
}

let popPollTimer = null
function prunePopouts() {
  let changed = false
  for (const [id, p] of popouts) {
    if (!p.win || p.win.closed) {
      popouts.delete(id)
      changed = true
    }
  }
  if (!popouts.size && popPollTimer) {
    clearInterval(popPollTimer)
    popPollTimer = null
  }
  if (changed) renderTaskbar()
}

function trackPopout(entry) {
  const id = `pop${++winSeq}`
  popouts.set(id, { id, ...entry })
  if (!popPollTimer) popPollTimer = setInterval(prunePopouts, 1500)
  renderTaskbar()
  return id
}

function redockLiveDrawer(popId, closeIt = false) {
  const rec = popouts.get(popId)
  if (!rec || (closeIt && rec.onClose?.() === false)) return
  popouts.delete(popId)
  const { win, box, onClose } = rec
  if (box && !closeIt) {
    box.classList.remove('popout-live-box')
    const backBtn = $('[data-act="liveDockBack"]', box)
    if (backBtn) {
      backBtn.dataset.act = 'dockWinMenu'
      backBtn.innerHTML = icon('dockRight')
      backBtn.title = 'Dock to side (hold or hover for options)'
      backBtn.setAttribute('aria-label', 'Dock to side')
    }
    const minBtn = $('[data-act="dockMin"]', box)
    if (minBtn) minBtn.hidden = false
    const stage = $('#win-stage')
    if (stage && !stage.contains(box)) {
      stage.append(document.adoptNode(box))
      setPopup(box, true)
      const wrec = wins.get(box.dataset.winId)
      if (wrec && onClose) wrec.onClose = onClose
    }
  } else if (closeIt) {
    box?.remove()
  }
  if (win && !win.closed) {
    try {
      win.close()
    } catch {}
  }
  prunePopouts()
  renderTaskbar()
}

function copyLook(page) {
  for (const { name, value } of document.documentElement.attributes) {
    if (name.startsWith('data-') || name === 'style') page.documentElement.setAttribute(name, value)
  }
}

addEventListener('themechange', () => {
  for (const { win, isLive } of popouts.values()) if (isLive && !win.closed) copyLook(win.document)
})

function popoutLiveDrawer(box, handlers) {
  const meta = inferMeta(box)
  const onClose = wins.get(box.dataset.winId)?.onClose || ($('#layer')?.contains(box) ? takeLayerCloseHandler() : null)
  const win = window.open('', '_blank', popupFeatures(box))
  if (!win) {
    toast('Pop-up blocked — allow pop-ups for this site', 'bad')
    return false
  }
  const d = win.document
  d.open()
  d.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(meta.title)} · AION</title><link rel="icon" href="${location.origin}/favicon.svg" type="image/svg+xml">${$$('link[rel="stylesheet"]').map(link => `<link rel="stylesheet" href="${esc(link.href)}">`).join('')}</head><body class="popout-mode popout-live"></body></html>`)
  d.close()

  copyLook(d)

  const ov = box.previousElementSibling
  if (ov?.classList.contains('overlay')) ov.remove()
  resetPopup(box)
  box.classList.remove('full')
  box.classList.add('popout-live-box')
  document.body.classList.remove('has-dock', 'dock-floating')

  const minBtn = $('[data-act="dockMin"]', box)
  if (minBtn) minBtn.hidden = true
  const menuBtn = $('[data-act="dockWinMenu"]', box)
  if (menuBtn) {
    menuBtn.dataset.act = 'liveDockBack'
    menuBtn.innerHTML = icon('dockRight')
    menuBtn.title = 'Dock back in main window'
    menuBtn.setAttribute('aria-label', 'Dock back in main window')
  }

  d.body.append(d.adoptNode(box))
  const popId = trackPopout({ win, box, onClose, isLive: true, ...meta })

  d.addEventListener('click', e => {
    const el = e.target.closest('[data-act]')
    if (!el || el.disabled) return
    const act = el.dataset.act
    if (act === 'liveDockBack') {
      e.preventDefault()
      redockLiveDrawer(popId, false)
      window.focus()
      return
    }
    if (act === 'close') {
      e.preventDefault()
      redockLiveDrawer(popId, true)
      return
    }
    const fn = handlers?.[act]
    if (!fn) return
    e.preventDefault()
    Promise.resolve(fn(el, e)).catch(err => console.error(err))
  })

  win.addEventListener('beforeunload', () => {
    if (popouts.has(popId)) redockLiveDrawer(popId, false)
  })
  return true
}

export function popoutDock(box, { state, handlers, closeSource } = {}) {
  if (!box || POPOUT) return false
  const meta = inferMeta(box)
  let params = null

  if (box.id === 'bizpanel' || box.classList.contains('biz-panel')) {
    if (box.dataset.node) params = new URLSearchParams({ popout: 'business', node: box.dataset.node })
  } else if (box.id === 'ppanel' || box.classList.contains('ppanel')) {
    params = box.dataset.project
      ? new URLSearchParams({ popout: 'project', path: box.dataset.project, tab: box.dataset.tab || 'run' })
      : new URLSearchParams({ popout: 'machine' })
  } else if (box.classList.contains('run-drawer') && box.dataset.run) {
    params = new URLSearchParams({ popout: 'run', id: box.dataset.run })
  } else if (box.dataset.show) {
    params = new URLSearchParams({ popout: 'show', id: box.dataset.show })
  } else if (box.dataset.filePath) {
    params = new URLSearchParams({
      popout: 'file',
      path: box.dataset.filePath,
      readonly: box.dataset.fileReadonly || '0',
      title: box.dataset.fileTitle || ''
    })
  }

  if (params) {
    const url = `${location.origin}/?${params.toString()}`
    const win = window.open(url, '_blank', popupFeatures(box))
    if (!win) {
      toast('Pop-up blocked — allow pop-ups for this site', 'bad')
      return false
    }
    const wasFloating = box.classList.contains('is-popup')
    if (wasFloating && !meta.isPanel) {
      closeFloatingWindow(box.dataset.winId, { force: true })
    } else {
      resetPopup(box)
      closeSource?.(box)
    }
    trackPopout({ win, box: null, isLive: false, ...meta })
    return true
  }

  if (box.classList.contains('drawer')) {
    return popoutLiveDrawer(box, handlers)
  }
  return false
}

export function focusPopout(popId) {
  const rec = popouts.get(popId)
  if (!rec) return
  if (!rec.win || rec.win.closed) return prunePopouts()
  try {
    rec.win.focus()
  } catch {}
}

export function closePopout(popId) {
  const rec = popouts.get(popId)
  if (!rec) return
  if (rec.isLive) return redockLiveDrawer(popId, true)
  popouts.delete(popId)
  try {
    rec.win?.close()
  } catch {}
  prunePopouts()
  renderTaskbar()
}

export function toggleTaskbarMenu() {
  tbMenuOpen = !tbMenuOpen
  renderTaskbar()
}

export function toggleShowCanvas() {
  cleanupDetachedWindows()
  const all = [...wins.values()].filter(r => r.el.isConnected && (r.snap !== 'pin' || r.minimized))
  if (!all.length) return
  const visible = all.filter(r => !r.minimized)
  if (visible.length) {
    hiddenBeforeCanvas = new Set(visible.map(r => r.id))
    for (const r of visible) {
      r.minimized = true
      r.el.classList.add('dw-minimized')
    }
    activeWinId = null
  } else {
    const toRestore = hiddenBeforeCanvas?.size
      ? all.filter(r => hiddenBeforeCanvas.has(r.id))
      : all
    hiddenBeforeCanvas = null
    for (const r of (toRestore.length ? toRestore : all)) {
      r.minimized = false
      r.el.classList.remove('dw-minimized')
      r.el.hidden = false
    }
    activeWinId = topVisibleWinId()
  }
  tbMenuOpen = false
  syncActiveClasses()
  renderTaskbar()
}

function formatClock(now = new Date()) {
  return {
    time: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
    date: now.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }),
    full: now.toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
  }
}

let clockTimer = null
function ensureClockTimer() {
  if (POPOUT || clockTimer) return
  clockTimer = setInterval(() => {
    const clock = $('#taskbar .tb-clock')
    if (!clock) return
    const c = formatClock()
    const t = $('.tb-time', clock)
    const d = $('.tb-date', clock)
    if (t && t.textContent !== c.time) t.textContent = c.time
    if (d && d.textContent !== c.date) d.textContent = c.date
    clock.title = c.full
  }, 1000)
}

let isTaskbarHeld = false
let isTaskbarStale = false

if (!POPOUT) {
  const release = () => setTimeout(() => {
    isTaskbarHeld = false
    if (isTaskbarStale) renderTaskbar()
  })
  for (const type of ['pointerdown', 'mousedown']) document.addEventListener(type, ({ target }) => (isTaskbarHeld = Boolean(target.closest?.('#taskbar'))), true)
  for (const type of ['pointerup', 'mouseup', 'pointercancel', 'dragend']) document.addEventListener(type, () => isTaskbarHeld && release(), true)
  addEventListener('blur', () => isTaskbarHeld && release())
}

export function renderTaskbar() {
  if (POPOUT) return
  syncPin()
  const bar = $('#taskbar')
  if (!bar) return
  isTaskbarStale = isTaskbarHeld
  if (isTaskbarHeld) return

  const winList = [...wins.values()].filter(r => r.el.isConnected)
  const popList = [...popouts.values()].filter(p => p.win && !p.win.closed)
  const runList = (runProvider?.(new Set(popList.map(p => p.runId))) || []).filter(r => !winList.some(w => w.el.dataset.run === r.id) && !popList.some(p => p.runId === r.id))

  bar.hidden = false
  document.body.classList.add('has-taskbar')
  if (!winList.length) tbMenuOpen = false

  const winItemsHtml = winList.map(r => {
    const active = r.id === activeWinId && !r.minimized
    const dotHtml = r.accent ? `<span class="tb-dot" style="background:${esc(r.accent)}"></span>` : icon(r.iconName || 'winPopup')
    const tip = r.sub && r.sub !== r.title ? `${r.title} — ${r.sub}` : r.title
    return `<div class="tb-item ${active ? 'active' : ''} ${r.minimized ? 'minimized' : ''}" data-win="${esc(r.id)}">
      <button class="tb-open" data-act="tbFocus" data-id="${esc(r.id)}" title="${esc(tip)}">${dotHtml}<span class="ellipsis">${esc(r.title)}</span>${r.snap === 'max' ? `<span class="tb-tag" title="Maximized">MAX</span>` : ''}</button>
      <button class="tb-x" data-act="tbClose" data-id="${esc(r.id)}" title="Close" aria-label="Close ${esc(r.title)}">${icon('x')}</button>
    </div>`
  }).join('')

  const popItemsHtml = popList.map(p => {
    const dotHtml = p.accent ? `<span class="tb-dot" style="background:${esc(p.accent)}"></span>` : icon(p.iconName || 'external')
    return `<div class="tb-item popout" data-pop="${esc(p.id)}">
      <button class="tb-open" data-act="tbFocusPop" data-id="${esc(p.id)}" title="${esc(p.title)} (Popped out window)">${dotHtml}<span class="ellipsis">${esc(p.title)}</span><span class="tb-ext">${icon('external')}</span></button>
      <button class="tb-x" data-act="tbClosePop" data-id="${esc(p.id)}" title="Close window" aria-label="Close ${esc(p.title)}">${icon('x')}</button>
    </div>`
  }).join('')

  const runItemsHtml = runList.map(r => {
    return `<div class="tb-item ${r.isOpen ? 'active' : 'minimized'} ${r.live ? 'live' : ''} ${r.alert ? `glow ${r.alert}` : ''}">
      <button class="tb-open" data-act="homeRestoreRun" data-id="${esc(r.id)}" title="${esc(r.title)}"><span class="tb-dot" style="background:${esc(r.color)}"></span><span class="ellipsis">${esc(r.name)}</span></button>
      ${r.live ? '' : `<button class="tb-x" data-act="homeDropRun" data-id="${esc(r.id)}" title="Dismiss" aria-label="Dismiss ${esc(r.name)}">${icon('x')}</button>`}
    </div>`
  }).join('')

  const hasVisibleWins = winList.some(r => !r.minimized && r.snap !== 'pin')
  const hasMinWins = winList.some(r => r.minimized)
  const showTools = winList.length > 0

  const toolsHtml = showTools ? `
    <span class="tb-sep"></span>
    <div class="tb-tools">
      <button class="tb-tool ${!hasVisibleWins ? 'on' : ''}" data-act="tbShowCanvas" title="${hasVisibleWins ? 'Show canvas (hide all windows)' : 'Restore windows'}" aria-label="${hasVisibleWins ? 'Show canvas' : 'Restore windows'}">${icon('laptop')}</button>
      ${winList.length >= 2 ? `<button class="tb-tool" data-act="tbArrange" data-mode="tile" title="Tile all windows">${icon('grid')}</button>` : ''}
      <button class="tb-tool ${tbMenuOpen ? 'on' : ''}" data-act="tbMenu" title="Window layouts & actions" aria-label="Window layouts">
        ${icon('layers')}<span class="tb-cnt">${winList.length}</span>
      </button>
    </div>
    ${tbMenuOpen ? `<div class="tb-menu">
      <div class="tb-menu-head">Smart Windows</div>
      <button class="tb-mi" data-act="tbArrange" data-mode="split">${icon('columns')}<span>Split side-by-side</span></button>
      <button class="tb-mi" data-act="tbArrange" data-mode="tile">${icon('grid')}<span>Tile all windows</span></button>
      <button class="tb-mi" data-act="tbArrange" data-mode="cascade">${icon('winCascade')}<span>Cascade windows</span></button>
      ${activeWinId ? `<div class="tb-msep"></div>
      <button class="tb-mi" data-act="tbSnapActive" data-zone="left">${icon('snapLeft')}<span>Snap active left</span></button>
      <button class="tb-mi" data-act="tbSnapActive" data-zone="right">${icon('snapRight')}<span>Snap active right</span></button>
      <button class="tb-mi" data-act="tbSnapActive" data-zone="max">${icon('winMax')}<span>Maximize active</span></button>` : ''}
      <div class="tb-msep"></div>
      ${hasVisibleWins ? `<button class="tb-mi" data-act="tbArrange" data-mode="minimizeAll">${icon('minus')}<span>Minimize all</span></button>` : ''}
      ${hasMinWins ? `<button class="tb-mi" data-act="tbArrange" data-mode="restoreAll">${icon('winRestore')}<span>Restore all</span></button>` : ''}
      <button class="tb-mi danger" data-act="tbArrange" data-mode="closeAll">${icon('x')}<span>Close all windows</span></button>
    </div>` : ''}` : ''

  const c = formatClock()
  const clockHtml = `<div class="tb-clock" title="${esc(c.full)}"><span class="tb-time">${esc(c.time)}</span><span class="tb-date">${esc(c.date)}</span></div>`

  const html = `<div class="tb-pill"><div class="tb-tools">${taskbarStart.map(fn => fn()).join('')}</div><span class="tb-sep"></span><div class="tb-list">${winItemsHtml}${popItemsHtml}${runItemsHtml}</div><div class="tb-right">${toolsHtml}${taskbarEnd.map(fn => fn()).join('')}${clockHtml}</div></div>`
  if (html === shownTaskbar) return
  shownTaskbar = html
  bar.innerHTML = html
  $('.tb-right', bar).before(taskbarStatus)
  ensureClockTimer()
}

if (!POPOUT) queueMicrotask(() => { if ($('#taskbar')) renderTaskbar() })

export function snapActiveWindow(zone) {
  if (!activeWinId) return
  snapWindow(activeWinId, zone)
  tbMenuOpen = false
  renderTaskbar()
}

export function closeTaskbarMenu() {
  if (!tbMenuOpen) return
  tbMenuOpen = false
  renderTaskbar()
}
