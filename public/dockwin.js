import { $, $$, esc, toast, closeLayer } from './core.js'
import { icon } from './icons.js'

const RECT_KEY = 'hub.popup.rect'
const MIN_W = 340
const MIN_H = 260
const MARGIN = 12
const DIRS = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
const INTERACTIVE = 'button, a, input, select, textarea, .btn, .chip, .pp-copy, .dw-rh'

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
export const isPopoutMode = () => Boolean(POPOUT)

export function dockWinBtns({ sm = false, popout = true, closeAct = 'close', closeTitle = 'Close', extra = '' } = {}) {
  const inner = POPOUT
    ? `<button class="dw-btn" data-act="dockBack" title="Dock back in main window" aria-label="Dock back in main window">${icon('dockRight')}</button>${extra}<button class="dw-btn dw-close" data-act="${esc(closeAct)}" title="${esc(closeTitle)}" aria-label="${esc(closeTitle)}">${icon('x')}</button>`
    : `<button class="dw-btn" data-act="dockPopup" title="Float as window" aria-label="Float as window">${icon('winPopup')}</button>${
        popout ? `<button class="dw-btn" data-act="dockPopout" title="Pop out to new window" aria-label="Pop out to new window">${icon('external')}</button>` : ''
      }${extra}<button class="dw-btn dw-close" data-act="${esc(closeAct)}" title="${esc(closeTitle)}" aria-label="${esc(closeTitle)}">${icon('x')}</button>`
  return `<div class="dw-capsule${sm ? ' sm' : ''}">${inner}</div>`
}

function readRect() {
  try {
    const r = JSON.parse(localStorage.getItem(RECT_KEY) || 'null')
    if (r && Number.isFinite(r.w) && Number.isFinite(r.h)) return r
  } catch {}
  return null
}

function saveRect(rect) {
  try {
    localStorage.setItem(RECT_KEY, JSON.stringify(rect))
  } catch {}
}

function clampRect(r) {
  const maxW = Math.max(MIN_W, innerWidth - MARGIN * 2)
  const maxH = Math.max(MIN_H, innerHeight - MARGIN * 2)
  const w = Math.round(Math.min(maxW, Math.max(MIN_W, r.w)))
  const h = Math.round(Math.min(maxH, Math.max(MIN_H, r.h)))
  const x = Math.round(Math.min(Math.max(MARGIN, innerWidth - 80), Math.max(MARGIN - w + 80, r.x)))
  const y = Math.round(Math.min(Math.max(MARGIN, innerHeight - 56), Math.max(MARGIN, r.y)))
  return { x, y, w, h }
}

function defaultRect(el) {
  const saved = readRect()
  if (saved) return clampRect(saved)
  const cur = el.getBoundingClientRect()
  const w = Math.min(720, Math.max(520, Math.round(cur.width || 620)), innerWidth - MARGIN * 2)
  const h = Math.min(680, Math.max(460, Math.round(innerHeight * 0.82)), innerHeight - MARGIN * 2)
  return clampRect({ x: Math.round((innerWidth - w) / 2), y: Math.round((innerHeight - h) / 2), w, h })
}

function applyRect(el, rect) {
  const r = clampRect(rect)
  el.style.left = `${r.x}px`
  el.style.top = `${r.y}px`
  el.style.width = `${r.w}px`
  el.style.height = `${r.h}px`
  return r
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
    document.body.classList.toggle('dock-floating', on)
    const ov = el.previousElementSibling
    if (ov?.classList.contains('overlay')) ov.hidden = on
  }
}

export function syncPopupBtns(el) {
  if (!el) return
  const on = el.classList.contains('is-popup')
  el.querySelectorAll('[data-act="dockPopup"]').forEach(b => {
    b.innerHTML = icon(on ? 'dockRight' : 'winPopup')
    b.title = on ? 'Dock to side' : 'Float as window'
    b.setAttribute('aria-label', b.title)
    b.classList.toggle('on', on)
  })
}

export function resetPopup(el) {
  if (!el) return
  el.classList.remove('is-popup')
  el.style.left = ''
  el.style.top = ''
  el.style.width = ''
  el.style.height = ''
  syncHost(el, false)
  syncPopupBtns(el)
}

