import { addApp } from '../../shell/ui/appcenter.js'
import { $, api, ago, confirmBox, drawer, esc, toast } from '../../shell/ui/core.js'
import { POPOUT, closeFloatingWindow, findWindowByKey, focusWindowByKey, isWindowOpen, resizeWindow, updateWindowMeta } from '../../shell/ui/dockwin.js'
import { icon } from '../../shell/ui/icons.js'
import { subscribe } from '../../shell/ui/live.js'
import { on, openers } from '../../shell/ui/shared.js'

const HEAD_HEIGHT = 50
const LIST_KEY = 'shows'
const FRESH_MS = 10 * 60 * 1000
const own = new BroadcastChannel('aion.presenter')
const outside = new Set()
const isOwnWindow = POPOUT?.kind === 'show'
const keyOf = id => `show:${id}`

export const views = {}

function drawView(host, show) {
  const { id, version, view } = show
  const draw = views[view]
  host.innerHTML = draw ? '' : `<div class="show-none">${icon('eye')}</div>`
  draw?.(host, show)
  api('/api/presenter/hear', { method: 'POST', body: { id, version, ready: Boolean(draw), ...(draw ? {} : { error: `No view ${view}` }) } }).catch(problem => toast(problem.message, 'bad'))
}

const theme = () => getComputedStyle(document.documentElement).colorScheme === 'light' ? 'light' : 'dark'

const frames = () => [...document.querySelectorAll('.show-frame')]
const frameOf = id => frames().find(({ dataset }) => dataset.id === id)

function load(frame, { id, version, title }) {
  Object.assign(frame.dataset, { id, version })
  frame.title = title
  frame.src = `/api/presenter/page?id=${id}&theme=${theme()}&v=${version}`
}

const sendTheme = frame => frame.contentWindow.postMessage({ aionTheme: theme() }, '*')
addEventListener('themechange', () => frames().forEach(sendTheme))

async function sendMedia(frame, names) {
  const { id, version } = frame.dataset
  for (const name of names) {
    const res = await fetch(`/api/presenter/media?id=${id}&name=${name}`)
    if (!res.ok) continue
    const blob = await res.blob()
    if (!frame.isConnected || frame.dataset.version !== version) return
    frame.contentWindow.postMessage({ aionMedia: { name, blob } }, '*')
  }
}

const allMedia = async frame => {
  const { media } = await api(`/api/presenter/meta?id=${encodeURIComponent(frame.dataset.id)}`)
  await sendMedia(frame, media)
}

const makeFrame = () => {
  const frame = document.createElement('iframe')
  frame.className = 'show-frame'
  frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-modals allow-downloads allow-pointer-lock')
  return frame
}

function open(show) {
  const old = findWindowByKey(keyOf(show.id))
  if (old) {
    if (show.view) {
      api('/api/presenter/hear', { method: 'POST', body: { id: show.id, version: show.version, ready: true } }).catch(problem => toast(problem.message, 'bad'))
      return focusWindowByKey(keyOf(show.id))
    }
    load($('.show-frame', old.el), show)
    $('.drawer-head .t', old.el).textContent = show.title
    updateWindowMeta(old.el)
    return focusWindowByKey(keyOf(show.id))
  }
  const box = drawer(show.title, '', { cls: 'show-drawer', newWindow: true, actions: show.view ? '' : `<button class="btn icon sm" data-act="showReload" title="Reload" aria-label="Reload">${icon('refresh')}</button>` })
  box.dataset.show = show.id
  if (show.view) drawView($('.drawer-body', box), show)
  else {
    const frame = makeFrame()
    $('.drawer-body', box).append(frame)
    load(frame, show)
  }
  updateWindowMeta(box)
  resizeWindow(box, Math.min(show.width, innerWidth - 40), Math.min(show.height + HEAD_HEIGHT, innerHeight - 80))
}

const rowHtml = ({ id, title, at }) => `<div class="show-row"><button class="show-item" data-act="showOpen" data-id="${esc(id)}">${icon('eye')}<span class="ellipsis">${esc(title)}</span><span class="small muted">${ago(at)}</span></button><button class="btn icon sm" data-act="showDelete" data-id="${esc(id)}" data-title="${esc(title)}" title="Delete" aria-label="Delete ${esc(title)}">${icon('trash')}</button></div>`
const listHtml = async () => (await api('/api/presenter')).map(rowHtml).join('') || `<div class="show-none">${icon('eye')}</div>`

