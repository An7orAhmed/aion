import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, toast } from '../../shell/ui/core.js'
import { on, state, dot } from '../../shell/ui/shared.js'
import { subscribe, allRuns, getRunMeta } from '../../shell/ui/live.js'
import { openNewRun, openRunDrawer } from './runs.js'
import { projectPrefs } from './aiprefs.js'
import { attachButton, attachList, bindAttach } from './attach.js'
import { answerSmallTalk, companionClick, companionHtml, moodButton, mountCompanion, openTalk, quietButton, react } from './companion.js'
import { faceHtml } from '../shared/face.js'

const PC = '~'
const AUTO = ''
let root = null
let projects = []
let loadingProjects = null
let target = AUTO
let draft = ''
let busy = false
let files = null
const attached = []

const getProjects = () => projects
const nameOf = path => path === PC ? 'My PC' : getProjects().find(p => p.path === path)?.name || path.split('/').pop()
const chatRuns = () => allRuns().filter(r => r.source?.kind === 'chathead').slice(0, 6)

export function setChatHeadProjects(list) {
  if (!Array.isArray(list)) return
  projects = list
  const sel = root && $('.ch-target', root)
  if (sel) sel.innerHTML = targetOptions()
}

async function ensureProjects() {
  if (projects.length || loadingProjects) return loadingProjects
  loadingProjects = api('/api/workspace').then(w => {
    if (Array.isArray(w?.projects)) setChatHeadProjects(w.projects)
  }).catch(() => {}).finally(() => {
    loadingProjects = null
  })
  return loadingProjects
}

