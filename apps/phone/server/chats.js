import { routeChat } from '../../ai-agents/server/chatroute.js'
import { answerRun, createRun, getRun, listRuns, reply, stopRun } from '../../ai-agents/server/runs.js'
import { workspace } from '../../projects/server/workspace.js'
import { httpError } from '../../../core/files.js'
import { getSettings } from '../../../core/settings.js'

const PC = '~'
const MAX_CHATS = 40
const PROJECTS_MS = 15 * 1000
const SHOWN = new Set(['user', 'text', 'answer', 'error'])
let cached = { at: 0, list: null }

const briefRun = ({ id, title, project, agent, status, createdAt, startedAt, turnStartedAt, endedAt, asks }) => ({ id, title, project, agent, status, createdAt, startedAt, turnStartedAt, endedAt, asks: asks || [] })

function projects() {
  if (!cached.list || Date.now() - cached.at > PROJECTS_MS) {
    const list = workspace().then(found => found.projects.map(({ path, name, types, git, last }) => ({ path, name, types, last, git: git ? { branch: git.branch, changed: git.changed, ahead: git.ahead } : null })))
    list.catch(() => (cached = { at: 0, list: null }))
    cached = { at: Date.now(), list }
  }
  return cached.list
}

export function messagesOf(events) {
  const list = []
  for (const { kind, text, t } of events) {
    if (kind === 'tool') {
      const last = list.at(-1)
      if (last?.kind === 'steps') last.count++
      else list.push({ kind: 'steps', count: 1, t })
    } else if (SHOWN.has(kind) && text) list.push({ kind, text, t })
  }
  return list
}

async function openChat(id) {
  const { run, events } = await getRun(id)
  return { chat: briefRun(run), messages: messagesOf(events) }
}

async function startChat({ project, text }) {
  const prompt = String(text || '').trim()
  if (!prompt) throw httpError(400, 'Write a message')
  const known = await projects()
  let place = String(project || '')
  if (!place) {
    const found = await routeChat({ prompt, projects: known })
    if (!found.project && !found.general) return { candidates: [...found.candidates, PC] }
    place = found.project || PC
  }
  if (place !== PC && !known.some(({ path }) => path === place)) throw httpError(404, 'Project not found')
  const { ai } = await getSettings()
  const run = await createRun({ project: place, prompt, agent: ai.agent, providerId: ai.providerId, model: ai.model, effort: ai.effort, permission: 'auto', source: { kind: 'chathead', label: 'Phone' } })
  return { id: run.id }
}

export const phoneApi = {
  'GET home': async () => ({ chats: listRuns().slice(0, MAX_CHATS).map(briefRun), projects: await projects() }),
  'POST chats': ({ body }) => startChat(body),
  'GET chats/:id': ({ id }) => openChat(id),
  'POST chats/:id/reply': async ({ id, body }) => briefRun(await reply(id, body.text)),
  'POST chats/:id/answer': async ({ id, body }) => briefRun(await answerRun(id, { askId: body.askId, allow: body.allow, answers: body.answers })),
  'POST chats/:id/stop': ({ id }) => briefRun(stopRun(id))
}
