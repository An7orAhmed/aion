import { eventNews, greeting, moodOf, newsOf, smallTalk } from '../../../ai-agents/shared/companion.js'
import { MOUTHS, faceHtml } from '../../../ai-agents/shared/face.js'
import { icon } from '../../../shell/ui/icons.js'
import { esc, richText } from './text.js'

const FAST_MS = 2000
const SLOW_MS = 8000
const NOTE_MS = 3500
const KEYBOARD_PX = 150
const PC = '~'
const ACTIVE = new Set(['queued', 'running'])
const view = document.querySelector('#view')
const note = document.querySelector('#note')
const $ = selector => view.querySelector(selector)
const visible = window.visualViewport
const fullSize = { width: 0, height: 0 }

const state = { tab: 'chat', chats: [], projects: [], open: null, chat: null, target: '', find: '', online: true, isSending: false, waiting: '' }
let timer = 0
let noteTimer = 0
let shownSign = ''

async function api(path, body) {
  const res = await fetch(`/api/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify(body) } : {})
  const data = await res.json().catch(() => ({ error: 'AION did not answer' }))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong'), { status: res.status })
  return data
}

function tell(text) {
  clearTimeout(noteTimer)
  note.textContent = text
  note.hidden = false
  noteTimer = setTimeout(() => (note.hidden = true), NOTE_MS)
}

const nameOf = path => path === PC ? 'My PC' : state.projects.find(project => project.path === path)?.name || path.split('/').pop()
const ago = at => {
  const minutes = Math.floor((Date.now() - at) / 60000)
  if (minutes < 1) return 'now'
  return minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`
}
const statusOf = chat => chat.asks.length ? 'ask' : ACTIVE.has(chat.status) ? 'live' : ['failed', 'interrupted'].includes(chat.status) ? 'bad' : 'done'

const chatRow = chat => `<button class="row" data-open="${esc(chat.id)}"><i class="dot ${statusOf(chat)}"></i><span class="grow"><b>${esc(chat.title)}</b><small>${esc(nameOf(chat.project))}${chat.asks.length ? ' · Needs you' : ''}</small></span><time>${ago(chat.endedAt || chat.createdAt)}</time></button>`

function projectRow({ path, name, git }) {
  const live = state.chats.filter(chat => chat.project === path && ACTIVE.has(chat.status)).length
  const facts = [git?.branch, git?.changed && `${git.changed} changed`, git?.ahead && `${git.ahead} to push`].filter(Boolean).join(' · ')
  return `<button class="row" data-project="${esc(path)}"><span class="glyph">${icon('folder')}</span><span class="grow"><b>${esc(name)}</b><small>${esc(facts || path)}</small></span>${live ? `<i class="dot live"></i>` : ''}${icon('right')}</button>`
}

const askHtml = ask => ask.kind === 'question'
  ? `<form class="ask" data-ask="${esc(ask.id)}">${ask.questions.map(({ question, options, multiSelect, secret }) => `<fieldset ${multiSelect ? 'data-multi' : ''}><legend>${esc(question)}</legend>${options.map(({ label, description }) => `<button type="button" class="option" data-option="${esc(label)}"><b>${esc(label)}</b><small>${esc(description)}</small></button>`).join('')}<input type="${secret ? 'password' : 'text'}" placeholder="Other" autocomplete="off"></fieldset>`).join('')}<button class="main">Send</button></form>`
  : `<div class="ask" data-ask="${esc(ask.id)}"><b>${esc(ask.name === 'ExitPlanMode' ? 'Plan ready' : `Allow ${ask.name}?`)}</b><pre>${esc(ask.text)}</pre><div class="pair"><button data-allow="">Deny</button><button class="main" data-allow="1">Allow</button></div></div>`

const messageHtml = ({ kind, text, count }) => kind === 'steps' ? `<div class="steps">${icon('settings')}${count} step${count === 1 ? '' : 's'}</div>`
  : kind === 'user' || kind === 'answer' ? `<div class="msg mine">${esc(text)}</div>`
    : `<div class="msg ${kind === 'error' ? 'bad' : ''}">${richText(text)}</div>`

const world = () => ({ now: Date.now(), runs: state.chats, projects: state.projects, system: null, since: Date.now() - 3600000, sessionStart: Date.now() })
const newsHtml = () => newsOf(world()).filter(item => item.act).slice(0, 3).map(({ icon: glyph, text, act }) => `<button class="news" ${act.type === 'run' ? `data-open="${esc(act.id)}"` : `data-project="${esc(act.id)}"`}>${icon(glyph)}<span>${esc(text)}</span></button>`).join('')

const tabsHtml = () => `<nav>${[['chat', 'msg', 'Chat'], ['projects', 'folder', 'Projects']].map(([id, glyph, label]) => `<button data-tab="${id}" class="${state.tab === id ? 'on' : ''}" ${state.tab === id ? 'aria-current="page"' : ''}>${icon(glyph)}${label}</button>`).join('')}</nav>`
const composerHtml = hint => `<form class="composer"><textarea rows="1" placeholder="${hint}" aria-label="Message" enterkeyhint="send"></textarea><button class="send" aria-label="Send">${icon('send')}</button></form>`

function homeHtml() {
  return `<section class="page chat"><div class="scroll">
      <div class="hello"><span class="orb">${faceHtml()}</span><h1 id="line">${greeting(Date.now(), new Date().getDate())}</h1><div id="news"></div></div>
      <div id="chats"></div>
    </div>
    <div id="pick"></div>
    <button class="target" data-tab="projects" id="target"></button>
    ${composerHtml('Ask or give a task')}</section>${tabsHtml()}`
}
const threadHtml = () => `<section class="page chat"><header><button data-back aria-label="Back">${icon('left')}</button><span class="grow"><b id="title"></b><small id="place"></small></span><button id="stop" data-stop hidden>${icon('stop')}Stop</button></header>
    <div class="scroll" id="thread"></div><div id="asks"></div>${composerHtml('Reply')}</section>${tabsHtml()}`
const projectsHtml = () => `<section class="page"><header><input type="search" id="find" placeholder="Find project" aria-label="Find project" value="${esc(state.find)}"></header><div class="scroll" id="projects"></div></section>${tabsHtml()}`

function setHtml(selector, html) {
  const el = $(selector)
  if (el && el.shownHtml !== html) {
    el.innerHTML = html
    el.shownHtml = html
  }
}

function paintHome() {
  const mood = moodOf({ online: state.online, runs: state.chats, isIdle: false })
  $('.orb').dataset.mood = mood
  $('.face-mouth').setAttribute('d', MOUTHS[mood])
  setHtml('#news', newsHtml())
  setHtml('#chats', state.chats.map(chatRow).join(''))
  setHtml('#target', `${icon(state.target === PC ? 'laptop' : 'folder')}${esc(state.target ? nameOf(state.target) : 'Auto pick project')}`)
}

function paintThread() {
  const { chat, messages } = state.chat || {}
  if (!chat) return setHtml('#thread', '<div class="spin"></div>')
  const box = $('#thread')
  const isLow = !box.shownHtml || box.scrollHeight - box.scrollTop - box.clientHeight < 80
  $('#title').textContent = chat.title
  $('#place').textContent = nameOf(chat.project)
  const isLive = ACTIVE.has(chat.status)
  $('#stop').hidden = !isLive
  const before = box.shownHtml
  setHtml('#thread', messages.map(messageHtml).join('') + (isLive && !chat.asks.length ? '<div class="typing"><i></i><i></i><i></i></div>' : ''))
  if (isLow && box.shownHtml !== before) box.scrollTop = box.scrollHeight
  setHtml('#asks', chat.asks.map(askHtml).join(''))
}

function paintProjects() {
  const find = state.find.toLowerCase()
  const list = state.projects.filter(({ name, path }) => `${name} ${path}`.toLowerCase().includes(find))
  setHtml('#projects', list.map(projectRow).join('') || `<p class="empty">${state.projects.length ? 'No match' : 'No projects yet'}</p>`)
}

function paint() {
  const screen = state.tab === 'projects' ? 'projects' : state.open ? 'thread' : 'home'
  if (screen !== shownSign) {
    shownSign = screen
    view.innerHTML = { projects: projectsHtml, thread: threadHtml, home: homeHtml }[screen]()
  }
  if (screen === 'projects') paintProjects()
  else if (screen === 'thread') paintThread()
  else paintHome()
}

function pairScreen(problem = '') {
  clearTimeout(timer)
  shownSign = 'pair'
  const code = location.hash.slice(1)
  view.innerHTML = `<form class="join"><span class="orb">${faceHtml()}</span><h1>Pair this phone</h1><p>On the computer: Settings, Phone, Show code</p><input id="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" aria-label="Code" value="${/^\d{6}$/.test(code) ? code : ''}"><button class="main">Pair</button><p class="bad" role="alert">${esc(problem)}</p></form>`
  if (code) history.replaceState(null, '', '/')
}

const phoneName = () => /iPhone|iPad/.exec(navigator.userAgent)?.[0] || (/Android/.test(navigator.userAgent) ? 'Android phone' : 'Browser')

function goOn(error) {
  if (error.status === 401) return pairScreen()
  if (error.status) return tell(error.message)
  state.online = false
  tell('AION is not reachable')
}

async function refresh() {
  clearTimeout(timer)
  const { open } = state
  try {
    const [home, chat] = await Promise.all([api('home'), open ? api(`chats/${open}`) : null])
    if (state.chats.length) {
      const before = new Map(state.chats.map(item => [item.id, item]))
      const news = home.chats.filter(item => item.id !== open).map(item => eventNews(before.get(item.id), item)).find(Boolean)
      if (news) tell(news.text)
    }
    Object.assign(state, home, { online: true })
    if (open === state.open) state.chat = chat
    paint()
  } catch (error) {
    goOn(error)
    if (error.status === 401) return
    if (error.status === 404 && open) state.open = null
    if (shownSign && shownSign !== 'pair') paint()
  }
  clearTimeout(timer)
  if (!document.hidden) timer = setTimeout(refresh, state.chats.some(chat => ACTIVE.has(chat.status)) ? FAST_MS : SLOW_MS)
}

function openChat(id) {
  if (state.open !== id) shownSign = ''
  Object.assign(state, { tab: 'chat', open: id, chat: null })
  paint()
  return refresh()
}

async function act(path, body) {
  try {
    const result = await api(path, body)
    return result
  } catch (error) {
    goOn(error)
    return null
  }
}

function chatLocally(text) {
  const kind = smallTalk(text)
  if (!kind) return false
  const news = newsOf(world())
  $('#line').textContent = { hello: greeting(Date.now(), Date.now() / 60000), news: news.length ? 'Here is what is going on' : 'All quiet. Nothing needs you', thanks: 'Any time!', mood: 'All good here' }[kind]
  $('.scroll').scrollTop = 0
  return true
}

async function start(text, project) {
  const result = await act('chats', { text, project })
  if (!result) return false
  if (result.candidates) {
    state.waiting = text
    setHtml('#pick', `<b>Which one?</b>${result.candidates.map(path => `<button data-pick="${esc(path)}">${esc(nameOf(path))}</button>`).join('')}`)
    return true
  }
  setHtml('#pick', '')
  openChat(result.id)
  return true
}

async function send(form) {
  const field = form.querySelector('textarea')
  const text = field.value.trim()
  if (!text || state.isSending) return
  const { open } = state
  if (!open && chatLocally(text)) return (field.value = '')
  state.isSending = true
  form.classList.add('busy')
  const isSent = open ? await act(`chats/${open}/reply`, { text }) : await start(text, state.target)
  state.isSending = false
  form.classList.remove('busy')
  if (!isSent) return
  field.value = ''
  grow(field)
  if (open) {
    const box = $('#thread')
    if (box) box.scrollTop = box.scrollHeight
    refresh()
  }
}

async function answer(card, body) {
  card.querySelectorAll('button').forEach(button => (button.disabled = true))
  const isSent = await act(`chats/${state.open}/answer`, { askId: card.dataset.ask, ...body })
  if (isSent) return refresh()
  card.querySelectorAll('button').forEach(button => (button.disabled = false))
}

function grow(field) {
  field.style.height = 'auto'
  field.style.height = `${Math.min(field.scrollHeight, 140)}px`
}

function fitKeyboard() {
  const { width, height, pageTop, scale } = visible
  if (scale > 1.01) return
  if (width !== fullSize.width) Object.assign(fullSize, { width, height })
  fullSize.height = Math.max(fullSize.height, height)
  const isOpen = Boolean(document.activeElement?.matches('input, textarea')) && fullSize.height - height > KEYBOARD_PX
  const thread = $('#thread')
  const isLow = thread && thread.scrollHeight - thread.scrollTop - thread.clientHeight < 80
  view.classList.toggle('keyboard', isOpen)
  view.style.height = isOpen ? `${height}px` : ''
  view.style.translate = isOpen ? `0 ${pageTop}px` : ''
  if (isLow) thread.scrollTop = thread.scrollHeight
}

view.addEventListener('click', event => {
  const el = event.target.closest('button')
  if (!el) return
  const { tab, open, project, pick, option, allow } = el.dataset
  if (tab) {
    if (tab === 'chat' && state.tab === 'chat') state.open = null
    state.tab = tab
    return paint()
  }
  if (open) return openChat(open)
  if (project) {
    Object.assign(state, { tab: 'chat', open: null, target: state.target === project && state.tab === 'projects' ? '' : project })
    paint()
    return $('textarea').focus()
  }
  if (pick) return start(state.waiting, pick)
  if (option !== undefined) {
    const group = el.closest('fieldset')
    if (!('multi' in group.dataset)) group.querySelectorAll('.option').forEach(other => other !== el && other.classList.remove('on'))
    return el.classList.toggle('on')
  }
  if (allow !== undefined) return answer(el.closest('.ask'), { allow: Boolean(allow) })
  if ('back' in el.dataset) {
    state.open = null
    return paint()
  }
  if ('stop' in el.dataset) return act(`chats/${state.open}/stop`, {}).then(refresh)
})
view.addEventListener('submit', async event => {
  event.preventDefault()
  const form = event.target
  if (form.matches('.composer')) return send(form)
  if (form.matches('.ask')) {
    const answers = [...form.querySelectorAll('fieldset')].map(group => [...[...group.querySelectorAll('.option.on')].map(option => option.dataset.option), group.querySelector('input').value.trim()].filter(Boolean))
    return answers.some(list => list.length) ? answer(form, { answers }) : tell('Pick an answer')
  }
  try {
    await api('pair', { code: $('#code').value.trim(), name: phoneName() })
    shownSign = ''
    view.innerHTML = '<div class="spin"></div>'
    refresh()
  } catch (error) {
    pairScreen(error.message)
  }
})
view.addEventListener('input', ({ target }) => {
  if (target.matches('textarea')) grow(target)
  if (target.id === 'find') {
    state.find = target.value
    paintProjects()
  }
})
view.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || !event.target.matches('.composer textarea')) return
  event.preventDefault()
  event.target.form.requestSubmit()
})
document.addEventListener('visibilitychange', () => document.hidden || shownSign === 'pair' || refresh())
if (visible) {
  visible.addEventListener('resize', fitKeyboard)
  visible.addEventListener('scroll', fitKeyboard)
  fitKeyboard()
}
view.innerHTML = '<div class="spin"></div>'
refresh()
