import { PC, isInside } from './place.js'

const MAX = 6
const RECENT_MS = 24 * 60 * 60 * 1000
const LOW_DISK = 0.1
const MIN_TYPED = 2
const CLIP = '…'
const MORNING = [5, 12]
const EVENING = 17

const idea = (icon, text) => ({ icon, text })

const TYPES = {
  circuit: [idea('cpu', 'Check the schematic and board'), idea('list', 'Make the parts list')],
  enclosure: [idea('box3d', 'Check the case for printing')],
  firmware: [idea('hammer', 'Build the firmware'), idea('cpu', 'Check the memory use')],
  flutter: [idea('check', 'Run the tests'), idea('phone', 'Check the app on a small phone')],
  expo: [idea('check', 'Run the tests'), idea('phone', 'Check the app on a small phone')],
  next: [idea('check', 'Run the tests'), idea('gauge', 'Make the pages load faster')],
  react: [idea('check', 'Run the tests'), idea('phone', 'Check the pages on a phone')],
  vite: [idea('check', 'Run the tests'), idea('phone', 'Check the pages on a phone')],
  node: [idea('check', 'Run the tests'), idea('box', 'Update old packages safely')],
  python: [idea('check', 'Run the tests'), idea('box', 'Update old packages safely')],
  flask: [idea('check', 'Run the tests'), idea('lock', 'Check the API security')],
  go: [idea('check', 'Run the tests')],
  rust: [idea('check', 'Run the tests')],
  android: [idea('hammer', 'Build the app')],
  xcode: [idea('hammer', 'Build the app')],
  docker: [idea('box', 'Make the Docker image smaller')]
}

const PROJECT = [idea('list', 'What is left to do?'), idea('book', 'Explain this project'), idea('wrench', 'Find and fix bugs'), idea('lock', 'Check the security')]

const PAGES = {
  home: [idea('bulb', 'What needs my attention today?')],
  ai: [idea('chart', 'Which agent did the most this week?'), idea('coins', 'How can I use fewer tokens?'), idea('sparkles', 'Which skills fit my work?')],
  business: [idea('trend', 'How are sales this week?'), idea('receipt', 'Which orders are waiting?'), idea('box', 'What is low in stock?')],
  studio: [idea('film', 'Make a one minute video about '), idea('music', 'Find free music for my video')],
  personal: [idea('file', 'Update my CV from my newest work'), idea('users', 'Prepare me for my next interview'), idea('clock', 'Which jobs should I follow up?')],
  backups: [idea('archive', 'Is my last backup fine?'), idea('disk', 'Which backups can I delete?')],
  settings: [idea('settings', 'Which settings should I change?'), idea('lock', 'Are my settings safe?')]
}

const COMPUTER = [idea('gauge', 'What is slowing this computer down?'), idea('disk', 'Free up disk space'), idea('download', 'Which apps need an update?'), idea('battery', 'What uses the most battery?')]

const titleOf = run => String(run.title || '').trim()
const timeOf = run => run.endedAt || run.createdAt || 0
const isLow = system => Boolean(system?.disk?.total) && system.disk.free / system.disk.total <= LOW_DISK

function gitIdeas(git, where = '') {
  if (!git) return []
  return [
    ...(git.conflicts ? [idea('merge', `Solve the merge conflicts${where}`)] : []),
    ...(git.changed ? [idea('diff', `Review my changes${where}`), idea('branch', `Commit my changes${where}`)] : []),
    ...(git.behind ? [idea('download', `Pull the new commits${where}`)] : []),
    ...(git.ahead ? [idea('upload', `Push my commits${where}`)] : [])
  ]
}

function failedIdeas(runs, now) {
  const last = runs.toSorted((a, b) => timeOf(b) - timeOf(a))[0]
  const isOpen = last?.status === 'failed' && now - timeOf(last) < RECENT_MS && titleOf(last)
  return isOpen ? [idea('alert', `Find out why “${titleOf(last)}” failed and finish it`)] : []
}

function repeatedIdeas(runs) {
  const counts = new Map()
  for (const title of runs.map(titleOf)) if (title && !title.endsWith(CLIP)) counts.set(title, (counts.get(title) || 0) + 1)
  return [...counts].filter(([, times]) => times > 1).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([title]) => idea('history', title))
}

function dayIdeas(now) {
  const hour = new Date(now).getHours()
  if (hour >= MORNING[0] && hour < MORNING[1]) return [idea('sun', 'Plan my day from my projects')]
  return hour >= EVENING ? [idea('moon', 'Sum up what was done today')] : []
}

function homeIdeas(projects, now) {
  const weight = ({ git }) => git ? (git.conflicts ? 1000 : 0) + (git.changed || 0) + (git.ahead || 0) + (git.behind || 0) : 0
  const busiest = projects.filter(weight).sort((a, b) => weight(b) - weight(a)).slice(0, 2)
  return [...PAGES.home, ...dayIdeas(now), ...busiest.flatMap(project => gitIdeas(project.git, ` in ${project.name}`).slice(0, 2))]
}

const unique = list => [...new Map(list.map(item => [item.text.trim().toLowerCase(), item])).values()]

function placeIdeas({ project, page }, { projects, runs, system, now }) {
  if (project === PC) {
    const list = isLow(system) ? [COMPUTER[1], ...COMPUTER] : COMPUTER
    return [...list, ...repeatedIdeas(runs.filter(run => run.project === PC))]
  }
  if (!project) {
    const isHome = page === 'home' || !PAGES[page]
    return [...(isHome ? [...failedIdeas(runs, now), ...homeIdeas(projects, now)] : PAGES[page]), ...(isLow(system) ? [COMPUTER[1]] : [])]
  }
  const { types = [], git } = projects.find(({ path }) => path === project) || {}
  const own = runs.filter(run => isInside(run.project || '', project))
  return [...failedIdeas(own, now), ...gitIdeas(git), ...types.flatMap(type => TYPES[type] || []), ...repeatedIdeas(own), ...PROJECT]
}

function matches(list, typed) {
  const words = typed.toLowerCase().split(/\s+/)
  const score = ({ text }) => {
    const plain = text.toLowerCase()
    if (plain.trim() === typed.toLowerCase()) return 0
    if (plain.startsWith(typed.toLowerCase())) return 2
    return words.every(word => plain.split(/[^\p{L}\p{N}]+/u).some(part => part.startsWith(word))) ? 1 : 0
  }
  return list.map(item => ({ ...item, fills: true, score: score(item) })).filter(item => item.score).sort((a, b) => b.score - a.score).map(({ score: _, ...item }) => item)
}

export function suggest(place, { projects = [], runs = [], system = null, typed = '', now = Date.now() } = {}) {
  const here = unique(placeIdeas(place, { projects, runs, system, now }))
  const text = typed.trim()
  if (text.length < MIN_TYPED) return here.slice(0, MAX)
  const before = runs.map(titleOf).filter(title => title && !title.endsWith(CLIP)).map(title => idea('history', title))
  const general = [...PROJECT, ...Object.values(TYPES).flat(), ...Object.values(PAGES).flat(), ...COMPUTER]
  const found = matches(unique([...here, ...before, ...general]), text)
  return (found.length ? found : here).slice(0, MAX)
}
