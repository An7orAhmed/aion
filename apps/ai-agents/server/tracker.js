import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand, tilde, httpError, writeText, readJson, DATA_DIR } from '../../../core/files.js'
import { placeOf } from '../../../core/output.js'
import { listSessions } from './sessions.js'

const LOG_ROOT = expand('~/.agents/conversations')
const INDEX_LINE = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · ([^·]+?) · ([^·]+?) · \[(.+?)\]\((.+?)\) · (.+?)(?: · next: (.*))?$/
const CHECKBOX = /^(\s*[-*] \[)([ xX])(\] )(.+)$/
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.next', '.nuxt', '.output', '.turbo', '.cache',
  '.dart_tool', '.venv', 'venv', 'env', '__pycache__', 'Pods', '.gradle',
  'build', 'dist', 'target', 'vendor', 'coverage', '.pio', 'out',
])
const MAX_DEPTH = 8
const MAX_DIRS = 500
const DOCS_SEG = /^docs?$/i
const TASK_RX = /^(tasks?|todo|todos|checklist|backlog)\.md$/i
const PLAN_RX = /^(plan|roadmap|development[-_ ]?plan|implementation[-_ ]?plan|dev[-_ ]?plan)\.md$/i
const FOLLOW_FILE_RX = /^(follow[-_ ]?ups?|next[-_ ]?steps?|next)\.md$/i
const FOLLOW_HEAD = /follow[-_ ]?ups?|next steps?/i
const MD_RX = /\.md$/i

async function walkMd(root) {
  const out = []
  const seen = new Set()
  let dirs = 0
  const visit = async (dir, relDir, depth, inDocs) => {
    if (depth > MAX_DEPTH || dirs >= MAX_DIRS) return
    const real = await fsp.realpath(dir).catch(() => null)
    if (!real || seen.has(real)) return
    seen.add(real)
    dirs++
    const entries = await fsp.readdir(real, { withFileTypes: true }).catch(() => [])
    const subdirs = []
    for (const e of entries) {
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || (e.name.startsWith('.') && e.name !== '.github')) continue
        subdirs.push(e.name)
      } else if (e.isFile() && MD_RX.test(e.name)) {
        const rel = relDir ? `${relDir}/${e.name}` : e.name
        out.push({ full: path.join(dir, e.name), rel, name: e.name, depth, inDocs })
      }
    }
    subdirs.sort()
    for (const name of subdirs) {
      if (dirs >= MAX_DIRS) break
      const nextRel = relDir ? `${relDir}/${name}` : name
      await visit(path.join(dir, name), nextRel, depth + 1, inDocs || DOCS_SEG.test(name))
    }
  }
  await visit(root, '', 0, false)
  return out.sort((a, b) => a.depth - b.depth || a.rel.localeCompare(b.rel))
}

const read = file => fsp.readFile(file, 'utf8').catch(() => null)

