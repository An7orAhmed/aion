import { $, esc, ago } from './core.js'
import { icon } from './icons.js'
import { on, openers } from './shared.js'
import { POPOUT, addTaskbarEnd, markTaskbarButton, renderTaskbar } from './dockwin.js'

const KEY = 'hub.notices'
const SEEN_KEY = 'hub.notices.seen'
const MAX_NOTICES = 50
const AGE_MS = 30000

const panel = $('#notices')
let isOpen = false

function load() {
  try {
    return JSON.parse(localStorage.getItem(KEY) || '[]')
  } catch {
    return []
  }
}

function save(list) {
  localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX_NOTICES)))
  refresh()
}

export const seenAt = () => Number(localStorage.getItem(SEEN_KEY)) || 0
export const markSeen = () => localStorage.setItem(SEEN_KEY, Date.now())

export function addNotice(notice) {
  const list = load()
  if (list.some(n => n.key === notice.key)) return
  save([{ at: Date.now(), isRead: false, ...notice }, ...list].sort((a, b) => b.at - a.at))
}

export function openTarget({ type, id }) {
  if (openers[type]) return openers[type].dock({ id })
  if (type === 'proc') location.hash = '#/home'
}

const setRead = matches => save(load().map(n => matches(n) ? { ...n, isRead: true } : n))
const unreadCount = () => load().filter(n => !n.isRead).length

function noticeHtml(n) {
  return `<div class="nt-item ${n.isRead ? '' : 'unread'} ${esc(n.kind)}">
    <button class="nt-open" data-act="noticeOpen" data-key="${esc(n.key)}">
      <span class="nt-icon">${icon(n.icon)}</span>
      <span class="nt-text"><b class="ellipsis">${esc(n.title)}</b><span class="ellipsis">${esc(n.body)}</span></span>
      <time>${ago(n.at)}</time>
    </button>
    <div class="nt-acts">
      ${n.isRead ? '' : `<button class="tb-x" data-act="noticeRead" data-key="${esc(n.key)}" title="Mark as read" aria-label="Mark as read">${icon('check')}</button>`}
      <button class="tb-x" data-act="noticeClear" data-key="${esc(n.key)}" title="Clear" aria-label="Clear">${icon('x')}</button>
    </div>
  </div>`
}

function paint() {
  panel.hidden = !isOpen
  if (!isOpen) return
  const list = load()
  const scroll = $('.nt-list', panel)?.scrollTop || 0
  panel.innerHTML = `<div class="nt-head"><b>Notifications</b>
      <button class="btn sm icon" data-act="noticeReadAll" title="Mark all as read" aria-label="Mark all as read" ${unreadCount() ? '' : 'disabled'}>${icon('check')}</button>
      <button class="btn sm icon" data-act="noticeClearAll" title="Clear all" aria-label="Clear all" ${list.length ? '' : 'disabled'}>${icon('trash')}</button>
    </div>
    <div class="nt-list">${list.map(noticeHtml).join('') || `<div class="nt-empty">${icon('bell')}All caught up</div>`}</div>`
  $('.nt-list', panel).scrollTop = scroll
}

function refresh() {
  paint()
  renderTaskbar()
}

function setOpen(open) {
  if (open === isOpen) return
  isOpen = open
  paint()
  markTaskbarButton('notices', open)
}

if (!POPOUT) {
  addTaskbarEnd(() => {
    const count = unreadCount()
    return `<button class="tb-tool nt-bell ${isOpen ? 'on' : ''}" data-act="notices" title="Notifications" aria-label="Notifications${count ? `, ${count} unread` : ''}" aria-expanded="${isOpen}">${icon('bell')}${count ? `<span class="nt-badge">${count}</span>` : ''}</button>`
  })
  on('notices', () => setOpen(!isOpen))
  on('noticeOpen', el => {
    const notice = load().find(n => n.key === el.dataset.key)
    if (!notice) return
    isOpen = false
    setRead(n => n.key === notice.key)
    return openTarget(notice.target || {})
  })
  on('noticeRead', el => setRead(n => n.key === el.dataset.key))
  on('noticeReadAll', () => setRead(() => true))
  on('noticeClear', el => save(load().filter(n => n.key !== el.dataset.key)))
  on('noticeClearAll', () => save([]))
  document.addEventListener('pointerdown', event => {
    if (isOpen && !event.target.closest('#notices, [data-act="notices"]')) setOpen(false)
  }, true)
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !isOpen) return
    event.stopPropagation()
    setOpen(false)
  }, true)
  addEventListener('storage', event => event.key === KEY && refresh())
  setInterval(() => isOpen && paint(), AGE_MS)
}
