import { icon } from './icons.js'
import { BRANDS } from './brands.js'
import { createEditor } from './editor.js'
import { $, $$, esc, api, bytes, ago, toast, run, drawer, loading, empty, debounce, closeLayer, saveFileAs } from './core.js'
import { getRunMeta } from './live.js'
import { checkNavBadges, navBadgeHtml } from './navbadge.js'
import {
  resetPopup, popoutDock, triggerDockBack, handleCenterBtnClick, setPopoutHandler, toggleMaximize,
  minimizeWindow, toggleWindowFromTaskbar, closeFloatingWindow, updateWindowMeta,
  arrangeWindows, toggleTaskbarMenu, closeTaskbarMenu, snapActiveWindow, toggleShowCanvas,
  focusPopout, closePopout, focusWindowByKey
} from './dockwin.js'

export const MODE_LABELS = { off: 'Off', lite: 'Lite', full: 'Full', ultra: 'Ultra', 'wenyan-lite': '文 Lite', wenyan: '文', 'wenyan-ultra': '文 Ultra' }
export const AGENT_SERIES = { claude: '--series-1', codex: '--series-2', antigravity: '--series-3' }
export const state = { agents: [], ui: {}, businessEnabled: true, personalEnabled: true, apps: [], settings: {} }
export const handlers = {}
export const openers = {}
export const pageOptions = {}
export const on = (name, fn) => { handlers[name] = fn }

export const agentId = tool => ({ 'claude-code': 'claude' }[tool] || tool)
const EXTRA_AGENTS = { antigravity: { name: 'Google Antigravity', color: '#4285f4' } }
export const agentOf = id => state.agents.find(a => a.id === id) || { id, name: id, color: '#888', ...EXTRA_AGENTS[id] }
export const agentName = id => agentOf(id).name
const AGENT_ICONS = { factory: 'bot', omp: 'pi' }
const agentIcon = id => icon(AGENT_ICONS[id] || (BRANDS[id] ? id : 'bot'))
export const dot = id => `<span class="agent-dot" style="color:${agentOf(id).color}">${agentIcon(id)}</span>`
export const avatar = a => `<div class="avatar" style="background:${a.color}">${agentIcon(a.id)}</div>`
export function fillDays(days, count) {
  const byDate = new Map(days.map(d => [d.date, d]))
  const end = new Date()
  const start = count === 'all' ? new Date(`${days[0]?.date || end.toLocaleDateString('en-CA')}T00:00:00`) : new Date(end.getTime() - (count - 1) * 86400000)
  const out = []
  for (let t = new Date(start); t <= end; t.setDate(t.getDate() + 1)) {
    const date = t.toLocaleDateString('en-CA')
    out.push(byDate.get(date) || { date, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0, byAgent: {} })
  }
  return out
}

export const chartWidth = () => Math.max(320, ($('#main').clientWidth || 1000) - 100)

const NAV_ALIAS = { media: 'home', context: 'agents', usage: 'overview', tracker: 'home', projects: 'home', plugins: 'mcp', 'mcp-catalog': 'mcp', 'plugin-catalog': 'mcp' }

