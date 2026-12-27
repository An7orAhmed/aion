import path from 'node:path'
import { projects as trackedProjects, toggleTask } from '../../ai-agents/server/tracker.js'
import { listDir, rawFile, readFile, resolve } from '../../files/server/fsbrowse.js'
import { action, diff, overview } from '../../git/server/git.js'
import { getProc, listProcs, startProc, stopProc } from '../../projects/server/procs.js'
import { workspace } from '../../projects/server/workspace.js'
import { httpError, isSecret } from '../../../core/files.js'

const CACHE_MS = 15 * 1000
const LOG_LINES = 300
const MAX_LOG = 60000
const MAX_TEXT = 200000
const MAX_IMAGE = 3 * 1024 * 1024
const MAX_FILES = 300
const MAX_LOG_COMMITS = 10
const GIT_ACTIONS = new Set(['commit', 'push', 'pull', 'fetch', 'checkout'])
const PRIVATE = /(^|\/)(\.env(?!\.(example|sample|template)$)(\.[^/]+)?|\.npmrc|\.netrc|\.pgpass|id_(rsa|dsa|ecdsa|ed25519)|auth\.json|credentials(\.json)?|service-account[^/]*\.json|[^/]+\.(pem|key|p12|pfx|jks|keystore))$/i
const isPrivate = place => PRIVATE.test(place)
const isHidden = place => isPrivate(place) || isSecret(place)
let cached = { at: 0, list: null }

function projects() {
  if (!cached.list || Date.now() - cached.at > CACHE_MS) {
    const list = workspace().then(found => found.projects)
    list.catch(() => (cached = { at: 0, list: null }))
    cached = { at: Date.now(), list }
  }
  return cached.list
}
const forget = () => (cached = { at: 0, list: null })

const briefGit = git => git ? { branch: git.branch, changed: git.changed, ahead: git.ahead, behind: git.behind } : null
const briefProc = ({ id, project, commandId, label, status, startedAt, endedAt, lanUrl }) => ({ id, project, command: commandId, label, state: status, startedAt, endedAt, lanUrl })
const clip = (text, size) => text.length > size ? `${text.slice(0, size)}\n…` : text

export const projectList = async () => (await projects()).map(({ path: place, name, types, git, last }) => ({ path: place, name, types, last, git: briefGit(git) }))

async function known(id) {
  const project = (await projects()).find(({ path: place }) => place === id)
  if (!project) throw httpError(404, 'Project not found')
  return project
}

async function detail({ id }) {
  const { path: place, name, types, git, tasks, commands } = await known(id)
  return {
    path: place, name, types, git: briefGit(git), tasks,
    commands: commands.map(({ id: command, label, cmd, group, web, flash, needed }) => ({ id: command, label, cmd, group, isWeb: Boolean(web), isFlash: Boolean(flash), isNeeded: Boolean(needed) })),
    procs: listProcs().filter(proc => proc.project === place).slice(0, 20).map(briefProc)
  }
}

async function run({ id, body }) {
  const project = await known(id)
  const command = project.commands.find(item => item.id === body.command)
  if (!command) throw httpError(404, 'Unknown command')
  return briefProc(await startProc({ project: project.path, commandId: command.id, ...(command.web && body.lan ? { port: command.web.port, lan: true } : {}) }))
}

function proc({ id }) {
  const found = getProc(id)
  return { ...briefProc(found), log: found.log.slice(-LOG_LINES).join('\n').slice(-MAX_LOG) }
}

async function openPath(id, place) {
  const project = await known(id)
  const asked = String(place || '')
  const { rel } = await resolve(project.path, asked)
  if (isHidden(rel) || isHidden(asked)) throw httpError(403, 'Protected file, open it on the computer')
  return { project: project.path, asked }
}