function checkboxes(text, { section } = {}) {
  const items = []
  let inside = !section
  text.split('\n').forEach((line, i) => {
    if (section && /^#{1,6} /.test(line)) inside = section.test(line)
    if (!inside) return
    const m = line.match(CHECKBOX)
    if (m) items.push({ line: i, text: m[4].trim(), done: m[2] !== ' ' })
  })
  return items
}

async function logEntries() {
  const index = await read(path.join(LOG_ROOT, 'INDEX.md'))
  return (index || '').split('\n').map(l => l.match(INDEX_LINE)).filter(Boolean).map(m => ({
    time: Date.parse(m[1].replace(' ', 'T')),
    tool: m[2].trim(),
    status: m[3].trim(),
    title: m[4],
    file: path.join(LOG_ROOT, m[5]),
    project: m[6].trim(),
    next: m[7]?.trim() || ''
  }))
}

const hasPath = entry => /^[/~]/.test(entry.project)

export async function logProjects() {
  return [...new Set((await logEntries()).filter(hasPath).map(entry => tilde(entry.project)))]
}

export async function logs() {
  const entries = await logEntries()
  const seen = new Set()
  const unique = entries.filter(e => !seen.has(e.file) && seen.add(e.file))
  const followups = []
  await Promise.all(unique.map(async e => {
    const text = await read(e.file)
    if (!text) return
    e.exists = true
    const items = checkboxes(text, { section: /follow-?ups/i })
    e.open = items.filter(i => !i.done).length
    e.closed = items.length - e.open
    for (const item of items) followups.push({ ...item, file: tilde(e.file), title: e.title, project: e.project, time: e.time, tool: e.tool })
  }))
  return {
    logs: unique.map(e => ({ ...e, file: tilde(e.file) })).sort((a, b) => b.time - a.time),
    followups: followups.sort((a, b) => a.done - b.done || b.time - a.time)
  }
}

async function toggleLine(full, line, done) {
  const text = await read(full)
  if (text == null) throw httpError(404, 'File not found')
  const lines = text.split('\n')
  const m = lines[line]?.match(CHECKBOX)
  if (!m) throw httpError(409, 'File changed, refresh and try again')
  lines[line] = `${m[1]}${done ? 'x' : ' '}${m[3]}${m[4]}`
  return writeText(full, lines.join('\n'), { trusted: true })
}

export async function toggleFollowup(file, line, done) {
  const full = path.resolve(expand(String(file || '')))
  if (!full.startsWith(LOG_ROOT + path.sep) || !full.endsWith('.md')) throw httpError(400, 'Not a conversation log')
  const out = await toggleLine(full, Number(line), Boolean(done))
  clearProjectsCache()
  return out
}

async function docFollowups(mdFiles, taskFiles) {
  const out = []
  for (const { full, rel, name, depth, inDocs } of mdFiles) {
    if (taskFiles.has(full)) continue
    const whole = PLAN_RX.test(name) || FOLLOW_FILE_RX.test(name)
    if (!whole && depth > 0 && !inDocs) continue
    const text = await read(full)
    if (!text) continue
    const items = whole ? checkboxes(text) : FOLLOW_HEAD.test(text) ? checkboxes(text, { section: FOLLOW_HEAD }) : []
    for (const item of items) out.push({ ...item, file: tilde(full), doc: rel })
  }
  return out
}

async function projectInfo(dir) {
  const full = expand(dir)
  const stat = await fsp.stat(full).catch(() => null)
  if (!stat?.isDirectory()) return { exists: false }
  const mdFiles = await walkMd(full)
  const taskFiles = []
  const taskFileSet = new Set()
  const taskItems = []
  let firstTaskFile = null
  for (const { full: file, rel, name } of mdFiles) {
    if (!TASK_RX.test(name)) continue
    taskFileSet.add(file)
    const text = await read(file)
    if (text == null) continue
    if (!firstTaskFile) firstTaskFile = file
    const items = checkboxes(text)
    if (!items.length) continue
    const tilded = tilde(file)
    taskFiles.push(tilded)
    for (const item of items) taskItems.push({ ...item, file: tilded, doc: rel })
  }
  const tasks = taskItems.length
    ? { file: taskFiles[0], files: taskFiles, total: taskItems.length, done: taskItems.filter(i => i.done).length, items: taskItems }
    : firstTaskFile
      ? { file: tilde(firstTaskFile), files: [tilde(firstTaskFile)], total: 0, done: 0, items: [] }
      : null
  const head = (await read(path.join(full, '.git', 'HEAD')))?.trim()
  const branch = head?.startsWith('ref: ') ? head.replace('ref: refs/heads/', '') : head ? head.slice(0, 7) : null
  const planFile = mdFiles.find(f => PLAN_RX.test(f.name))?.full
  const plan = planFile ? tilde(planFile) : null
  const followups = await docFollowups(mdFiles, taskFileSet)
  return { exists: true, tasks, branch, plan, followups }
}

const PROJECTS_TTL = 15000
let projectsCache = { at: 0, value: null }
let projectsInflight = null

export function clearProjectsCache() {
  projectsCache = { at: 0, value: null }
}

async function loadProjects() {
  const [sessions, { logs: entries }] = await Promise.all([listSessions(), logs()])
  const map = new Map()
  const get = dir => {
    const key = tilde(dir)
    if (!map.has(key)) map.set(key, { path: key, name: path.basename(key), sessions: 0, prompts: 0, tokens: 0, cost: 0, agents: {}, last: 0, logs: 0, open: 0 })
    return map.get(key)
  }
  for (const s of sessions) {
    if (!s.project) continue
    const p = get(s.project)
    p.sessions++
    p.prompts += s.prompts || 0
    p.tokens += s.tokens.input + s.tokens.output + s.tokens.cacheRead + s.tokens.cacheWrite
    p.cost += s.cost || 0
    p.agents[s.agent] = (p.agents[s.agent] || 0) + 1
    p.last = Math.max(p.last, s.end || 0)
  }
  const workspace = await readJson(path.join(DATA_DIR, 'workspace.json'), {})
  for (const pin of workspace.pinned || []) get(pin)
  for (const e of entries) {
    if (!hasPath(e)) continue
    const p = get(e.project)
    p.logs++
    p.open += e.open || 0
    p.last = Math.max(p.last, e.time || 0)
    p.agents[e.tool] ??= 0
  }
  const home = tilde(expand('~'))
  const chats = tilde(placeOf('chats'))
  const list = [...map.values()].filter(p => p.path !== home && p.path !== '~' && p.path !== chats)
  await Promise.all(list.map(async p => {
    Object.assign(p, await projectInfo(p.path))
    p.open += (p.followups || []).filter(f => !f.done).length
  }))
  return list.sort((a, b) => b.last - a.last)
}

export async function projects() {
  if (projectsCache.value && Date.now() - projectsCache.at < PROJECTS_TTL) return projectsCache.value
  projectsInflight ??= loadProjects().then(value => {
    projectsCache = { at: Date.now(), value }
    return value
  }).finally(() => { projectsInflight = null })
  return projectsInflight
}

export async function toggleTask(project, line, done, file) {
  const known = (await projects()).find(p => p.path === project)
  if (!known?.tasks) throw httpError(404, 'No task file for this project')
  const target = file ? tilde(path.resolve(expand(String(file)))) : known.tasks.file
  const files = known.tasks.files || [known.tasks.file]
  if (!files.includes(target)) throw httpError(409, 'File changed, refresh and try again')
  const out = await toggleLine(expand(target), Number(line), Boolean(done))
  clearProjectsCache()
  return out
}

export async function toggleDocFollowup(project, file, line, done) {
  const known = (await projects()).find(p => p.path === project)
  const target = tilde(path.resolve(expand(String(file || ''))))
  if (!known?.followups?.some(f => f.file === target && f.line === Number(line))) throw httpError(409, 'File changed, refresh and try again')
  const out = await toggleLine(expand(target), Number(line), Boolean(done))
  clearProjectsCache()
  return out
}
