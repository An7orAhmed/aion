import { routeChat } from '../../ai-agents/server/chatroute.js'
import { answerRun, createRun, getRun, listRuns, reply, stopRun } from '../../ai-agents/server/runs.js'
import { httpError, tilde } from '../../../core/files.js'
import { placeOf } from '../../../core/output.js'
import { getSettings } from '../../../core/settings.js'
import { projectList } from './projects.js'

const PC = '~'
const MAX_CHATS = 40
const SHOWN = new Set(['user', 'text', 'answer', 'error'])

const briefRun = ({ id, title, project, agent, status, createdAt, startedAt, turnStartedAt, endedAt, asks }) => ({ id, title, project, agent, status, createdAt, startedAt, turnStartedAt, endedAt, asks: asks || [] })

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
  const known = await projectList()
  let place = String(project || '')
  if (!place) {
    const found = await routeChat({ prompt, projects: known })
    if (!found.project) return { candidates: found.candidates }
    place = found.project
  }
  if (place !== PC && place !== tilde(placeOf('chats')) && !known.some(({ path }) => path === place)) throw httpError(404, 'Project not found')
  const { ai } = await getSettings()
  const run = await createRun({ project: place, prompt, agent: ai.agent, providerId: ai.providerId, model: ai.model, effort: ai.effort, permission: 'auto', source: { kind: 'chathead', label: 'Phone' } })
  return { id: run.id }
}

export const phoneApi = {
  'GET home': async () => ({ chats: listRuns().slice(0, MAX_CHATS).map(briefRun), projects: await projectList() }),
  'POST chats': ({ body }) => startChat(body),
  'GET chats/:id': ({ id }) => openChat(id),
  'POST chats/:id/reply': async ({ id, body }) => briefRun(await reply(id, body.text)),
  'POST chats/:id/answer': async ({ id, body }) => briefRun(await answerRun(id, { askId: body.askId, allow: body.allow, answers: body.answers })),
  'POST chats/:id/stop': ({ id }) => briefRun(stopRun(id))
}
