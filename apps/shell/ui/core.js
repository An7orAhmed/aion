import { prefs } from './prefs.js'
import { icon } from './icons.js'
import { dockWinBtns, hasFloatingWindows, hasPinnedDock, renderTaskbar, setPopup } from './dockwin.js'

export const $ = (sel, root = document) => root.querySelector(sel)
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]

export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
export const safeHref = u => /^https?:\/\//i.test(String(u || '').trim()) ? String(u).trim() : ''

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'content-type': 'application/json', 'x-aion': '1' },
    body: body ? JSON.stringify(body) : undefined
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), data)
  return data
}

const download = (href, name) => Object.assign(document.createElement('a'), { href, download: name }).click()

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob)
  download(url, name)
  setTimeout(() => URL.revokeObjectURL(url), 10000)
}

export async function saveAs(blob, name, start = '') {
  const res = await fetch(`/api/save-as?${new URLSearchParams({ name, start })}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-aion': '1' }, body: blob })
  const out = await res.json().catch(() => ({}))
  if (out.unavailable) return downloadBlob(blob, name)
  if (!res.ok || out.error) throw new Error(out.error || res.statusText)
  if (out.short) toast(`Saved ${out.short}`)
}

export async function saveUrlAs(url, name, start) {
  const res = await fetch(url)
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText)
  return saveAs(await res.blob(), name, start)
}

export async function saveFileAs(path, start = '') {
  const out = await api('/api/open/save-as', { method: 'POST', body: { path, start } })
  if (out.unavailable) return download(`/api/open/raw?path=${encodeURIComponent(path)}&dl=1`, path.split('/').pop())
  if (out.error) throw new Error(out.error)
  if (out.short) toast(`Saved ${out.short}`)
}

export function fmt(n) {
  if (n == null) return '0'
  const abs = Math.abs(n)
  if (abs >= 1e9) return `${(n / 1e9).toFixed(abs >= 1e10 ? 0 : 1)}B`
  if (abs >= 1e6) return `${(n / 1e6).toFixed(abs >= 1e7 ? 0 : 1)}M`
  if (abs >= 1e3) return `${(n / 1e3).toFixed(abs >= 1e4 ? 0 : 1)}K`
  return String(Math.round(n))
}

export function usd(n) {
  if (n == null) return '–'
  if (n >= 1000) return `$${fmt(n)}`
  if (n >= 100) return `$${Math.round(n)}`
  if (n >= 0.01 || n === 0) return `$${n.toFixed(2)}`
  return `$${n.toFixed(3)}`
}

export const pct = (n, digits = 0) => `${(n * 100).toFixed(digits)}%`

export function bytes(n) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = Number(n) || 0
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${i === 0 ? v : v.toFixed(v >= 100 || i === 1 ? 0 : 1)} ${units[i]}`
}

export function ago(ts) {
  if (!ts) return ''
  const s = (Date.now() - ts) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m ago`
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`
  if (s < 604800) return `${Math.floor(s / 86400)}d ago`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: s > 31536000 ? 'numeric' : undefined })
}

export const shortPath = p => String(p || '').replace(/^\/Users\/[^/]+/, '~')

function layoutToasts(box) {
  const list = [...box.children].filter(t => !t.classList.contains('out'))
  list.forEach((t, i) => t.style.setProperty('--i', list.length - 1 - i))
  box.classList.toggle('stacked', prefs().stack && list.length > 1)
}

function dismiss(el) {
  if (el.classList.contains('out')) return
  el.classList.add('out')
  setTimeout(() => {
    const box = el.parentElement
    el.remove()
    if (box) layoutToasts(box)
  }, 180)
}

const NOTICE_ICONS = { ok: 'check', bad: 'x', warn: 'alert', info: 'bell', ask: 'helpCircle' }
export const noticeKind = kind => Object.hasOwn(NOTICE_ICONS, kind) ? kind : 'ok'
export const noticeIcon = kind => `<span class="notice-icon">${icon(NOTICE_ICONS[noticeKind(kind)])}</span>`

export function toast(text, kind = 'ok', action = null, onSeen = null) {
  const p = prefs()
  const box = $('#toasts')
  const el = document.createElement('div')
  el.className = `toast notice-${noticeKind(kind)}`
  el.setAttribute('role', kind === 'bad' ? 'alert' : 'status')
  el.innerHTML = `${noticeIcon(kind)}<span class="toast-text">${esc(text)}</span>${action ? `<button class="toast-do">${esc(action.label)}</button>` : ''}<button class="toast-x" title="Dismiss" aria-label="Dismiss">${icon('x')}</button>`
  el.querySelector('.toast-x').onclick = () => dismiss(el)
  if (action) el.querySelector('.toast-do').onclick = () => {
    dismiss(el)
    action.fn()
  }
  if (onSeen) for (const type of ['pointerenter', 'focusin']) el.addEventListener(type, onSeen, { once: true })
  box.append(el)
  const live = [...box.children].filter(t => !t.classList.contains('out'))
  live.slice(0, Math.max(0, live.length - p.maxToasts)).forEach(dismiss)
  layoutToasts(box)
  if (!p.autoDismiss) return
  const ms = p.dismissSeconds * 1000 * (['ok', 'info'].includes(kind) ? 1 : 1.6)
  const later = () => setTimeout(() => (box.matches(':hover') ? later() : dismiss(el)), ms)
  later()
}

