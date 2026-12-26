import { $, api, ago, drawer, esc, toast } from '../../shell/ui/core.js'
import { POPOUT, addTaskbarStart, closeFloatingWindow, findWindowByKey, focusWindowByKey, resizeWindow, updateWindowMeta } from '../../shell/ui/dockwin.js'
import { icon } from '../../shell/ui/icons.js'
import { subscribe } from '../../shell/ui/live.js'
import { on, openers } from '../../shell/ui/shared.js'

const HEAD_HEIGHT = 50
const FRESH_MS = 10 * 60 * 1000
const own = new BroadcastChannel('aion.presenter')
const outside = new Set()
const isOwnWindow = POPOUT?.kind === 'show'
const keyOf = id => `show:${id}`

function theme() {
  const [red, green, blue] = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).map(Number)
  return red * 0.3 + green * 0.6 + blue * 0.1 > 128 ? 'light' : 'dark'
}

const frames = () => [...document.querySelectorAll('.show-frame')]
const frameOf = id => frames().find(({ dataset }) => dataset.id === id)

function load(frame, { id, version, title }) {
  Object.assign(frame.dataset, { id, version })
  frame.title = title
  frame.src = `/api/presenter/page?id=${id}&theme=${theme()}&v=${version}`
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
    load($('.show-frame', old.el), show)
    $('.drawer-head .t', old.el).textContent = show.title
    updateWindowMeta(old.el)
    return focusWindowByKey(keyOf(show.id))
  }
  const box = drawer(show.title, '', { cls: 'show-drawer', newWindow: true, actions: `<button class="btn icon sm" data-act="showReload" title="Reload" aria-label="Reload">${icon('refresh')}</button>` })
  box.dataset.show = show.id
  const frame = makeFrame()
  $('.drawer-body', box).append(frame)
  load(frame, show)
  updateWindowMeta(box)
  resizeWindow(box, Math.min(show.width, innerWidth - 40), Math.min(show.height + HEAD_HEIGHT, innerHeight - 80))
}

async function menu() {
  const list = await api('/api/presenter')
  const box = drawer('Shown', list.map(({ id, title, at }) => `<button class="show-item" data-act="showOpen" data-id="${esc(id)}">${icon('eye')}<span class="ellipsis">${esc(title)}</span><span class="small muted">${ago(at)}</span></button>`).join('') || `<div class="show-none">${icon('eye')}</div>`, { cls: 'show-list' })
  return box
}

addEventListener('message', ({ source, data }) => {
  const frame = frames().find(({ contentWindow }) => contentWindow === source)
  if (!frame || !data || typeof data !== 'object' || String(data.aion) !== frame.dataset.version) return
  const { ready, error, reply } = data
  api('/api/presenter/hear', { method: 'POST', body: { id: frame.dataset.id, version: data.aion, ready, error, reply } }).catch(problem => toast(problem.message, 'bad'))
})

subscribe('presenter', ({ act, show, id = show?.id, data }) => {
  if (POPOUT) {
    if (!isOwnWindow || POPOUT.id !== id) return
    if (act === 'close') return window.close()
    if (act === 'show') {
      document.title = `${show.title} · AION`
      return load(frameOf(id), show)
    }
  } else if (act === 'show') return outside.has(id) || open(show)
  if (act === 'data') frameOf(id)?.contentWindow.postMessage({ aionData: data }, '*')
  if (act === 'close') closeFloatingWindow(findWindowByKey(keyOf(id))?.id, { force: true })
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
  frame.src = frame.getAttribute('src')
})
on('showOpen', el => openById(el.dataset.id))
on('showList', menu)

if (!POPOUT) addTaskbarStart(() => `<button class="tb-tool" data-act="showList" title="Shown" aria-label="Shown">${icon('eye')}</button>`)
