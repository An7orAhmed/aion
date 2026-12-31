import { lowLimits } from './limits.js'

const MIN = 60 * 1000
const HOUR = 60 * MIN
const REPEAT_MS = 4 * HOUR
const BREAK_MS = 2 * HOUR
const REMIND_MS = HOUR
const MANY_CHANGES = 10
const LOW_BATTERY = 0.2
const LOW_DISK = 0.08
const ACTIVE = new Set(['queued', 'running'])

const GREETINGS = [
  [5, ['Still up?', 'Hey, still going?']],
  [12, ['Good morning', 'Morning! Ready?']],
  [17, ['Good afternoon', 'Hey, nice afternoon']],
  [22, ['Good evening', 'Evening! Good to see you']],
  [24, ['Working late?', 'Hey, late night?']]
]

const TALK = {
  hello: /^(hi|hey|hello|yo|salam|good (morning|afternoon|evening|night)|হাই|হ্যালো|হেলো|সালাম|আসসালামু আলাইকুম)( there)?$/,
  news: /^(what('?s| is) (up|new|going on|happening)|any (news|updates?)|updates|news|(কি|কী) (খবর|চলছে|অবস্থা))$/,
  thanks: /^(thanks|thank you|thx|থ্যাংক ইউ|থ্যাঙ্ক ইউ|(অনেক )?ধন্যবাদ)( a lot| so much)?$/,
  praise: /^(great|nice|good job|well done|awesome|amazing|brilliant|you('?re| are) (the best|awesome|great))$/,
  love: /^(love you|i love you|miss you|missed you|you('?re| are) cute|cute)$/,
  play: /^(haha|hehe|lol|wink|boop|poke|surprise|cheer up|say cheese)$/,
  bye: /^(bye|goodbye|see ya|see you|good ?night|gn|take care)$/,
  tired: /^(i('?m| am) tired|so tired|exhausted|sleepy)$/,
  mood: /^(how are you( doing| today)?|how do you feel|কেমন আছো|কেমন আছেন|কেমন আছ)$/
}

const pick = (list, turn) => list[Math.abs(Math.trunc(turn)) % list.length]
const clip = text => (text = String(text || 'Chat').trim()).length > 40 ? `${text.slice(0, 39).trim()}…` : text
const count = (amount, word) => `${amount} ${word}${amount === 1 ? '' : 's'}`
const isActive = run => ACTIVE.has(run.status)
const openRun = run => ({ type: 'run', id: run.id })
const openProject = project => ({ type: 'project', id: project.path })

export const greeting = (now, turn = 0) => pick(GREETINGS.find(([end]) => new Date(now).getHours() < end)[1], turn)

export function smallTalk(text) {
  const plain = String(text || '').toLowerCase().replace(/’/g, "'").replace(/[!?.,।\s]+$/, '').replace(/[\s,]+(aion|আইওন|এআইওন)$/, '').trim()
  return Object.keys(TALK).find(kind => TALK[kind].test(plain)) || null
}

const askNews = run => ({ key: `ask:${run.id}:${run.asks.at(-1).id}`, icon: 'msg', mood: 'asking', text: `“${clip(run.title)}” needs your answer`, act: openRun(run) })
const failNews = run => ({ key: `failed:${run.id}`, icon: 'alert', mood: 'worried', text: `“${clip(run.title)}” failed. Take a look?`, act: openRun(run) })
const attentionNews = run => ({ key: `attention:${run.id}`, icon: 'eye', mood: 'worried', text: `“${clip(run.title)}” finished with a warning. Take a look?`, act: openRun(run) })
const doneNews = run => ({ key: `done:${run.id}`, icon: 'check', mood: 'happy', text: `“${clip(run.title)}” is done`, act: openRun(run) })

function workNews(runs, now) {
  if (!runs.length) return []
  const [first] = runs
  const minutes = Math.floor((now - (first.turnStartedAt || first.startedAt || first.createdAt)) / MIN)
  const text = runs.length > 1 ? `${count(runs.length, 'chat')} working right now` : `Working on “${clip(first.title)}”${minutes > 0 ? `, ${minutes} min` : ''}`
  return [{ key: `work:${first.id}`, icon: 'pulse', mood: 'busy', text, act: openRun(first) }]
}

function systemNews(system) {
  const { battery, disk } = system || {}
  const news = []
  if (battery && !battery.charging && battery.pct <= LOW_BATTERY) news.push({ key: 'battery', icon: 'battery', mood: 'worried', text: `Battery at ${Math.round(battery.pct * 100)}%. Plug in?` })
  if (disk?.total && disk.free / disk.total <= LOW_DISK) news.push({ key: 'disk', icon: 'disk', mood: 'worried', text: `Only ${Math.round(disk.free / disk.total * 100)}% disk left` })
  return news
}

const limitNews = (runs, quotas, now) => lowLimits(runs, quotas, now).map(item => ({ ...item, icon: 'gauge', mood: 'worried' }))

function planNews(plans, now) {
  const broken = plans.filter(({ state }) => state === false)
  const soon = plans.filter(({ kind, next }) => kind === 'reminder' && next > now && next - now <= REMIND_MS).sort((a, b) => a.next - b.next)
  return [
    ...broken.map(({ id, title }) => ({ key: `plan:${id}`, icon: 'alert', mood: 'worried', text: `“${clip(title)}” has a problem` })),
    ...soon.map(({ id, title, next }) => ({ key: `remind:${id}:${next}`, icon: 'clock', mood: 'calm', text: `In ${Math.ceil((next - now) / MIN)} min: ${clip(title)}` }))
  ]
}

function restNews(now, sessionStart) {
  if (new Date(now).getHours() < 5) return [{ key: 'late', icon: 'moon', mood: 'sleepy', text: 'It is late. Rest soon?' }]
  if (sessionStart > 0 && now - sessionStart >= BREAK_MS) return [{ key: 'break', icon: 'coffee', mood: 'tired', text: `${count(Math.floor((now - sessionStart) / HOUR), 'hour')} in. Short break?` }]
  return []
}

function gitNews(projects) {
  const most = field => projects.filter(project => project.git?.[field] > 0).sort((a, b) => b.git[field] - a.git[field])[0]
  const dirty = most('changed')
  const ahead = most('ahead')
  const news = []
  if (dirty?.git.changed >= MANY_CHANGES) news.push({ key: `dirty:${dirty.path}`, icon: 'branch', mood: 'calm', text: `${dirty.name} has ${count(dirty.git.changed, 'change')} to commit`, act: openProject(dirty) })
  if (ahead) news.push({ key: `ahead:${ahead.path}`, icon: 'branch', mood: 'calm', text: `${ahead.name} has ${count(ahead.git.ahead, 'commit')} to push`, act: openProject(ahead) })
  return news
}

export function newsOf({ now, runs, projects, system, since, sessionStart, quotas = {}, plans = [] }) {
  return [
    ...runs.filter(run => run.asks?.length).map(askNews),
    ...runs.filter(run => run.status === 'failed' && run.endedAt >= since).map(failNews),
    ...runs.filter(run => run.status === 'attention' && run.endedAt >= since).map(attentionNews),
    ...planNews(plans, now),
    ...limitNews(runs, quotas, now),
    ...systemNews(system),
    ...workNews(runs.filter(run => isActive(run) && !run.asks?.length), now),
    ...restNews(now, sessionStart),
    ...gitNews(projects)
  ]
}

export const isFresh = (key, said, now) => !(now - said[key] < REPEAT_MS)
export const nextNews = (news, said, now) => news.find(({ key }) => isFresh(key, said, now)) || null

export function eventNews(before, run) {
  if (!before) return null
  if ((run.asks?.length || 0) > (before.asks?.length || 0)) return askNews(run)
  if (!isActive(before)) return null
  if (run.status === 'done') return doneNews(run)
  if (run.status === 'attention') return attentionNews(run)
  return run.status === 'failed' ? failNews(run) : null
}

export function awayNews({ runs, since }) {
  const ended = runs.filter(run => run.status === 'done' && run.endedAt >= since)
  if (ended.length < 2) return ended.length ? doneNews(ended[0]) : null
  return { key: `away:${since}`, icon: 'check', mood: 'excited', text: `${count(ended.length, 'chat')} finished while you were away`, act: openRun(ended[0]) }
}

export function moodOf({ online, runs, isIdle, now, sessionStart }) {
  if (!online) return 'offline'
  if (runs.some(run => run.asks?.length)) return 'asking'
  const active = runs.filter(isActive).length
  if (active > 1) return 'focused'
  if (active === 1) return 'busy'
  if (isIdle) return 'sleepy'
  if (now && new Date(now).getHours() < 5) return 'tired'
  if (now && sessionStart && now - sessionStart >= BREAK_MS) return 'tired'
  return 'calm'
}