export function setPopup(el, on) {
  if (!el || POPOUT) return
  if (on) {
    if (el.classList.contains('full')) {
      el.classList.remove('full')
      el.dispatchEvent(new CustomEvent('fullchange'))
    }
    el.classList.add('is-popup')
    ensureHandles(el)
    applyRect(el, defaultRect(el))
    syncHost(el, true)
  } else {
    resetPopup(el)
  }
  syncPopupBtns(el)
  el.dispatchEvent(new CustomEvent('popupchange', { detail: { popup: on } }))
}

export function ensurePopupHandles(el) {
  if (el?.classList.contains('is-popup')) {
    ensureHandles(el)
    syncPopupBtns(el)
  }
}

let activeBox = null
let activeDrag = null

function startDrag(e, box) {
  e.preventDefault()
  const rect = box.getBoundingClientRect()
  activeBox = box
  activeDrag = { mode: 'move', sx: e.clientX, sy: e.clientY, x: rect.left, y: rect.top, w: rect.width, h: rect.height }
  box.classList.add('dw-dragging')
  document.body.classList.add('dw-busy')
}

function startResize(e, box, dir) {
  e.preventDefault()
  const rect = box.getBoundingClientRect()
  activeBox = box
  activeDrag = { mode: 'resize', dir, sx: e.clientX, sy: e.clientY, x: rect.left, y: rect.top, w: rect.width, h: rect.height }
  box.classList.add('dw-resizing')
  document.body.classList.add('dw-busy')
}

document.addEventListener('pointerdown', e => {
  if (e.button !== 0 || POPOUT) return
  const rh = e.target.closest('.dw-rh')
  if (rh) {
    const box = rh.closest('.is-popup')
    if (box) return startResize(e, box, rh.dataset.dir)
  }
  const head = e.target.closest('.is-popup > .pp-head, .is-popup > .drawer-head, .is-popup .run-head')
  if (!head || e.target.closest(INTERACTIVE)) return
  const box = head.closest('.is-popup')
  if (box) startDrag(e, box)
})

document.addEventListener('pointermove', e => {
  if (!activeBox || !activeDrag) return
  const dx = e.clientX - activeDrag.sx
  const dy = e.clientY - activeDrag.sy
  if (activeDrag.mode === 'move') {
    applyRect(activeBox, { x: activeDrag.x + dx, y: activeDrag.y + dy, w: activeDrag.w, h: activeDrag.h })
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
})

function finishDrag() {
  if (!activeBox || !activeDrag) return
  const r = activeBox.getBoundingClientRect()
  saveRect({ x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) })
  activeBox.classList.remove('dw-dragging', 'dw-resizing')
  document.body.classList.remove('dw-busy')
  activeBox = null
  activeDrag = null
}

document.addEventListener('pointerup', finishDrag)
document.addEventListener('pointercancel', finishDrag)

document.addEventListener('dblclick', e => {
  if (POPOUT) return
  const head = e.target.closest('.is-popup > .pp-head, .is-popup > .drawer-head, .is-popup .run-head')
  if (!head || e.target.closest(INTERACTIVE)) return
  const box = head.closest('.is-popup')
  if (!box) return
  const fullBtn = $('[data-act="fullscreen"], [data-act="bizPanelFull"]', box)
  if (fullBtn) fullBtn.click()
  else setPopup(box, false)
})

window.addEventListener('resize', () => {
  $$('.is-popup').forEach(box => {
    const r = box.getBoundingClientRect()
    applyRect(box, { x: r.left, y: r.top, w: r.width, h: r.height })
  })
})

function popupFeatures(box) {
  const isFloat = box.classList.contains('is-popup')
  const r = isFloat ? box.getBoundingClientRect() : defaultRect(box)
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
  channel = new BroadcastChannel('agent-hub-dock')
} catch {}

let onDockBackCb = null
export function onDockBack(fn) {
  onDockBackCb = fn
}

