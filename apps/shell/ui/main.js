import './drafts.js'
import './tips.js'
import { $, api, toast, run, closeLayer, empty, debounce } from './core.js'
import { liveLabel, state, on, top, pages, renderSide, openFile, nav, handlers, setFull, openers, pageOptions, loadApp, loadOwner } from './shared.js'
import './notify.js'
import { connect, subscribe } from './live.js'
import { POPOUT, onDockBack, closeFloatingWindow, cleanupDetachedWindows, renderTaskbar, relayoutWindows } from './dockwin.js'

on('open', el => {
  const { path, title } = el.dataset
  if (el.closest('#layer .modal')) closeLayer()
  return openFile(path, { title, newWindow: 'window' in el.dataset })
})
on('copyText', async el => {
  await navigator.clipboard.writeText(el.dataset.text)
  toast('Copied')
})

on('close', el => {
  const floatWin = el?.closest('#win-stage .drawer.is-popup')
  if (floatWin) return closeFloatingWindow(floatWin)
  closeLayer()
})
on('toggleSide', () => {
  const next = document.documentElement.dataset.side === 'closed' ? 'open' : 'closed'
  document.documentElement.dataset.side = next
  localStorage.setItem('side', next)
  window.dispatchEvent(new Event('resize'))
  setTimeout(relayoutWindows, 220)
})
on('refresh', async () => {
  await run(api('/api/rescan', { method: 'POST' }))
  state.agents = await api('/api/agents')
  route()
  toast('Refreshed')
})

const ownsAct = act => state.apps.some(app => app.load === 'demand' && app.acts?.includes(act))

async function runAct(act, el, event) {
  if (!handlers[act]) await loadOwner('acts', act)
  return handlers[act]?.(el, event)
}

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]')
  if (!el || el.disabled) return
  const act = el.dataset.act
  if (!handlers[act] && !ownsAct(act)) return
  e.preventDefault()
  runAct(act, el, e).then(() => {
    if (!POPOUT) return
    if (act === 'close' && !$('#layer').innerHTML) window.close()
    if (act === 'homeClose' && $('#ppanel')?.hidden) window.close()
    if (act === 'bizPanelClose' && $('#bizpanel')?.hidden) window.close()
  }).catch(err => console.error(err))
})

document.addEventListener('keydown', e => {
  const full = $('.full')
  if (e.key === 'Escape' && full) return setFull(full, false)
  if (e.key === 'Escape' && $('#layer').innerHTML) closeLayer()
  if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && document.activeElement.tagName !== 'TEXTAREA' && $('#q')) {
    e.preventDefault()
    $('#q').focus()
  }
})

let lastPage = null

async function route() {
  const { hash } = location
  const [page = 'home', arg] = hash.replace(/^#\/?/, '').split('/')
  await loadOwner('pages', page).catch(error => toast(error.message, 'bad'))
  if (location.hash !== hash) return
  const known = pages[page] ? page : 'home'
  const changedPage = page !== lastPage
  if (changedPage) {
    state.ui.q = ''
    lastPage = page
  }
  renderSide(page)
  const main = $('#main')
  main.className = ['main', pageOptions[known]?.layout?.()].filter(Boolean).join(' ')
  if (changedPage) main.scrollTop = 0
  try {
    await pages[known](main, arg && decodeURIComponent(arg))
  } catch (e) {
    main.innerHTML = top('Error') + empty('alert', e.message)
  }
  cleanupDetachedWindows()
  renderTaskbar()
}

const pageAndArg = url => new URL(url).hash.match(/^#\/([^/]+)\/([^/]+)/)?.slice(1, 3) || []

function keepsDock({ oldURL, newURL }) {
  const [page, arg] = pageAndArg(newURL)
  const [oldPage, oldArg] = pageAndArg(oldURL)
  return Boolean(pageOptions[page]?.keepDock && page === oldPage && arg === oldArg && $('#layer .drawer.docked'))
}

window.addEventListener('hashchange', event => {
  if (!keepsDock(event)) {
    pageOptions[lastPage]?.onLeave?.()
    closeLayer()
  }
  route()
})
window.addEventListener('resize', debounce(() => {
  if (pageOptions[lastPage]?.redraw && !$('#layer').innerHTML) route()
}, 300))

nav.route = route

let refreshTimer = null
let lastRefresh = 0

subscribe('connection', () => {
  const logo = $('#livelogo')
  if (!logo) return
  logo.title = liveLabel()
  logo.setAttribute('aria-label', liveLabel())
})
subscribe('changed', ({ topic }) => {
  const { onChange, refreshOn } = pageOptions[lastPage] || {}
  if (onChange) return onChange(topic)
  if (!refreshOn?.includes(topic)) return
  clearTimeout(refreshTimer)
  refreshTimer = setTimeout(async () => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)
    if (typing || $('#layer').innerHTML) return
    lastRefresh = Date.now()
    const main = $('#main')
    const y = main ? main.scrollTop : scrollY
    await route()
    if (main) main.scrollTop = y
    else scrollTo(0, y)
  }, Math.max(1500, 15000 - (Date.now() - lastRefresh)))
})

openers.file = {
  async boot({ path, readonly, title }) {
    await openFile(path, { readonly, title: title || undefined })
    return title || path.split('/').pop()
  },
  dock: ({ path, readonly, title }) => openFile(path, { readonly, title: title || undefined })
}

async function bootPopout() {
  document.body.classList.add('popout-mode')
  await loadOwner('opens', POPOUT.kind)
  const opener = openers[POPOUT.kind]
  if (!opener) return route()
  document.title = `${await opener.boot(POPOUT)} · AION`
}

onDockBack(async popout => {
  if (!popout) return
  await loadOwner('opens', popout.kind)
  openers[popout.kind]?.dock(popout)
})

async function bootApp(app) {
  const { name, load, error } = app
  if (error) toast(`${name}: ${error}`, 'bad')
  if (load === 'demand') return
  try {
    await loadApp(app)
  } catch (e) {
    console.error(e)
    toast(`${name} did not load: ${e.message}`, 'bad')
  }
}

connect()
const [apps, agents, settings] = await Promise.all([api('/apps.json'), api('/api/agents'), api('/api/settings').catch(() => ({}))])
Object.assign(state, { apps, agents, settings, businessEnabled: settings.businessEnabled !== false, personalEnabled: settings.personalEnabled !== false, studioEnabled: settings.studioEnabled === true, dictationEnabled: settings.dictationEnabled === true })
for (const app of apps) await bootApp(app)
window.dispatchEvent(new Event('aion:ready'))

if (POPOUT) bootPopout()
else route()
