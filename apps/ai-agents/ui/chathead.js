import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, toast } from '../../shell/ui/core.js'
import { on, state, dot } from '../../shell/ui/shared.js'
import { subscribe, allRuns, getRunMeta } from '../../shell/ui/live.js'
import { openRunDrawer } from './runs.js'
import { projectPrefs } from './aiprefs.js'
import { attachButton, attachList, bindAttach } from './attach.js'
import { answerSmallTalk, companionClick, companionHtml, mountCompanion, openTalk, quietButton } from './companion.js'
import { faceHtml } from '../shared/face.js'

const PC = '~'
const AUTO = ''
let root = null
let getProjects = () => []
let target = AUTO
let draft = ''
let busy = false
let files = null
const attached = []

const nameOf = path => path === PC ? 'My PC' : getProjects().find(p => p.path === path)?.name || path.split('/').pop()
const chatRuns = () => allRuns().filter(r => r.source?.kind === 'chathead').slice(0, 6)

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
    <div class="ch-head">${icon('aion')}<b>AION</b><select class="ch-target" title="Where to work">${targetOptions()}</select>${quietButton()}<button class="btn sm icon" data-ch="close" title="Close">${icon('x')}</button></div>
    <div class="ch-talk" aria-live="polite"></div>
    <div class="chips"><button class="chip ch-pick" data-ch="news">${icon('pulse')}What's going on?</button></div>
    <div class="ch-recent">${recentHtml()}</div>
    <div class="ch-status" hidden></div>
    <form class="ch-form">
      ${attachList()}
      <textarea rows="3" placeholder="Ask or give a task">${esc(draft)}</textarea>
      <div class="ch-tools">${attachButton()}</div>
      <button class="btn primary icon" title="Send (Enter)">${icon('send')}</button>
    </form>
  </div>`
}

function toggle(open = !root.classList.contains('open')) {
  root.classList.toggle('open', open)
  state.ui.chatHeadOpen = open
  if (!open) return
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
  setStatus(`<div class="row" style="gap:6px"><span class="spin sm"></span>Starting in <b>${esc(nameOf(project))}</b></div>`)
  const out = await api('/api/runs', { method: 'POST', body: { project, prompt, attachments: files.paths(), agents: [agent], source: { kind: 'chathead', label: 'AION' } } }).catch(e => {
    toast(e.message, 'bad')
    return null
  })
  busy = false
  if (!out) return setStatus('')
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
  const chips = [...candidates, PC].map(path => `<button class="chip ch-pick" data-chpick="${esc(path)}">${icon(path === PC ? 'laptop' : 'folder')}${esc(nameOf(path))}</button>`).join('')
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
  setStatus(`<div class="row" style="gap:6px"><span class="spin sm"></span>Picking project</div>`)
  const projects = getProjects().map(p => ({ path: p.path, name: p.name, types: p.types }))
  const r = await api('/api/chat/route', { method: 'POST', body: { prompt, projects, focus: state.ui.homeSel || '' } }).catch(e => ({ error: e.message }))
  if (r.error) {
    busy = false
    return setStatus(`<span class="bad">${esc(r.error)}</span>`)
  }
  if (r.project) return start(r.project, prompt)
  if (r.general) return start(PC, prompt)
  askPick(r.candidates || [], prompt)
}

export function mountChatHead(host, projects) {
  getProjects = projects
  root = document.createElement('div')
  root.className = 'chathead'
  root.innerHTML = `${panelHtml()}${companionHtml()}<button class="ch-fab" data-ch="fab" title="AION" aria-label="AION">${faceHtml()}<span class="ch-count" hidden></span></button>`
  host.append(root)
  const ta = $('textarea', root)
  files = bindAttach({ button: $('.attach-btn', root), list: $('.attach-list', root), field: ta, items: attached })
  ta.addEventListener('input', () => (draft = ta.value))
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
  mountCompanion(root, projects)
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
