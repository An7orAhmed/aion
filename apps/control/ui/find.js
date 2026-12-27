import { $, $$ } from '../../shell/ui/core.js'

const WANTED = 'button, a[href], input, select, textarea, [role="switch"], [role="button"], [role="tab"], [data-act]'
const HIDDEN = '.ctl-ask, .chathead, .run-panel, .run-asks, [inert], [hidden]'
const PRIVATE = /password|secret|token|api.?key/i
const ROW = '.set-row, .card, .drawer, .ppanel, li, tr'
const MOST = 120
const MOST_TEXT = 4000
const refs = new Map()
const ids = new WeakMap()
let count = 0

const plain = text => String(text || '').replace(/\s+/g, ' ').trim()
const isApproval = el => Boolean($('[data-act="approve"]', el.closest('.modal, .toast') || document.createElement('i')))
const isShown = el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getClientRects().length > 0

export function labelOf(el) {
  const own = el.getAttribute('aria-label') || el.dataset.tip || (['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName) ? '' : el.innerText) || el.title
  if (plain(own)) return plain(own).slice(0, 80)
  const named = el.labels?.[0]?.innerText || $('.set-label', el.closest('.set-row') || document.createElement('i'))?.innerText || el.placeholder || el.name || el.id
  return plain(named).slice(0, 80)
}
const isPrivate = el => el.type === 'password' || PRIVATE.test(`${el.name} ${el.id} ${el.placeholder} ${el.getAttribute('aria-label')}`)

const kindOf = el => el.tagName === 'A' ? 'link' : el.tagName === 'SELECT' ? 'choice' : el.tagName === 'TEXTAREA' ? 'text' : el.tagName === 'INPUT' ? ({ checkbox: 'switch', radio: 'switch', range: 'number', number: 'number', color: 'color', file: 'file' }[el.type] || 'text') : el.getAttribute('role') === 'switch' ? 'switch' : 'button'

function idOf(el) {
  if (!ids.has(el)) {
    ids.set(el, `c${++count}`)
    refs.set(ids.get(el), new WeakRef(el))
  }
  return ids.get(el)
}

function stateOf(el, kind) {
  if (kind === 'switch') return { on: el.checked ?? el.getAttribute('aria-checked') === 'true' }
  if (kind === 'choice') return { value: plain(el.selectedOptions[0]?.text), options: [...el.options].slice(0, 30).map(({ text }) => plain(text)) }
  if (kind === 'text' || kind === 'number') return el.value ? { value: el.value.slice(0, 200) } : {}
  return el.classList.contains('on') ? { on: true } : {}
}

const usable = () => $$(WANTED).filter(el => !el.disabled && !el.closest(HIDDEN) && !isPrivate(el) && isShown(el) && !isApproval(el))

function describe(el) {
  const kind = kindOf(el)
  const label = labelOf(el)
  const near = plain(el.closest(ROW)?.innerText).slice(0, 60)
  return { id: idOf(el), kind, label, ...stateOf(el, kind), ...(near && !label.startsWith(near) && !near.startsWith(label) ? { near } : {}) }
}

export const pageNow = () => ({ page: location.hash.replace(/^#\/?/, '') || 'home', title: document.title.replace(/ · AION$/, '') })

export function look({ find, text }) {
  const wanted = plain(find).toLowerCase()
  const all = usable().map(describe).filter(({ label }) => label)
  const having = key => all.filter(item => item[key]?.toLowerCase().includes(wanted))
  const named = having('label')
  const controls = !wanted ? all : named.length ? named : having('near')
  const windows = $$('#layer .drawer, #layer .modal, #win-stage > *, #ppanel').filter(isShown).map(el => plain($('h2, h3, b', el)?.innerText).slice(0, 80)).filter(Boolean)
  return {
    ...pageNow(), windows, controls: controls.slice(0, MOST),
    ...(controls.length > MOST ? { more: `${controls.length - MOST} more, use find` } : {}),
    ...(text ? { text: [$('#main'), ...$$('#ppanel, #layer .drawer, #win-stage > *')].filter(el => el && isShown(el) && !$('.run-panel', el)).map(el => el.innerText).join('\n').replace(/\n{2,}/g, '\n').slice(0, MOST_TEXT) } : {})
  }
}

export function pick(target) {
  const byId = refs.get(target)?.deref()
  if (byId) {
    if (byId.isConnected && usable().includes(byId)) return byId
    throw new Error('This is not on the screen now, look again')
  }
  if (/^c\d+$/.test(target)) throw new Error('This is not on the screen now, look again')
  const wanted = plain(target).toLowerCase()
  const same = usable().filter(el => labelOf(el).toLowerCase() === wanted)
  if (same.length === 1) return same[0]
  if (same.length) throw new Error(`${same.length} things are called "${target}", use the id: ${same.slice(0, 8).map(el => JSON.stringify(describe(el))).join(' ')}`)
  throw new Error(`Nothing on this page is called "${target}", look first`)
}

export const factsOf = el => ({ tag: el.tagName.toLowerCase(), act: el.dataset.act || '', label: labelOf(el), href: el.getAttribute('href') || '', classes: el.className, kind: kindOf(el), isConfirm: Boolean(el.closest('.modal .actions')) && el.dataset.act !== 'close' })
