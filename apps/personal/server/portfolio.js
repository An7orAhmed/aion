import path from 'node:path'
import { expand, httpError } from '../../../core/files.js'
import { hasRoom } from '../shared/picks.js'
import { sameCode } from './repo.js'

const FRESH_MS = 10 * 60 * 1000
const ONLINE_MS = 6 * 60 * 60 * 1000
const PICKS_MAX = 60
const FIELDS = ['name', 'about', 'stack', 'link', 'code', 'status']

const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '')

function refresh(entry, facts) {
  const before = entry.auto || {}
  let isNew = false
  for (const key of FIELDS) {
    if (!same(entry[key], before[key]) || same(entry[key], facts[key])) continue
    entry[key] = facts[key]
    isNew = true
  }
  entry.auto = Object.fromEntries(FIELDS.map(key => [key, facts[key]]))
  return isNew
}

function spread(data, id, now) {
  for (const cv of data.cvs || []) {
    if (cv.job) continue
    if (cv.projects?.length && cv.projects.length < PICKS_MAX && !cv.projects.includes(id)) cv.projects.push(id)
    cv.changed = now
  }
  for (const letter of data.letters || []) {
    if (letter.job || letter.status !== 'draft' || (letter.projects ??= []).includes(id) || !hasRoom(letter.projects)) continue
    letter.projects.push(id)
    letter.changed = now
  }
}

export function createPortfolio({ load, change, make, projects, repo, now = Date.now }) {
  const online = new Map()
  let last = { at: 0, stamp: '' }
  let running = null

  async function lookOnline(github) {
    const key = github.code.toLowerCase()
    const known = online.get(key)
    if (known && now() - known.at < ONLINE_MS) return known.facts
    const facts = await repo.readGithub(github)
    if (facts && !facts.isPartial) online.set(key, { at: now(), facts })
    return facts
  }

  async function survey(list, handle) {
    const repos = new Map()
    for (const project of list.toSorted((a, b) => a.path.length - b.path.length)) {
      const dir = expand(project.path)
      const { root, github } = await repo.localRepo(dir)
      if (!github) continue
      const key = github.code.toLowerCase()
      const known = repos.get(key)
      if (!known || (root === dir && !known.isRoot)) repos.set(key, { ...project, dir, github, isRoot: root === dir })
    }
    const found = []
    for (const item of repos.values()) {
      const facts = await lookOnline(item.github)
      if (!facts) continue
      const isOwn = !facts.isFork && ((!facts.isPartial && item.github.owner.toLowerCase() === handle) || await repo.isMainAuthor(item.dir))
      found.push({ ...item, online: facts, isOwn, facts: facts.isPublic ? await repo.factsOf({ dir: item.dir, name: item.github.name, types: item.types, online: facts }) : null })
    }
    return found
  }

  function apply(data, found) {
    const at = now()
    const added = []
    let isChanged = false
    const list = (data.projects ??= [])
    const skipped = data.skipped || []
    for (const { path: source, github, online: { isPublic, isPartial }, isOwn, facts } of found) {
      const entry = list.find(item => item.source === source) || list.find(item => sameCode(item.code, github.code))
      if (!isPublic) {
        if (entry?.auto && sameCode(entry.code, github.code)) {
          entry.source ||= source
          entry.code = entry.auto.code = ''
          isChanged = true
        }
        if (!entry || entry.added !== 'auto' || entry.hidden) continue
        Object.assign(entry, { hidden: true, isPrivate: true, changed: at })
        isChanged = true
        continue
      }
      if (entry) {
        if (entry.isPrivate) {
          Object.assign(entry, { hidden: false, isPrivate: false })
          isChanged = true
        }
        entry.source ||= source
        if (entry.auto && !isPartial && refresh(entry, facts)) {
          entry.changed = at
          isChanged = true
        }
        continue
      }
      if (!isOwn || skipped.includes(github.code.toLowerCase()) || skipped.includes(source)) continue
      const made = make(data, { ...facts, source, added: 'auto', auto: facts })
      spread(data, made.id, at)
      added.push(made.id)
    }
    return { added, isChanged: isChanged || added.length > 0 }
  }

  async function doSync(isForced) {
    const list = await projects()
    const stamp = list.map(item => item.path).sort().join('\n')
    if (!isForced && stamp === last.stamp && now() - last.at < FRESH_MS) return { added: [], isChanged: false }
    if (isForced) online.clear()
    const { profile } = await load()
    const handle = String(profile?.github || '').match(/github\.com\/([\w-]+)/i)?.[1]?.toLowerCase() || ''
    const found = await survey(list, handle)
    const result = found.length ? await change(data => apply(data, found)) : { added: [], isChanged: false }
    last = { at: now(), stamp }
    return result
  }

  function sync({ force = false } = {}) {
    running ??= doSync(force).finally(() => (running = null))
    return running
  }

  async function add({ project } = {}) {
    const item = (await projects()).find(({ path: place }) => place === project)
    if (!item) throw httpError(404, 'This project is not on Home')
    const dir = expand(item.path)
    const { github } = await repo.localRepo(dir)
    const facts = github && await lookOnline(github)
    const ready = await repo.factsOf({ dir, name: path.basename(item.path), types: item.types, online: facts })
    return change(data => {
      const list = (data.projects ??= [])
      const isMine = text => text !== item.path && text !== github?.code.toLowerCase()
      data.skipped = (data.skipped || []).filter(isMine)
      const entry = list.find(({ source }) => source === item.path)
      if (entry) return Object.assign(entry, { hidden: false, isPrivate: false, added: 'user', changed: now() })
      const made = make(data, { ...ready, source: item.path, added: 'user', auto: ready })
      spread(data, made.id, now())
      return made
    })
  }

  async function show({ id, shown } = {}) {
    return change(data => {
      const entry = (data.projects || []).find(item => item.id === id)
      if (!entry) throw httpError(404, 'This Project is gone')
      return Object.assign(entry, { hidden: !shown, isPrivate: false, added: 'user', changed: now() })
    })
  }

  const sources = async () => ({ projects: ((await load()).projects || []).filter(({ source }) => source).map(({ id, source, hidden }) => ({ id, path: source, shown: !hidden })) })

  return { sync, add, show, sources }
}
