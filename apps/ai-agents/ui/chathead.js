import { icon } from '../../shell/ui/icons.js'
import { $, esc, api, run, toast } from '../../shell/ui/core.js'
import { currentPage, dot, navPage, on, state } from '../../shell/ui/shared.js'
import { subscribe, allRuns, getRunMeta, getSystem } from '../../shell/ui/live.js'
import { CHAT_OPENED, openNewRun, openRunDrawer } from './runs.js'
import { projectPrefs } from './aiprefs.js'
import { pickProject } from './route.js'
import { attachButton, attachList, bindAttach } from './attach.js'
import { answerSmallTalk, companionClick, companionHtml, moodButton, newsButton, mountCompanion, openTalk, quietButton, react } from './companion.js'
import { canDictate, insertText, rememberDictated, wasDictated } from '../../dictation/ui/index.js'
import { splitNewChat } from '../../dictation/shared/wake.js'
import { bindHead } from './headgrip.js'
import { mountVoice, voiceHtml } from './headvoice.js'
import { faceHtml } from '../shared/face.js'
import { PC, chatsOf, findPlace } from '../shared/place.js'
import { suggest } from '../shared/suggest.js'
import { chatCommand, pageCommand } from '../shared/command.js'

const AUTO = ''
const FOLLOW_MS = 400
const BEHIND_WAIT_MS = 200
const HIDDEN_WAIT_MS = 600
const RECENT_SHOWN = 3
let root = null
let voice = null
let projects = []
let loadingProjects = null
let target = AUTO
let isPicked = false
let place = { project: '', page: 'home' }
let followTimer = 0
let draft = ''
let lastIdea = ''
let busy = false
let files = null
const attached = []

const getProjects = () => projects
const nameOf = path => path === PC ? 'My PC' : getProjects().find(p => p.path === path)?.name || path.split('/').pop()

function windowPlace(el) {
  if (el.matches('.ppanel')) return el.matches('.biz-panel') ? {} : { project: el.dataset.project, isPc: !el.dataset.project }
  return { inside: getRunMeta(el.dataset.run)?.project || el.dataset.filePath }
}