async function files({ id, query }) {
  const { project, asked } = await openPath(id, query.get('path'))
  const { path: place, entries } = await listDir(project, asked)
  return { path: place, more: Math.max(0, entries.length - MAX_FILES), entries: entries.slice(0, MAX_FILES).map(({ name, dir, size, secret }) => ({ name, dir, size, secret: secret || isHidden(path.join(place, name)) })) }
}

async function file({ id, query }) {
  const { project, asked } = await openPath(id, query.get('path'))
  const { path: place, content, image, size } = await readFile(project, asked)
  if (content !== undefined) return { path: place, content: clip(content, MAX_TEXT) }
  if (!image || size > MAX_IMAGE) return { path: place, problem: image ? 'Picture is too large' : 'No preview' }
  const { type, data } = await rawFile(project, asked)
  return { path: place, image: `data:${type};base64,${data.toString('base64')}` }
}

async function gitState({ id }) {
  const { path: place } = await known(id)
  const state = await overview(place)
  if (!state.repo) return { repo: false }
  const { branch, ahead, behind, upstream, op, branches, remotes, log, staged } = state
  return {
    repo: true, branch, ahead, behind, upstream, isMerging: Boolean(op), hasRemote: remotes.length > 0, staged: staged.length, count: state.files.length,
    files: state.files.slice(0, MAX_FILES).map(({ path: name, index, tree, untracked, conflict }) => ({ path: name, state: conflict ? 'U' : untracked ? 'A' : tree !== '.' ? tree : index, isStaged: !untracked && index !== '.' && tree === '.' })),
    branches: branches.filter(({ remote }) => !remote).map(({ name }) => name),
    log: log.slice(0, MAX_LOG_COMMITS).map(({ short, subject, author, time }) => ({ short, subject, author, time }))
  }
}

async function changes({ id, query }) {
  const { project, asked } = await openPath(id, query.get('path'))
  const [open, staged] = await Promise.all([diff(project, asked, false), diff(project, asked, true)])
  return { path: open.path, diff: clip([staged.diff, open.diff].filter(Boolean).join('\n'), MAX_TEXT) }
}

async function commit(project, message) {
  const { staged, files: changed } = await overview(project)
  const all = !staged.length
  const secret = (all ? changed : staged).find(item => isPrivate(item.path))
  if (secret) throw httpError(409, `${secret.path} looks secret. Ignore it or commit on the computer`)
  return action(project, 'commit', { message, all })
}

async function git({ id, body }) {
  const { path: place } = await known(id)
  if (!GIT_ACTIONS.has(body.action)) throw httpError(403, 'Do this on the computer')
  try {
    if (body.action !== 'commit') return await action(place, body.action, { branch: body.branch })
    const done = await commit(place, body.message)
    if (body.push) await action(place, 'push').catch(error => {
      throw httpError(error.status === 401 ? 401 : 409, `Committed, not pushed. ${error.message}`)
    })
    return done
  } catch (error) {
    throw error.status === 401 ? httpError(409, `${body.push ? 'Committed, not pushed. ' : ''}Sign in to this Git server on the computer first`) : error
  } finally {
    forget()
  }
}

async function tasks({ id }) {
  const { path: place } = await known(id)
  const items = (await trackedProjects()).find(project => project.path === place)?.tasks?.items || []
  return { items: items.map(({ text, done, line, file: from }) => ({ text, done, line, file: from })) }
}

async function task({ id, body }) {
  const { path: place } = await known(id)
  await toggleTask(place, body.line, body.done, body.file)
  forget()
  return { ok: true }
}

export const projectApi = {
  'GET projects/:id': detail,
  'GET projects/:id/files': files,
  'GET projects/:id/file': file,
  'GET projects/:id/git': gitState,
  'GET projects/:id/diff': changes,
  'GET projects/:id/tasks': tasks,
  'POST projects/:id/run': run,
  'POST projects/:id/git': git,
  'POST projects/:id/task': task,
  'GET procs/:id': proc,
  'POST procs/:id/stop': ({ id }) => briefProc(stopProc(id))
}