export async function run(promise, okText) {
  try {
    const out = await promise
    if (okText) toast(okText)
    return out
  } catch (e) {
    toast(e.message, 'bad')
    throw e
  }
}

let closeHandler = null

export function takeLayerCloseHandler() {
  const fn = closeHandler
  closeHandler = null
  return fn
}

export function setLayerCloseHandler(fn) {
  closeHandler = fn || null
}

export function closeLayer() {
  if (closeHandler && closeHandler() === false) return
  closeHandler = null
  $('#layer').innerHTML = ''
  document.body.classList.remove('has-dock', 'dock-floating')
  renderTaskbar()
}

export function drawer(title, body, { sub = '', actions = '', onClose, docked = false, cls = '', newWindow = false, forceDock = false } = {}) {
  const stage = $('#win-stage')
  const openAsWindow = Boolean(stage && (newWindow || (docked && (hasPinnedDock() || (!forceDock && hasFloatingWindows() && !$('#layer .drawer'))))))
  if (openAsWindow) {
    const tmp = document.createElement('div')
    tmp.innerHTML = `<aside class="drawer docked ${cls}" role="dialog" aria-label="${esc(title)}">
      <div class="dock-grip"></div>
      <div class="drawer-head">
        <div class="col" style="flex:1;min-width:0"><div class="t ellipsis">${esc(title)}</div>${sub ? `<div class="small muted ellipsis">${sub}</div>` : ''}</div>
        ${actions}
        ${dockWinBtns()}
      </div>
      <div class="drawer-body">${body}</div>
    </aside>`
    const d = tmp.firstElementChild
    stage.append(d)
    setPopup(d, true, { onClose })
    return d
  }
  closeHandler = onClose || null
  document.body.classList.remove('dock-floating')
  document.body.classList.toggle('has-dock', docked)
  $('#layer').innerHTML = `
    ${docked ? '' : '<div class="overlay" data-act="close"></div>'}
    <aside class="drawer ${docked ? 'docked' : ''} ${cls}" role="dialog" aria-label="${esc(title)}">
      ${docked ? '<div class="dock-grip"></div>' : ''}
      <div class="drawer-head">
        <div class="col" style="flex:1;min-width:0"><div class="t ellipsis">${esc(title)}</div>${sub ? `<div class="small muted ellipsis">${sub}</div>` : ''}</div>
        ${actions}
        ${dockWinBtns()}
      </div>
      <div class="drawer-body">${body}</div>
    </aside>`
  return $('#layer .drawer')
}

export function modal(title, body, footer) {
  closeHandler = null
  document.body.classList.remove('has-dock', 'dock-floating')
  $('#layer').innerHTML = `
    <div class="overlay" data-act="close"></div>
    <div class="modal" role="dialog" aria-label="${esc(title)}">
      <h2>${esc(title)}</h2>
      ${body}
      <div class="actions"><button class="btn" data-act="close">Cancel</button>${footer}</div>
    </div>`
  return $('#layer .modal')
}

export function confirmBox(title, text, okLabel = 'Delete') {
  return new Promise(resolve => {
    const m = modal(title, `<p class="muted" style="margin:0">${esc(text)}</p>`, `<button class="btn primary" id="ok">${esc(okLabel)}</button>`)
    $('#ok', m).onclick = () => {
      closeHandler = null
      closeLayer()
      resolve(true)
    }
    closeHandler = () => {
      resolve(false)
    }
  })
}

export const loading = () => '<div class="loading"><div class="spin"></div></div>'

export const empty = (ic, text) => `<div class="empty">${icon(ic)}<div>${esc(text)}</div></div>`

export function debounce(fn, ms = 150) {
  let t
  return (...args) => {
    clearTimeout(t)
    t = setTimeout(() => fn(...args), ms)
  }
}

export function tip(html, e) {
  const t = $('#tip')
  if (!html) {
    t.style.display = 'none'
    return
  }
  t.innerHTML = html
  t.style.display = 'block'
  const r = t.getBoundingClientRect()
  const x = Math.min(e.clientX + 14, innerWidth - r.width - 8)
  const y = e.clientY + r.height + 20 > innerHeight ? e.clientY - r.height - 12 : e.clientY + 14
  t.style.left = `${x}px`
  t.style.top = `${y}px`
}

const DOCK_KEY = 'hub.dockw'
try {
  const saved = Number(localStorage.getItem(DOCK_KEY))
  if (saved) document.documentElement.style.setProperty('--dock-w', `${saved}px`)
} catch {}

document.addEventListener('pointerdown', event => {
  const grip = event.target.closest('.dock-grip')
  if (!grip) return
  event.preventDefault()
  grip.setPointerCapture(event.pointerId)
  document.body.classList.add('dock-resizing')
  const move = e => document.documentElement.style.setProperty('--dock-w', `${Math.round(Math.max(320, Math.min(innerWidth * 0.9, innerWidth - e.clientX)))}px`)
  const stop = () => {
    grip.removeEventListener('pointermove', move)
    grip.removeEventListener('pointerup', stop)
    grip.removeEventListener('pointercancel', stop)
    document.body.classList.remove('dock-resizing')
    try {
      localStorage.setItem(DOCK_KEY, String(parseInt(document.documentElement.style.getPropertyValue('--dock-w')) || ''))
    } catch {}
  }
  grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', stop)
  grip.addEventListener('pointercancel', stop)
})
