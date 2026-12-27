import { icon } from '../../shell/ui/icons.js'
import { $, api, esc } from '../../shell/ui/core.js'
import { handlers } from '../../shell/ui/shared.js'
import { subscribe, allRuns, getSystem, ACTIVE } from '../../shell/ui/live.js'
import { awayNews, eventNews, greeting, isFresh, moodOf, newsOf, nextNews, smallTalk } from '../shared/companion.js'
import { runsInUse } from '../shared/limits.js'
import { MOUTHS } from '../shared/face.js'
import { openRunDrawer } from './runs.js'

const KEY = 'aion.companion'
const BEAT_MS = 30 * 1000
const IDLE_MS = 4 * 60 * 1000
const AWAY_MS = 30 * 60 * 1000
const CHAT_GAP_MS = 12 * 60 * 1000
const HELLO_WAIT_MS = 1200
const SHOW_MS = 9000
const ASK_SHOW_MS = 30000
const OUTSIDE_MS = 5 * 60 * 1000
const REACT_MS = 6000
const KEEP_SAID_MS = 24 * 60 * 60 * 1000
const LOOK_PX = 3
const MOOD_LINES = { calm: 'All good here', busy: 'Busy and happy', asking: 'Waiting for you', sleepy: 'A bit sleepy', offline: 'Lost the connection' }

const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {}
  } catch {
    return {}
  }
}

const memory = { lastSeen: 0, sessionStart: 0, lastSpoke: 0, isQuiet: false, said: {}, ...read() }
const known = new Map()
let root = null
let getProjects = () => []
let online = document.documentElement.dataset.live === 'on'
let lastMove = Date.now()
let reaction = null
let reactTimer = 0
let hideTimer = 0
let helloTimer = 0
let lookFrame = 0
let shown = null
let rows = []
let outsideAt = 0
const outside = { quotas: {}, plans: [] }

function save() {
  const now = Date.now()
  memory.said = Object.fromEntries(Object.entries(memory.said).filter(([, at]) => now - at < KEEP_SAID_MS))
  try {
    localStorage.setItem(KEY, JSON.stringify(memory))
  } catch {}
}

const isHere = () => Boolean(root?.isConnected) && !document.hidden
const isOpen = () => root.classList.contains('open')
const endSentence = text => /[?!]$/.test(text) ? text : `${text}.`
const turn = () => Math.floor(Date.now() / 60000)
const world = (since = memory.sessionStart) => ({ now: Date.now(), runs: allRuns(), projects: getProjects(), system: getSystem(), since, sessionStart: memory.sessionStart, ...outside })
const mood = () => moodOf({ online, runs: allRuns(), isIdle: Date.now() - lastMove > IDLE_MS })

export const companionHtml = () => `<div class="ch-bubble" role="status" aria-live="polite" hidden></div>`
export const quietButton = () => `<button class="btn sm icon ch-quiet" data-ch="quiet">${icon('bell')}</button>`

function paintFace() {
  if (!root?.isConnected) return
  const now = reaction || mood()
  if (root.dataset.mood !== now) {
    root.dataset.mood = now
    $('.face-mouth', root).setAttribute('d', MOUTHS[now])
  }
  const working = allRuns().filter(run => ACTIVE.has(run.status)).length
  const badge = $('.ch-count', root)
  badge.textContent = working || ''
  badge.hidden = !working
}

function react(next) {
  clearTimeout(reactTimer)
  reaction = next
  paintFace()
  reactTimer = setTimeout(() => {
    reaction = null
    paintFace()
  }, REACT_MS)
}

function hide() {
  clearTimeout(hideTimer)
  shown = null
  const bubble = root && $('.ch-bubble', root)
  if (bubble) bubble.hidden = true
}

function hideLater() {
  clearTimeout(hideTimer)
  if (shown) hideTimer = setTimeout(hide, shown.mood === 'asking' ? ASK_SHOW_MS : SHOW_MS)
}

function say(item) {
  if (!item || !isHere() || memory.isQuiet || isOpen()) return
  const now = Date.now()
  shown = item
  memory.lastSpoke = now
  memory.said[item.key] = now
  save()
  if (item.mood) react(item.mood)
  const bubble = $('.ch-bubble', root)
  bubble.innerHTML = `<button class="ch-say" data-ch="act">${esc(item.text)}${item.act ? icon('right') : ''}</button><button class="ch-hush" data-ch="hush" title="Close" aria-label="Close">${icon('x')}</button>`
  bubble.hidden = false
  bubble.style.animation = 'none'
  bubble.getBoundingClientRect()
  bubble.style.animation = ''
  hideLater()
}

function act(item) {
  hide()
  if (item?.act?.type === 'run') return openRunDrawer(item.act.id)
  if (item?.act?.type === 'project') return handlers.homeOpen?.({ dataset: { path: item.act.id } })
  return handlers.chatHeadOpen?.({ dataset: {} })
}

async function loadQuota(agent) {
  const data = await api(`/api/quotas?agent=${agent}`).catch(() => null)
  if (data) outside.quotas[agent] = data[agent]
}

async function loadPlans() {
  outside.plans = await api('/api/schedule/brief').catch(() => outside.plans)
}

function loadOutside() {
  const now = Date.now()
  if (now - outsideAt < OUTSIDE_MS) return
  outsideAt = now
  loadPlans()
  for (const { agent } of runsInUse(allRuns(), now)) loadQuota(agent)
}