export const AI_TABS = [['overview', 'gauge', 'Overview'], ['agents', 'bot', 'Agents'], ['mcp', 'puzzle', 'Extensions'], ['skills', 'sparkles', 'Skills'], ['sessions', 'history', 'History'], ['insights', 'pulse', 'Insights']]
export const currentPage = () => location.hash.replace(/^#\/?/, '').split('/')[0] || 'home'
const aiTabOf = page => AI_TABS.find(t => t[0] === (NAV_ALIAS[page] || page))?.[0]
export const lastAiTab = () => {
  try {
    return localStorage.getItem('hub.aitab') || 'overview'
  } catch {
    return 'overview'
  }
}

export const navPage = page => aiTabOf(page) ? 'ai' : NAV_ALIAS[page] || page

export const liveLabel = () => document.documentElement.dataset.live === 'on' ? 'Live' : 'Offline'

export function renderSide(page) {
  const active = navPage(page)
  const links = state.apps.flatMap(app => app.nav || []).sort((a, b) => a.order - b.order)
  const visiblePages = links.filter(p => !p.when || state[p.when] !== false)
  document.title = `${links.find(p => p.id === active)?.label || 'Home'} · AION`
  $('#side').innerHTML = `
    <div class="brand" title="Autonomous Intelligence Operating Network"><div class="logo" id="livelogo" role="img" aria-label="${liveLabel()}" title="${liveLabel()}">${icon('aion')}</div>AION</div>
    ${visiblePages.map(p => `<a class="nav ${p.id === active ? 'on' : ''}" href="#/${p.id}" id="nav-${p.id}">${icon(p.icon)}<span>${p.label}</span>${navBadgeHtml(p.id)}</a>`).join('')}
    <div class="grow"></div>
    <button class="nav side-toggle" data-act="toggleSide" title="Toggle sidebar">${icon('sidebar')}<span>Collapse</span></button>`
  checkNavBadges(visiblePages)
}

export function top(title, { search, actions = '', back = '', lead = '', isSticky = false } = {}) {
  const aiTab = aiTabOf(currentPage())
  if (aiTab) {
    try {
      localStorage.setItem('hub.aitab', aiTab)
    } catch {}
  }
  return `<div class="top ${aiTab || isSticky ? 'is-sticky' : ''}">
    ${back ? `<a class="btn icon" href="${back}" title="Back">${icon('left')}</a>` : ''}
    ${aiTab ? `<h1>AI</h1><div class="tabs ai-tabs">${AI_TABS.map(([id, ic, label]) => `<a class="tab ${id === aiTab ? 'on' : ''}" href="#/${id}" title="${label}" aria-label="${label}">${icon(ic)}<span>${label}</span></a>`).join('')}</div>` : `${lead}<h1>${esc(title)}</h1>`}
    <div class="sp"></div>
    ${search ? `<div class="search">${icon('search')}<input id="q" placeholder="${esc(search)}" value="${esc(state.ui.q || '')}"></div>` : ''}
    <div class="top-end">
      ${actions}
      <button class="btn icon" data-act="refresh" title="Refresh">${icon('refresh')}</button>
    </div>
  </div>`
}

export function bindSearch(render) {
  const q = $('#q')
  if (!q) return
  q.addEventListener('input', debounce(() => {
    state.ui.q = q.value
    render()
  }))
}

export function setFull(el, full) {
  if (!el) return
  if (el.classList.contains('dw-maximized') && !full) return toggleMaximize(el)
  if (full) resetPopup(el)
  el.classList.toggle('full', full)
  el.dispatchEvent(new CustomEvent('fullchange'))
}

on('fullscreen', el => {
  const box = el.closest('.drawer, .ppanel')
  if (box) toggleMaximize(box)
})

on('dockMin', el => {
  const box = el.closest('.drawer, .ppanel')
  if (!box) return
  minimizeWindow(box)
})

function doPopout(box) {
  popoutDock(box, {
    state,
    handlers,
    closeSource: target => {
      if (target.id === 'ppanel') handlers.homeClose?.()
      else if (target.id === 'bizpanel') handlers.bizPanelClose?.()
      else closeLayer()
    }
  })
}

setPopoutHandler(doPopout)

on('dockWinMenu', el => {
  handleCenterBtnClick(el)
})

on('dockBack', () => triggerDockBack())
on('tbFocus', el => toggleWindowFromTaskbar(el.dataset.id))
on('tbClose', el => closeFloatingWindow(el.dataset.id))
on('tbFocusPop', el => focusPopout(el.dataset.id))
on('tbClosePop', el => closePopout(el.dataset.id))
on('tbMenu', () => toggleTaskbarMenu())
on('tbShowCanvas', () => toggleShowCanvas())
on('tbArrange', el => {
  closeTaskbarMenu()
  arrangeWindows(el.dataset.mode)
})
on('tbSnapActive', el => snapActiveWindow(el.dataset.zone))

export const match = (q, ...fields) => !q || fields.join(' ').toLowerCase().includes(q.toLowerCase())

const PROSE = /\.(md|markdown|txt|mdx)$|\/[^./]+$/i

const wrapPref = kind => {
  try {
    return localStorage.getItem(`hub.wrap.${kind}`)
  } catch {
    return null
  }
}

export const wrapBtn = () => `<button class="btn sm wrap-btn" data-wrap title="Wrap lines">${icon('wrap')}<span class="hide-sm">Wrap</span></button>`

export function bindWrap(btn, editor, path) {
  const kind = PROSE.test(path) ? 'prose' : 'code'
  const set = on => {
    editor.setWrap(on)
    btn.classList.toggle('on', on)
  }
  set(wrapPref(kind) ? wrapPref(kind) === 'on' : kind === 'prose')
  btn.onclick = () => {
    const on = !btn.classList.contains('on')
    set(on)
    try {
      localStorage.setItem(`hub.wrap.${kind}`, on ? 'on' : 'off')
    } catch {}
  }
}

export const fileViews = { pick: () => null, other: null }

const appsReady = new Promise(done => addEventListener('aion:ready', done, { once: true }))

export async function openFile(path, options = {}) {
  await appsReady
  if (!options.line && focusWindowByKey(`file:${path}`)) return
  const view = options.as === 'text' ? null : fileViews.pick(path, options)
  return view ? view(path, options) : openText(path, options)
}

export async function openText(path, { readonly = false, title, deletable = false, newWindow = false, forceDock = false, line = 0 } = {}) {
  if (focusWindowByKey(`file:${path}`)) {
    if (line > 0) {
      const existing = $(`#win-stage .drawer[data-file-path="${CSS.escape(path)}"]`)
      existing?.editor?.scrollToLine?.(line)
    }
    return
  }
  const loadDrawer = drawer(title || path.split('/').pop(), loading(), { sub: esc(path), docked: true, newWindow, forceDock })
  let file
  try {
    file = await api(`/api/open/text?path=${encodeURIComponent(path)}`)
  } catch (e) {
    const bodyEl = $('.drawer-body', loadDrawer)
    if (bodyEl) bodyEl.innerHTML = empty('alert', e.message)
    return
  }
  const dropLoading = () => {
    if (loadDrawer.classList.contains('is-popup')) closeFloatingWindow(loadDrawer, { force: true })
    else closeLayer()
  }
  if (file.content == null) {
    dropLoading()
    return fileViews.other?.(file.path, { title, newWindow, forceDock })
  }
  if (focusWindowByKey(`file:${file.path}`)) {
    dropLoading()
    if (line > 0) {
      const existing = $(`#win-stage .drawer[data-file-path="${CSS.escape(file.path)}"]`)
      existing?.editor?.scrollToLine?.(line)
    }
    return
  }
  const isJson = /\.json$/i.test(path)
  let original = file.content
  let editor = null
  const body = `<div class="editor">
    <div class="bar">
      ${file.exists ? `<span class="chip">${bytes(file.size)}</span><span class="chip">${ago(file.mtime)}</span>` : '<span class="chip on">New file</span>'}
      ${isJson ? '<span class="chip" data-role="valid"></span>' : ''}
      ${readonly ? `<span class="chip">${icon('eye')}Read only</span>` : ''}
      <div class="sp" style="flex:1"></div>
      <button class="btn sm" data-role="askai" data-act="askLines" data-path="${esc(file.path)}" title="Ask AI about selected lines">${icon('sparkles')}<span class="hide-sm">Ask AI</span></button>
      ${wrapBtn().replace('data-wrap', 'data-role="wrap" data-wrap')}
      ${deletable ? `<button class="btn sm icon danger" data-act="memDelete" data-path="${esc(path)}" title="Delete">${icon('trash')}</button>` : ''}
      ${readonly ? '' : `<button class="btn primary sm" data-role="save" disabled>${icon('save')}Save</button>`}
    </div>
    <div data-role="codebox" class="col" style="flex:1;min-height:0"></div>
  </div>`
  let d = loadDrawer
  const onCloseGuard = () => {
    const dirty = !readonly && editor && editor.input.value !== original
    return dirty ? window.confirm('Discard changes?') : true
  }
  if (newWindow && loadDrawer.classList.contains('is-popup')) {
    const bodyEl = $('.drawer-body', loadDrawer)
    if (bodyEl) bodyEl.innerHTML = body
    const subEl = $('.drawer-head .small', loadDrawer)
    if (subEl) subEl.textContent = file.path
  } else {
    if (loadDrawer.classList.contains('is-popup')) dropLoading()
    d = drawer(title || path.split('/').pop(), body, {
      sub: esc(file.path),
      docked: true,
      newWindow,
      forceDock,
      onClose: onCloseGuard
    })
  }
  d.dataset.filePath = file.path
  d.dataset.fileReadonly = readonly ? '1' : '0'
  d.dataset.fileTitle = title || ''
  updateWindowMeta(d)
  const askBtn = $('[data-role="askai"]', d)
  editor = createEditor($('[data-role="codebox"]', d), {
    value: file.content,
    path: file.path,
    readonly,
    onSelect: sel => {
      askBtn.lastElementChild.textContent = `Ask AI${sel ? ` · L${sel.from}${sel.to > sel.from ? `-${sel.to}` : ''}` : ''}`
    }
  })
  d.editor = editor
  if (line > 0) requestAnimationFrame(() => editor.scrollToLine?.(line))
  const code = editor.input
  const save = $('[data-role="save"]', d)
  bindWrap($('[data-role="wrap"]', d), editor, path)
  const check = () => {
    if (save) save.disabled = code.value === original
    const v = $('[data-role="valid"]', d)
    if (!v) return
    try {
      if (code.value.trim()) JSON.parse(code.value)
      v.className = 'chip ok'
      v.innerHTML = `${icon('check')}Valid JSON`
    } catch {
      v.className = 'chip bad'
      v.innerHTML = `${icon('alert')}Invalid JSON`
    }
  }
  check()
  code.addEventListener('input', check)
  code.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault()
      save?.click()
    }
  })
  save?.addEventListener('click', async () => {
    save.disabled = true
    const out = await run(api('/api/open/text', { method: 'PUT', body: { path, content: code.value } }), 'Saved').catch(() => null)
    if (out) original = code.value
    check()
    if (out && out.backup) toast('Backup made')
  })
}