async function refreshList() {
  if (!findWindowByKey(LIST_KEY)) return false
  const html = await listHtml()
  const old = findWindowByKey(LIST_KEY)
  if (old) $('.drawer-body', old.el).innerHTML = html
  return Boolean(old)
}

async function menu() {
  if (await refreshList()) return focusWindowByKey(LIST_KEY)
  drawer('Presenter', await listHtml(), { cls: 'show-list', newWindow: true })
}

addEventListener('message', ({ source, data }) => {
  const frame = frames().find(({ contentWindow }) => contentWindow === source)
  if (!frame || !data || typeof data !== 'object' || String(data.aion) !== frame.dataset.version) return
  const { ready, error, reply } = data
  if (ready) {
    sendTheme(frame)
    allMedia(frame).catch(problem => toast(problem.message, 'bad'))
  }
  api('/api/presenter/hear', { method: 'POST', body: { id: frame.dataset.id, version: data.aion, ready, error, reply } }).catch(problem => toast(problem.message, 'bad'))
})

subscribe('presenter', ({ act, show, id = show?.id, data, names }) => {
  if (POPOUT) {
    if (!isOwnWindow || POPOUT.id !== id) return
    if (act === 'close' || act === 'delete') return window.close()
    if (act === 'show') {
      document.title = `${show.title} · AION`
      return show.view ? null : load(frameOf(id), show)
    }
  } else if (act === 'show') return outside.has(id) || open(show)
  if (act === 'open' && !POPOUT && !outside.has(id) && !findWindowByKey(keyOf(id))) open(show)
  if (act === 'data') frameOf(id)?.contentWindow.postMessage({ aionData: data }, '*')
  if (act === 'media' && frameOf(id)) sendMedia(frameOf(id), names).catch(problem => toast(problem.message, 'bad'))
  if (act === 'close' || act === 'delete') closeFloatingWindow(findWindowByKey(keyOf(id))?.id, { force: true })
  if (act === 'delete') refreshList().catch(problem => toast(problem.message, 'bad'))
})

own.addEventListener('message', ({ data: { here, gone, who } }) => {
  if (here) outside.add(here)
  if (gone) outside.delete(gone)
  if (who && isOwnWindow) own.postMessage({ here: POPOUT.id })
})
if (isOwnWindow) {
  own.postMessage({ here: POPOUT.id })
  addEventListener('pagehide', () => own.postMessage({ gone: POPOUT.id }))
} else own.postMessage({ who: true })

const openById = async id => open(await api(`/api/presenter/meta?id=${encodeURIComponent(id)}`))

openers.show = {
  async boot({ id }) {
    const show = await api(`/api/presenter/meta?id=${encodeURIComponent(id)}`)
    if (show.view) {
      const host = document.createElement('div')
      host.className = 'show-view'
      document.body.append(host)
      drawView(host, show)
      return show.title
    }
    const frame = makeFrame()
    frame.classList.add('is-whole')
    document.body.append(frame)
    load(frame, show)
    return show.title
  },
  dock: ({ id }) => openById(id)
}

if (!POPOUT) api('/api/presenter').then(list => list.filter(({ isSeen, at }) => !isSeen && Date.now() - at < FRESH_MS).reverse().forEach(show => findWindowByKey(keyOf(show.id)) || outside.has(show.id) || open(show))).catch(console.error)

on('showReload', el => {
  const frame = $('.show-frame', el.closest('.show-drawer'))
  const address = new URL(frame.src)
  address.searchParams.set('theme', theme())
  frame.src = address
})
on('showOpen', el => openById(el.dataset.id))
on('showDelete', async ({ dataset: { id, title } }) => {
  if (!await confirmBox('Delete page', title)) return
  await api('/api/presenter/delete', { method: 'POST', body: { id } }).catch(problem => toast(problem.message, 'bad'))
})
on('showList', menu)

addApp({ act: 'showList', icon: 'eye', label: 'Presenter', group: 'Create', isOn: () => isWindowOpen(({ kind }) => ['show', 'shows'].includes(kind)) })
