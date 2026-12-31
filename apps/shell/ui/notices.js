import { $, esc, ago, noticeIcon, noticeKind, toast } from './core.js'
import { icon } from './icons.js'
import { on, openers } from './shared.js'
import { subscribe } from './live.js'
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

const isPending = ({ kind }) => kind === 'ask'

export function dropNotices(matches) {
  const list = load()
  const kept = list.filter(n => !matches(n))
  if (kept.length < list.length) save(kept)
}

const dropSeen = matches => dropNotices(n => !isPending(n) && matches(n))
export const seeNotice = key => dropSeen(n => n.key === key)

export function noticeToast(notice, text, kind) {
  addNotice(notice)
  toast(text, kind, null, () => seeNotice(notice.key))
}

export function openTarget({ type, id }) {
  if (openers[type]) return openers[type].dock({ id })
  if (type === 'proc') location.hash = '#/home'
}

const unreadCount = () => load().filter(n => !n.isRead).length

function noticeHtml(n) {
  return `<div class="nt-item ${n.isRead ? '' : 'unread'} notice-${noticeKind(n.kind)}">
    <button class="nt-open" data-act="noticeOpen" data-key="${esc(n.key)}">
      ${noticeIcon(n.kind)}
      <span class="nt-text"><b class="ellipsis">${esc(n.title)}</b><span class="ellipsis">${esc(n.body)}</span></span>
      <time>${ago(n.at)}</time>
    </button>
    ${isPending(n) ? '' : `<div class="nt-acts">
      <button class="tb-x" data-act="noticeClear" data-key="${esc(n.key)}" title="Clear" aria-label="Clear">${icon('x')}</button>
    </div>`}
  </div>`
}

function paint() {
  panel.hidden = !isOpen
  if (!isOpen) return
  const list = load()
  const scroll = $('.nt-list', panel)?.scrollTop || 0
  panel.innerHTML = `<div class="nt-head"><b>Notifications</b>
      <button class="btn sm icon" data-act="noticeClearAll" title="Clear all" aria-label="Clear all" ${list.every(isPending) ? 'disabled' : ''}>${icon('trash')}</button>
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
  if (!open) dropSeen(n => n.isRead)
  paint()
  markTaskbarButton('notices', open)
}

function readUnder({ target }) {
  const item = target.closest('.nt-item.unread:not(.notice-ask)')
  if (!item) return
  const { key } = $('.nt-open', item).dataset
  item.classList.remove('unread')
  localStorage.setItem(KEY, JSON.stringify(load().map(n => n.key === key ? { ...n, isRead: true } : n)))
  renderTaskbar()
}

if (!POPOUT) {
  dropSeen(n => n.isRead)
  subscribe('seen', ({ id }) => dropSeen(n => n.target?.id === id))
  for (const type of ['run.delete', 'proc.delete']) subscribe(type, ({ id }) => dropNotices(n => n.target?.id === id))
  panel.addEventListener('pointerover', readUnder)
  panel.addEventListener('focusin', readUnder)
  addTaskbarEnd(() => {
    const count = unreadCount()
    return `<button class="tb-tool nt-bell ${isOpen ? 'on' : ''}" data-act="notices" title="Notifications" aria-label="Notifications${count ? `, ${count} unread` : ''}" aria-expanded="${isOpen}">${icon('bell')}${count ? `<span class="nt-badge">${count}</span>` : ''}</button>`
  })
  on('notices', () => setOpen(!isOpen))
  on('noticeOpen', el => {
    const notice = load().find(n => n.key === el.dataset.key)
    if (!notice) return
    setOpen(false)
    seeNotice(notice.key)
    return openTarget(notice.target || {})
  })
  on('noticeClear', el => seeNotice(el.dataset.key))
  on('noticeClearAll', () => dropSeen(() => true))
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