function targetOptions() {
  const list = getProjects().slice().sort((a, b) => a.name.localeCompare(b.name))
  return `<option value="${AUTO}" ${target === AUTO ? 'selected' : ''}>Auto pick</option>
    <option value="${PC}" ${target === PC ? 'selected' : ''}>My PC</option>
    ${list.map(p => `<option value="${esc(p.path)}" ${target === p.path ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`
}

const recentHtml = () => {
  const runs = chatRuns()
  return runs.length ? runs.map(r => `<button class="ch-run" data-chrun="${r.id}">${dot(r.agent)}<span class="ellipsis">${esc(r.title)}</span><span class="chip">${esc(nameOf(r.project))}</span></button>`).join('') : ''
}

function paintRecent() {
  const box = root && $('.ch-recent', root)
  if (box) box.innerHTML = recentHtml()
}

function setStatus(html) {
  const el = $('.ch-status', root)
  el.innerHTML = html
  el.hidden = !html
}

function panelHtml() {
  return `<div class="ch-panel" role="dialog" aria-label="AION">
    <div class="ch-head">
      <button type="button" class="ch-mini" data-ch="mood" title="AION mood">${faceHtml()}</button>
      <div class="ch-id"><b>AION</b>${moodButton()}</div>
      <select class="ch-target" title="Where to work">${targetOptions()}</select>
      ${quietButton()}
      <button class="btn sm icon" data-ch="close" title="Close" aria-label="Close">${icon('x')}</button>
    </div>
    <div class="ch-talk" aria-live="polite"></div>
    <div class="chips ch-quick">
      <button type="button" class="chip ch-pick" data-ch="news">${icon('pulse')}What's going on?</button>
      <button type="button" class="chip ch-pick ch-runai" data-ch="runai" title="Choose agent, model and options">${icon('sliders')}Run AI</button>
    </div>
    <div class="ch-recent">${recentHtml()}</div>
    <div class="ch-status" hidden></div>
    <form class="ch-form">
      ${attachList()}
      <div class="ch-box">
        <textarea rows="2" placeholder="Ask or give a task">${esc(draft)}</textarea>
        <div class="ch-bar">
          <div class="ch-tools">${attachButton()}</div>
          <button class="btn primary sm icon ch-send" title="Send (Enter)" aria-label="Send">${icon('send')}</button>
        </div>
      </div>
    </form>
  </div>`
}

function toggle(open = !root.classList.contains('open')) {
  root.classList.toggle('open', open)
  state.ui.chatHeadOpen = open
  if (!open) return
  ensureProjects()
  const sel = $('.ch-target', root)
  sel.innerHTML = targetOptions()
  paintRecent()
  openTalk()
  setTimeout(() => $('textarea', root)?.focus(), 30)
}

async function waitRun(id) {
  for (let i = 0; i < 20 && !getRunMeta(id); i++) await new Promise(r => setTimeout(r, 100))
}

async function start(project, prompt) {
  const prefs = projectPrefs(project)
  const agent = { agent: prefs.agent, providerId: prefs.providerId || '', model: prefs.model || '', effort: prefs.effort || '', permission: prefs.permission || 'auto' }
  react('thinking', 4000)
  setStatus(`<div class="row" style="gap:6px"><span class="spin sm"></span>Starting in <b>${esc(nameOf(project))}</b></div>`)
  const out = await api('/api/runs', { method: 'POST', body: { project, prompt, attachments: files.paths(), agents: [agent], source: { kind: 'chathead', label: 'AION' } } }).catch(e => {
    toast(e.message, 'bad')
    return null
  })
  busy = false
  if (!out) {
    react('worried', 4000)
    return setStatus('')
  }
  draft = ''
  $('textarea', root).value = ''
  files.clear()
  setStatus('')
  toggle(false)
  paintRecent()
  await waitRun(out[0].id)
  openRunDrawer(out[0].id)
}

function askPick(candidates, prompt) {
  const chips = candidates.map(path => `<button class="chip ch-pick" data-chpick="${esc(path)}">${icon(getProjects().some(p => p.path === path) ? 'folder' : 'msg')}${esc(nameOf(path))}</button>`).join('')
  react('curious', 5000)
  setStatus(`<div class="ch-ask">${icon('alert')}<span>Which one?</span></div><div class="chips">${chips}</div>`)
  root.pendingPrompt = prompt
  busy = false
}

async function send() {
  if (busy) return
  if (files.busy()) return toast('Still uploading', 'bad')
  const prompt = $('textarea', root).value.trim() || (attached.length ? `Look at the attached files: ${attached.map(item => item.name).join(', ')}` : '')
  if (!prompt) return
  if (!attached.length && answerSmallTalk(prompt)) {
    draft = ''
    $('textarea', root).value = ''
    return setStatus('')
  }
  busy = true
  if (target) return start(target, prompt)
  react('thinking', 4000)
  setStatus(`<div class="row" style="gap:6px"><span class="spin sm"></span>Picking project</div>`)
  await ensureProjects()
  const list = getProjects().map(p => ({ path: p.path, name: p.name, types: p.types }))
  const r = await api('/api/chat/route', { method: 'POST', body: { prompt, projects: list, focus: state.ui.homeSel || '' } }).catch(e => ({ error: e.message }))
  if (r.error) {
    busy = false
    react('worried', 4000)
    return setStatus(`<span class="bad">${esc(r.error)}</span>`)
  }
  if (r.project) return start(r.project, prompt)
  askPick(r.candidates || [], prompt)
}

function openCustomize() {
  const prompt = $('textarea', root)?.value.trim() || ''
  const project = target || state.ui.homeSel || ''
  toggle(false)
  openNewRun({ project, prompt })
}

export function mountChatHead(host = document.body) {
  if (root?.isConnected) return
  root = document.createElement('div')
  root.className = 'chathead'
  root.innerHTML = `${panelHtml()}${companionHtml()}<button class="ch-fab" data-ch="fab" title="AION" aria-label="AION">${faceHtml()}<span class="ch-count" hidden></span></button>`
  host.append(root)
  const ta = $('textarea', root)
  files = bindAttach({ button: $('.attach-btn', root), list: $('.attach-list', root), field: ta, items: attached })
  ta.addEventListener('input', () => {
    draft = ta.value
    if (draft.trim().length === 1) react('curious', 2500)
  })
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      send()
    }
    if (e.key === 'Escape') toggle(false)
  })
  $('.ch-form', root).addEventListener('submit', e => {
    e.preventDefault()
    send()
  })
  $('.ch-target', root).addEventListener('change', e => (target = e.target.value))
  root.addEventListener('click', e => {
    if (companionClick(e.target)) return
    const ch = e.target.closest('[data-ch]')?.dataset.ch
    if (ch === 'fab') return toggle()
    if (ch === 'close') return toggle(false)
    if (ch === 'runai') return openCustomize()
    const pick = e.target.closest('[data-chpick]')
    if (pick && root.pendingPrompt && !busy) {
      busy = true
      const prompt = root.pendingPrompt
      root.pendingPrompt = null
      return start(pick.dataset.chpick, prompt)
    }
    const runBtn = e.target.closest('[data-chrun]')
    if (runBtn) openRunDrawer(runBtn.dataset.chrun)
  })
  mountCompanion(root, getProjects)
  ensureProjects()
  if (state.ui.chatHeadOpen) toggle(true)
}

export function openChatHead(project = target) {
  if (!root?.isConnected) return false
  target = project
  toggle(true)
  return true
}

on('chatHeadOpen', el => openChatHead(el.dataset.project ?? AUTO))

subscribe('run.update', paintRecent)
subscribe('run.delete', paintRecent)
subscribe('changed', ({ topic }) => {
  if (topic === 'workspace' && root?.isConnected) {
    projects = []
    ensureProjects()
  }
})