export function agentPicker(list, selected = []) {
  return `<div class="chips" id="targets">${list.map(a => `<button type="button" class="chip ${selected.includes(a.id) ? 'on' : ''}" data-id="${a.id}" style="height:30px;padding:0 12px;cursor:pointer">${dot(a.id)}${esc(a.name)}</button>`).join('')}</div>`
}

export function bindPicker(root) {
  $$('#targets .chip', root).forEach(c => c.addEventListener('click', () => c.classList.toggle('on')))
  return () => $$('#targets .chip.on', root).map(c => c.dataset.id)
}

export const pages = {}

const loads = new Map()

const freshStyle = old => new Promise(done => {
  const link = old.cloneNode()
  link.href = `${old.getAttribute('href').split('?')[0]}?at=${Date.now()}`
  link.onload = () => {
    old.remove()
    done()
  }
  link.onerror = () => {
    link.remove()
    done()
  }
  old.after(link)
})

export function loadApp({ id, ui }) {
  if (!ui) return Promise.resolve()
  if (!loads.has(id)) loads.set(id, Promise.all($$(`link[rel="stylesheet"][href^="/apps/${id}/"]`).map(freshStyle)).then(() => import(`/apps/${id}/${ui}`)).catch(error => {
    loads.delete(id)
    throw error
  }))
  return loads.get(id)
}

export async function loadOwner(kind, name) {
  const app = state.apps.find(item => item.load === 'demand' && item[kind]?.includes(name))
  if (app) await loadApp(app)
}

export const nav = { route: () => {} }

on('saveFile', el => run(saveFileAs(el.dataset.path, el.dataset.start)).catch(() => {}))

document.addEventListener('click', e => {
  const ref = e.target.closest?.('.md-file-ref')
  if (!ref) return
  e.preventDefault()
  let fp = ref.dataset.fileRef || ''
  if (!fp) return
  if (!fp.startsWith('/') && !fp.startsWith('~/')) {
    const runId = ref.closest('[data-run]')?.dataset.run
    const base = (runId && getRunMeta(runId)?.project) || ref.closest('.ppanel')?.dataset.project || state.ui.lastProject || ''
    if (base) fp = `${base.replace(/\/$/, '')}/${fp.replace(/^\.\//, '')}`
  }
  const line = Number(ref.dataset.fileLine) || 0
  openFile(fp, { newWindow: true, line })
})
