import './drafts.js'
import './tips.js'
import { $, api, toast, run, closeLayer, empty, debounce } from './core.js'
import { state, on, top, pages, renderSide, openFile, nav, handlers, setFull, openers, pageOptions } from './shared.js'
import './notify.js'
import { connect, subscribe, activeCount } from './live.js'
import { POPOUT, onDockBack, closeFloatingWindow, cleanupDetachedWindows, renderTaskbar, relayoutWindows } from './dockwin.js'

on('open', el => openFile(el.dataset.path, { title: el.dataset.title }))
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

document.addEventListener('click', e => {
  const el = e.target.closest('[data-act]')
  if (!el || el.disabled) return
  const act = el.dataset.act
  const fn = handlers[act]
  if (!fn) return
  e.preventDefault()
  Promise.resolve(fn(el, e)).then(() => {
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
  const [page = 'home', arg] = location.hash.replace(/^#\/?/, '').split('/')
  const known = pages[page] ? page : 'home'
  if (page !== lastPage) {
    state.ui.q = ''
    lastPage = page
  }
  renderSide(page)
  updateRunBadge()
  const main = $('#main')
  main.className = ['main', pageOptions[known]?.layout?.()].filter(Boolean).join(' ')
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
  if (!keepsDock(event)) closeLayer()
  route()
})
window.addEventListener('resize', debounce(() => {
  if (pageOptions[lastPage]?.redraw && !$('#layer').innerHTML) route()
}, 300))

nav.route = route

function updateRunBadge() {
  const el = $('#runcount')
  if (!el) return
  const n = activeCount()
  el.textContent = n || ''
  el.classList.toggle('busy', n > 0)
}

let refreshTimer = null
let lastRefresh = 0

subscribe('run.update', updateRunBadge)
subscribe('hello', updateRunBadge)
subscribe('connection', ({ online }) => {
  const t = $('#livetext')
  if (t) t.textContent = online ? 'Live' : 'Offline'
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
    const y = scrollY
    await route()
    scrollTo(0, y)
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
  const opener = openers[POPOUT.kind]
  if (!opener) return route()
  document.title = `${await opener.boot(POPOUT)} · AION`
}

onDockBack(popout => popout && openers[popout.kind]?.dock(popout))

async function loadApp({ id, name, ui, error }) {
  if (error) toast(`${name}: ${error}`, 'bad')
  if (!ui) return
  try {
    await import(`/apps/${id}/${ui}`)
  } catch (e) {
    console.error(e)
    toast(`${name} did not load: ${e.message}`, 'bad')
  }
}

connect()
const [apps, agents, settings] = await Promise.all([api('/apps.json'), api('/api/agents'), api('/api/settings').catch(() => ({}))])
Object.assign(state, { apps, agents, settings, businessEnabled: settings.businessEnabled !== false })
for (const app of apps) await loadApp(app)

if (POPOUT) bootPopout()
else route()
