import { $, api, esc } from './core.js'
import { subscribe } from './live.js'
import { POPOUT } from './dockwin.js'

const CHECK_MS = 5 * 60 * 1000
const MIN_GAP_MS = 5000
const sources = new Map()
const fetched = new Map()
let links = []
let checkedAt = 0

const attrs = ({ tone, title }) => `data-tone="${tone}" title="${esc(title)}" aria-label="${esc(title)}"`
export const badgeHtml = badge => badge ? `<i class="count-badge" role="img" ${attrs(badge)}>${esc(badge.text)}</i>` : ''

export function paintBadge(host, badge) {
  const old = $('.count-badge', host)
  const html = badgeHtml(badge)
  if ((old?.outerHTML || '') === html) return
  old?.remove()
  host.insertAdjacentHTML('beforeend', html)
}

const badgeOf = id => sources.has(id) ? sources.get(id)() : fetched.get(id)
export const navBadgeHtml = id => badgeHtml(badgeOf(id))

export function paintNavBadge(id) {
  const link = document.getElementById(`nav-${id}`)
  if (link) paintBadge(link, badgeOf(id))
}

export function addNavBadge(id, read, events = []) {
  sources.set(id, read)
  for (const event of events) subscribe(event, () => paintNavBadge(id))
  paintNavBadge(id)
}

export function setNavBadge(id, badge) {
  fetched.set(id, badge)
  paintNavBadge(id)
}

export function checkNavBadges(visible = links) {
  links = visible
  if (POPOUT || document.hidden || Date.now() - checkedAt < MIN_GAP_MS) return
  checkedAt = Date.now()
  for (const { id, badge } of links) if (badge) api(badge).then(({ badge: next }) => setNavBadge(id, next)).catch(() => {})
}

setInterval(() => checkNavBadges(), CHECK_MS)
document.addEventListener('visibilitychange', () => checkNavBadges())
