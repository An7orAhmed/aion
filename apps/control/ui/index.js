import { icon } from '../../shell/ui/icons.js'
import { $, api, esc } from '../../shell/ui/core.js'
import { POPOUT } from '../../shell/ui/dockwin.js'
import { subscribe } from '../../shell/ui/live.js'
import { AI_TABS, handlers, openFile, state } from '../../shell/ui/shared.js'
import { openRunDrawer } from '../../ai-agents/ui/runs.js'
import { riskOf } from '../shared/risk.js'
import { factsOf, look, pageNow, pick } from './find.js'

const FREE_MS = 10 * 60 * 1000
const SETTLE_MS = 400
const OPEN_MS = 8000
const PAGE = crypto.randomUUID()
let seen = document.hasFocus() ? Date.now() : 0
let freeUntil = 0
let question = null

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const answer = (id, body) => api('/api/control/answer', { method: 'POST', body: { id, page: PAGE, ...body } })

async function until(check, problem) {
  for (const end = Date.now() + OPEN_MS; Date.now() < end; await pause(60)) if (check()) return
  throw new Error(problem)
}

function closeQuestion(value) {
  if (!question) return
  const { box, target, resolve } = question
  question = null
  box.remove()
  target.classList.remove('ctl-target')
  resolve(value)
}

function askUser(id, target, what, canFree) {
  if (question) throw new Error('The user still has a question open')
  target.scrollIntoView({ block: 'center' })
  target.classList.add('ctl-target')
  const box = document.createElement('div')
  box.className = 'ctl-ask'
  box.setAttribute('role', 'alertdialog')
  box.setAttribute('aria-label', 'AION asks')
  box.innerHTML = `<div class="ctl-what">${icon('aion')}<span>${what}</span></div><div class="ctl-buttons"><button class="btn sm" data-ctl="no">No</button>${canFree ? `<button class="btn sm" data-ctl="free">${icon('clock')}10 min</button>` : ''}<button class="btn sm primary" data-ctl="yes">Allow</button></div>`
  const said = new Promise(resolve => (question = { id, box, target, resolve }))
  box.addEventListener('click', event => {
    const choice = event.target.closest('[data-ctl]')?.dataset.ctl
    if (!choice || !event.isTrusted) return
    if (choice === 'free') freeUntil = Date.now() + FREE_MS
    closeQuestion(choice !== 'no')
  })
  document.body.append(box)
  return said
}

async function allowed(id, target, verb, more = '') {
  const facts = factsOf(target)
  const risk = riskOf(facts)
  if (risk === 'free' || (risk === 'ask' && Date.now() < freeUntil)) return
  await answer(id, { waits: true })
  const isYes = await askUser(id, target, `${verb} <b>${esc(facts.label || 'this')}</b>${more ? ` → ${esc(more)}` : ''}`, risk === 'ask')
  if (!isYes) throw new Error('The user said no. Do not try another way, ask them')
  const now = factsOf(target)
  if (!target.isConnected || now.label !== facts.label || now.act !== facts.act) throw new Error('The page changed while the user was thinking, look again')
}

async function openPage(page) {
  const name = page.replace(/^#?\//, '')
  const known = new Set(['home', ...AI_TABS.map(([id]) => id), ...state.apps.flatMap(app => app.nav || []).filter(({ when }) => !when || state[when] !== false).map(({ id }) => id)])
  if (!/^[\w-]+(\/[\w%.~-]+)*$/.test(name) || !known.has(name.split('/')[0])) throw new Error(`No page "${page}". Pages: ${[...known].join(', ')}`)
  location.hash = `#/${name}`
  await pause(SETTLE_MS)
}

async function openProject(path, tab) {
  const { projects } = await api('/api/workspace')
  const project = projects.find(item => item.path === path)
  if (!project) throw new Error(`No project ${path}. projects.list shows them`)
  if (pageNow().page !== 'home') location.hash = '#/home'
  await until(() => $('#main .home') && $('#ppanel'), 'Home did not open')
  const isOpen = () => {
    const panel = $('#ppanel')
    return panel && !panel.hidden && panel.dataset.project === path || Boolean($(`#win-stage [data-project="${CSS.escape(path)}"]`))
  }
  const end = Date.now() + OPEN_MS
  while (!isOpen() && Date.now() < end) {
    handlers.homeOpen({ dataset: { path, ...(tab ? { tab } : {}) } })
    await pause(150)
  }
  if (!isOpen()) throw new Error('The project did not open')
}

const OPS = {
  look: (id, input) => look(input),
  open: async (id, { page, project, tab, chat, file }) => {
    if ([page, project, chat, file].filter(Boolean).length !== 1) throw new Error('Give one of page, project, chat or file')
    if (page) await openPage(page)
    if (project) await openProject(project, tab)
    if (chat) await openRunDrawer(chat)
    if (file) await openFile(file, { readonly: true, newWindow: true })
    return { opened: page || project || chat || file, ...pageNow() }
  },
  press: async (id, { target }) => {
    const el = pick(target)
    const { label } = factsOf(el)
    await allowed(id, el, 'Press')
    el.focus()
    el.click()
    await pause(SETTLE_MS)
    return { pressed: label, ...pageNow() }
  },
  write: async (id, { target, text }) => {
    const el = pick(target)
    const { label, kind } = factsOf(el)
    if (!['text', 'number', 'choice', 'color'].includes(kind)) throw new Error(`"${label}" is a ${kind}, use control.press`)
    const option = kind === 'choice' && [...el.options].find(item => item.text.trim().toLowerCase() === text.trim().toLowerCase() || item.value === text)
    if (kind === 'choice' && !option) throw new Error(`Choices: ${[...el.options].map(item => item.text.trim()).join(', ')}`)
    await allowed(id, el, 'Set', text.slice(0, 80))
    el.focus()
    if (option) el.value = option.value
    else el.value = text
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }))
    await pause(SETTLE_MS)
    return { written: label, ...pageNow() }
  }
}

async function work({ id, step, page, op, input }) {
  if (step === 'who') return answer(id, { claim: { seen, isShown: !document.hidden } })
  if (step === 'end') return question?.id === id && closeQuestion(false)
  if (page !== PAGE) return
  try {
    await answer(id, { result: await OPS[op](id, input) })
  } catch (error) {
    await answer(id, { error: error.message })
  }
}

if (!POPOUT) {
  subscribe('control', message => work(message).catch(console.error))
  for (const type of ['pointerdown', 'keydown', 'focus']) addEventListener(type, () => (seen = Date.now()), { passive: true, capture: true })
}