if (channel) {
  channel.addEventListener('message', e => {
    if (e.data?.type === 'dock-back' && !POPOUT && onDockBackCb) {
      onDockBackCb(e.data.popout)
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

let livePopWin = null
let livePopBox = null

function redockLiveDrawer(closeIt = false) {
  const win = livePopWin
  const box = livePopBox
  livePopWin = null
  livePopBox = null
  if (box && !closeIt) {
    box.classList.remove('popout-live-box')
    const backBtn = $('[data-act="liveDockBack"]', box)
    if (backBtn) {
      backBtn.dataset.act = 'dockPopout'
      backBtn.innerHTML = icon('external')
      backBtn.title = 'Pop out to new window'
      backBtn.setAttribute('aria-label', 'Pop out to new window')
    }
    const popBtn = $('[data-act="dockPopup"]', box)
    if (popBtn) popBtn.hidden = false
    const layer = $('#layer')
    if (layer && !layer.contains(box)) {
      layer.append(box)
      const ov = $('.overlay', layer)
      if (ov) ov.hidden = false
      if (box.classList.contains('docked')) document.body.classList.add('has-dock')
    }
  } else if (closeIt) {
    closeLayer()
  }
  if (win && !win.closed) {
    try {
      win.close()
    } catch {}
  }
}

function popoutLiveDrawer(box, handlers) {
  if (livePopWin && !livePopWin.closed) redockLiveDrawer(false)
  const win = window.open('', '_blank', popupFeatures(box))
  if (!win) {
    toast('Pop-up blocked — allow pop-ups for this site', 'bad')
    return false
  }
  const title = $('.drawer-head .t', box)?.textContent?.trim() || 'Agent Hub'
  const root = document.documentElement
  const d = win.document
  d.open()
  d.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} · Agent Hub</title><link rel="icon" href="${location.origin}/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="${location.origin}/app.css"></head><body class="popout-mode popout-live"></body></html>`)
  d.close()

  for (const attr of root.attributes) {
    if (attr.name.startsWith('data-') || attr.name === 'style') d.documentElement.setAttribute(attr.name, attr.value)
  }

  resetPopup(box)
  box.classList.remove('full')
  box.classList.add('popout-live-box')
  const ov = box.previousElementSibling
  if (ov?.classList.contains('overlay')) ov.hidden = true
  document.body.classList.remove('has-dock', 'dock-floating')

  const popBtn = $('[data-act="dockPopup"]', box)
  if (popBtn) popBtn.hidden = true
  const outBtn = $('[data-act="dockPopout"]', box)
  if (outBtn) {
    outBtn.dataset.act = 'liveDockBack'
    outBtn.innerHTML = icon('dockRight')
    outBtn.title = 'Dock back in main window'
    outBtn.setAttribute('aria-label', 'Dock back in main window')
  }

  d.body.append(d.adoptNode(box))
  livePopWin = win
  livePopBox = box

  d.addEventListener('click', e => {
    const el = e.target.closest('[data-act]')
    if (!el || el.disabled) return
    const act = el.dataset.act
    if (act === 'liveDockBack') {
      e.preventDefault()
      redockLiveDrawer(false)
      window.focus()
      return
    }
    if (act === 'close') {
      e.preventDefault()
      redockLiveDrawer(true)
      return
    }
    const fn = handlers?.[act]
    if (!fn) return
    e.preventDefault()
    Promise.resolve(fn(el, e)).catch(err => console.error(err))
  })

  win.addEventListener('beforeunload', () => {
    if (livePopWin === win) redockLiveDrawer(false)
  })
  return true
}

export function popoutDock(box, { state, handlers, closeSource } = {}) {
  if (!box || POPOUT) return false
  let params = null

  if (box.id === 'ppanel') {
    params = box.dataset.project
      ? new URLSearchParams({ popout: 'project', path: box.dataset.project, tab: state?.ui?.panelTab || 'run' })
      : new URLSearchParams({ popout: 'machine' })
  } else if (box.id === 'bizpanel' && box.dataset.node) {
    params = new URLSearchParams({ popout: 'business', node: box.dataset.node })
  } else if (box.classList.contains('run-drawer') && box.dataset.run) {
    params = new URLSearchParams({ popout: 'run', id: box.dataset.run })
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
    resetPopup(box)
    closeSource?.(box)
    return true
  }

  if (box.classList.contains('drawer')) {
    return popoutLiveDrawer(box, handlers)
  }
  return false
}