function currentPlace() {
  const [page, arg = ''] = location.hash.replace(/^#\/?/, '').split('/')
  const windows = [$('#win-stage .dw-active'), $('#layer .drawer.docked'), $('#ppanel:not([hidden])')].filter(Boolean).map(windowPlace)
  return findPlace({ page: navPage(currentPage()), routeProject: ['design', 'media'].includes(page) ? decodeURIComponent(arg) : '', windows, projects })
}

function pageLink({ page }) {
  return state.apps.flatMap(app => app.nav || []).find(({ id }) => id === page) || { label: 'Home', icon: 'laptop' }
}

function placeLabel() {
  if (place.project) return `${icon(place.project === PC ? 'laptop' : 'folder')}${esc(nameOf(place.project))}`
  const { label, icon: glyph } = pageLink(place)
  return `${icon(glyph)}${esc(label)}`
}

export function setChatHeadProjects(list) {
  if (!Array.isArray(list)) return
  projects = list
  if (root?.classList.contains('open')) follow(true)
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
  const known = getProjects()
  const isKnown = [AUTO, PC].includes(target) || known.some(({ path }) => path === target)
  const list = [...known, ...(isKnown ? [] : [{ path: target, name: nameOf(target) }])].sort((a, b) => a.name.localeCompare(b.name))
  return `<option value="${AUTO}" ${target === AUTO ? 'selected' : ''}>Auto pick</option>
    <option value="${PC}" ${target === PC ? 'selected' : ''}>My PC</option>
    ${list.map(p => `<option value="${esc(p.path)}" ${target === p.path ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`
}

function recentHtml() {
  const { chats, isHere } = chatsOf(place, allRuns())
  if (!chats.length) return ''
  const rows = chats.slice(0, RECENT_SHOWN).map(r => `<button class="ch-run" data-chrun="${r.id}">${dot(r.agent)}<span class="ellipsis">${esc(r.title)}</span>${isHere && r.project === place.project ? '' : `<span class="chip">${esc(nameOf(r.project))}</span>`}</button>`)
  return `<div class="ch-place">${isHere ? placeLabel() : `${icon('history')}Recent`}</div>${rows.join('')}`
}

function ideasHtml() {
  const typed = draft.trim() === lastIdea ? '' : draft
  return suggest(place, { projects: getProjects(), runs: allRuns(), system: getSystem(), typed }).map(({ icon: glyph, text, fills }) => `<button type="button" class="ch-idea" data-chidea="${esc(text)}" ${fills ? 'data-fills' : ''} title="${esc(text.trim())}">${icon(glyph)}<span>${esc(text.trim())}</span></button>`).join('')
}

function paint(selector, html) {
  const box = root && $(selector, root)
  if (!box || box.painted === html) return
  box.painted = html
  box.innerHTML = html
}

const paintRecent = () => paint('.ch-recent', recentHtml())
const paintIdeas = () => paint('.ch-ideas', ideasHtml())

function paintChats() {
  paintRecent()
  paintIdeas()
}

function paintPlace() {
  $('.ch-target', root).innerHTML = targetOptions()
  paintChats()
}

function follow(force = false) {
  const next = currentPlace()
  if (!force && next.project === place.project && next.page === place.page) return
  place = next
  if (!isPicked) target = place.project || AUTO
  paintPlace()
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
      ${newsButton()}${quietButton()}
      <button class="btn sm icon" data-ch="close" title="Close" aria-label="Close">${icon('x')}</button>
    </div>
    <div class="ch-talk" aria-live="polite"></div>
    <div class="ch-ideas" role="group" aria-label="Ideas"></div>
    <div class="ch-recent"></div>
    <div class="ch-status" hidden></div>
    <form class="ch-form">
      ${attachList()}
      <div class="ch-box">
        <textarea rows="2" placeholder="Ask or give a task">${esc(draft)}</textarea>
        <div class="ch-bar">
          <div class="ch-tools">${attachButton()}</div>
          <select class="ch-target" title="Where to work" aria-label="Where to work">${targetOptions()}</select>
          <span class="sp"></span>
          <button type="button" class="btn sm icon ch-runai" data-ch="runai" title="Choose agent, model and options" aria-label="Run AI">${icon('sliders')}</button>
          <button class="btn primary sm icon ch-send" title="Send (Enter)" aria-label="Send">${icon('send')}</button>
        </div>
      </div>
    </form>
  </div>`
}

function toggle(open = !root.classList.contains('open')) {
  root.classList.toggle('open', open)
  state.ui.chatHeadOpen = open
  clearInterval(followTimer)
  if (!open) {
    isPicked = false
    return
  }
  ensureProjects()
  follow(true)
  followTimer = setInterval(follow, FOLLOW_MS)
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
  const out = await api('/api/runs', { method: 'POST', body: { project, prompt, spoken: wasDictated(prompt), attachments: files.paths(), agents: [agent], source: { kind: 'chathead', label: 'AION', page: place.page } } }).catch(e => {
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
  const page = !attached.length && pageCommand(prompt, openPages())
  if (page) {
    draft = ''
    $('textarea', root).value = ''
    setStatus('')
    toggle(false)
    react('happy', 2500)
    location.hash = `#/${page}`
    return
  }
  if (!attached.length && answerSmallTalk(prompt)) {
    draft = ''
    $('textarea', root).value = ''
    paintIdeas()
    return setStatus('')
  }
  busy = true
  if (target) return start(target, prompt)
  react('thinking', 4000)
  setStatus(`<div class="row" style="gap:6px"><span class="spin sm"></span>Picking project</div>`)
  await ensureProjects()
  const r = await pickProject(prompt, getProjects()).catch(e => ({ error: e.message }))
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
  toggle(false)
  openNewRun({ project: target, prompt, source: { kind: 'chathead', label: 'AION', page: place.page } })
}

function useIdea(text, fills) {
  const field = $('textarea', root)
  const typed = field.value.trim()
  draft = field.value = typed && typed !== lastIdea && !fills ? `${typed}\n${text}` : text
  lastIdea = text.trim()
  field.focus()
  paintIdeas()
}

const openPages = () => state.apps.flatMap(app => app.nav || []).filter(({ when }) => !when || state[when] !== false).map(({ id }) => id)

function addWords(text) {
  if (!root.classList.contains('open')) toggle(true)
  const field = $('textarea', root)
  field.setSelectionRange(field.value.length, field.value.length)
  insertText(field, text)
}

function openChat() {
  const shown = [$('#win-stage .run-drawer.dw-active'), $('#layer .run-drawer'), ...document.querySelectorAll('#win-stage .run-drawer:not(.dw-minimized)')]
  return shown.map(el => el?.dataset.run).find(id => id && getRunMeta(id))
}

const reply = (id, text, okText) => run(api(`/api/runs/${id}/reply`, { method: 'POST', body: { text, spoken: wasDictated(text) } }), okText).catch(() => react('worried', 4000))

function runChatCommand(text) {
  const command = chatCommand(text)
  if (!command) return false
  const id = openChat()
  if (id) reply(id, `/${command.name}`, command.done)
  else toast('Open a chat first', 'bad')
  return true
}

function runCall(said) {
  const { isNew, text } = splitNewChat(said)
  const id = !isNew && !pageCommand(text, openPages()) && !chatCommand(text) && openChat()
  if (id) reply(id, text)
  else runCommand(text)
}

async function takeCall({ id, text }) {
  if (!voice.canTake()) return
  await new Promise(resolve => setTimeout(resolve, document.hasFocus() ? 0 : document.hidden ? HIDDEN_WAIT_MS : BEHIND_WAIT_MS))
  const { ok } = await api('/api/dictation/wake/take', { method: 'POST', body: { id } })
  if (!ok) return voice.called('over')
  rememberDictated(text)
  voice.heard(text, runCall)
}

function runCommand(text) {
  if (runChatCommand(text)) return
  const isFree = !$('textarea', root).value.trim() && !attached.length && !busy
  addWords(text)
  if (isFree) send()
}

export function mountChatHead(host = document.body) {
  if (root?.isConnected) return
  root = document.createElement('div')
  root.className = 'chathead'
  root.innerHTML = `${panelHtml()}${companionHtml()}${voiceHtml()}<button class="ch-fab" title="AION" aria-label="AION">${faceHtml()}<span class="ch-count" hidden></span></button>`
  host.append(root)
  const ta = $('textarea', root)
  files = bindAttach({ button: $('.attach-btn', root), list: $('.attach-list', root), field: ta, items: attached })
  ta.addEventListener('input', () => {
    draft = ta.value
    paintIdeas()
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
  $('.ch-target', root).addEventListener('change', e => {
    target = e.target.value
    isPicked = true
  })
  root.addEventListener('click', e => {
    if (companionClick(e.target)) return
    const ch = e.target.closest('[data-ch]')?.dataset.ch
    if (ch === 'close') return toggle(false)
    if (ch === 'runai') return openCustomize()
    const pick = e.target.closest('[data-chpick]')
    if (pick && root.pendingPrompt && !busy) {
      busy = true
      const prompt = root.pendingPrompt
      root.pendingPrompt = null
      return start(pick.dataset.chpick, prompt)
    }
    const idea = e.target.closest('[data-chidea]')?.dataset
    if (idea) return useIdea(idea.chidea, 'fills' in idea)
    const runBtn = e.target.closest('[data-chrun]')
    if (runBtn) openRunDrawer(runBtn.dataset.chrun)
  })
  voice = mountVoice(root, { onCommand: runCommand, onLong: addWords })
  bindHead(root, {
    canTalk: canDictate,
    onTap: () => voice.isBusy() ? voice.tap() : toggle(),
    onTwice: () => voice.isBusy() || voice.long(),
    onHold: voice.hold,
    onAway: voice.away,
    onRelease: voice.release,
    onDrag: () => react('surprised', 1500)
  })
  mountCompanion(root, getProjects)
  ensureProjects()
  if (state.ui.chatHeadOpen) toggle(true)
}

export function openChatHead(project) {
  if (!root?.isConnected) return false
  if (project !== undefined) {
    target = project
    isPicked = true
  }
  toggle(true)
  return true
}

on('chatHeadOpen', el => openChatHead(el.dataset.project))

subscribe('wake', message => {
  if (!root?.isConnected || !voice) return
  if (message.problem) toast(message.problem, 'bad')
  if (message.state === 'heard') takeCall(message).catch(error => toast(error.message, 'bad'))
  else voice.called(message.state)
})
subscribe('run.update', paintChats)
subscribe('run.delete', paintChats)
addEventListener(CHAT_OPENED, () => root?.classList.contains('open') && toggle(false))
subscribe('changed', ({ topic }) => {
  if (topic === 'workspace' && root?.isConnected) {
    projects = []
    ensureProjects()
  }
})