function arrive() {
  if (!isHere()) return
  const now = Date.now()
  const since = memory.lastSeen
  const isBack = now - since >= AWAY_MS
  if (isBack) memory.sessionStart = now
  memory.lastSeen = now
  save()
  const missed = since ? awayNews(world(since)) : null
  const news = missed && isFresh(missed.key, memory.said, now) ? missed : null
  if (!isBack) return say(news)
  const hello = greeting(now, turn())
  if (!since) return say({ key: 'hello', mood: 'happy', text: `${endSentence(hello)} I am AION. Ask me anything` })
  const next = news || nextNews(newsOf(world(since)), memory.said, now)
  if (next) memory.said[next.key] = now
  say({ key: 'hello', mood: next?.mood || 'happy', text: `${endSentence(hello)} ${next?.text || 'All quiet here'}`, act: next?.act })
}

function arriveSoon() {
  clearTimeout(helloTimer)
  if (isHere()) loadOutside()
  helloTimer = setTimeout(arrive, HELLO_WAIT_MS)
}

function beat() {
  if (!isHere()) return
  paintFace()
  const now = Date.now()
  if (now - lastMove > IDLE_MS) return
  loadOutside()
  if (now - memory.lastSeen >= AWAY_MS) return arrive()
  memory.lastSeen = now
  save()
  if (!shown && now - memory.lastSpoke >= CHAT_GAP_MS) say(nextNews(newsOf(world()), memory.said, now))
}

function look({ clientX, clientY }) {
  const wasIdle = Date.now() - lastMove > IDLE_MS
  lastMove = Date.now()
  if (wasIdle) beat()
  if (lookFrame || !isHere()) return
  lookFrame = requestAnimationFrame(() => {
    lookFrame = 0
    const face = root?.isConnected && $('.ch-fab', root)
    if (!face) return
    const box = face.getBoundingClientRect()
    const dx = clientX - box.left - box.width / 2
    const dy = clientY - box.top - box.height / 2
    const far = Math.max(Math.hypot(dx, dy), 60)
    face.style.setProperty('--look-x', `${(dx / far * LOOK_PX).toFixed(2)}px`)
    face.style.setProperty('--look-y', `${(dy / far * LOOK_PX).toFixed(2)}px`)
  })
}

function paintQuiet() {
  const button = $('.ch-quiet', root)
  const label = memory.isQuiet ? 'Updates are off' : 'Updates are on'
  button.classList.toggle('off', memory.isQuiet)
  button.title = label
  button.setAttribute('aria-label', label)
  button.setAttribute('aria-pressed', String(!memory.isQuiet))
}

function talk(line, list = []) {
  rows = list
  const box = $('.ch-talk', root)
  box.innerHTML = `<b>${esc(line)}</b>${list.map((item, index) => `<button class="ch-news ${item.mood}" data-chnews="${index}" ${item.act ? '' : 'disabled'}>${icon(item.icon)}<span class="ellipsis">${esc(item.text)}</span></button>`).join('')}`
}

function tellNews() {
  const news = newsOf(world()).slice(0, 4)
  const now = Date.now()
  for (const item of news) memory.said[item.key] = now
  save()
  talk(news.length ? 'Here is what is going on' : 'All quiet. Nothing needs you', news)
}

export function openTalk() {
  hide()
  const hello = greeting(Date.now(), turn())
  const news = newsOf(world()).slice(0, 2)
  talk(hello, news)
}

export function answerSmallTalk(text) {
  const kind = smallTalk(text)
  if (!kind) return false
  if (kind === 'news') tellNews()
  if (kind === 'hello') openTalk()
  if (kind === 'thanks') talk('Any time!')
  if (kind === 'mood') talk(MOOD_LINES[mood()])
  react(kind === 'thanks' || kind === 'hello' ? 'happy' : mood())
  return true
}

export function companionClick(target) {
  const news = target.closest('[data-chnews]')
  if (news) {
    act(rows[news.dataset.chnews])
    return true
  }
  const action = target.closest('[data-ch]')?.dataset.ch
  if (action === 'act') act(shown)
  else if (action === 'hush') hide()
  else if (action === 'news') tellNews()
  else if (action === 'quiet') {
    memory.isQuiet = !memory.isQuiet
    save()
    paintQuiet()
  } else return false
  return true
}

export function mountCompanion(host, projects) {
  root = host
  getProjects = projects
  shown = null
  const bubble = $('.ch-bubble', root)
  bubble.addEventListener('mouseenter', () => clearTimeout(hideTimer))
  bubble.addEventListener('mouseleave', hideLater)
  $('.ch-fab', root).addEventListener('mouseenter', () => !reaction && mood() !== 'offline' && react('happy'))
  paintQuiet()
  paintFace()
  if (online) arriveSoon()
}

function runChanged({ run }) {
  const news = eventNews(known.get(run.id), run)
  known.set(run.id, run)
  paintFace()
  say(news)
}

subscribe('hello', ({ runs = [] }) => {
  known.clear()
  for (const run of runs) known.set(run.id, run)
  arriveSoon()
})
subscribe('run.update', runChanged)
subscribe('run.delete', ({ id }) => {
  known.delete(id)
  paintFace()
})
subscribe('schedule', loadPlans)
subscribe('changed', ({ topic, agent }) => topic === 'quotas' && agent in outside.quotas && loadQuota(agent))
subscribe('connection', message => {
  online = message.online
  paintFace()
})
document.addEventListener('pointermove', look, { passive: true })
document.addEventListener('keydown', () => (lastMove = Date.now()), { passive: true })
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return
  lastMove = Date.now()
  arriveSoon()
})
setInterval(beat, BEAT_MS)
