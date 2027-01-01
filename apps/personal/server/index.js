import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { callHost } from '../../../core/host.js'
import { callRoute, readBytes } from '../../../core/http.js'
import { placeOf } from '../../../core/output.js'
import { getSettings } from '../../../core/settings.js'
import { broadcast, onBroadcast } from '../../../core/ws.js'
import { createPersonal } from './personal.js'

const MAX_FILE = 20 * 1024 * 1024
const MAX_PHOTO = 2 * 1024 * 1024
const AUTO_GAP_MS = 5 * 60 * 1000
const AUTO_WAIT_MS = 4000

const personal = createPersonal({
  file: path.join(DATA_DIR, 'personal', 'personal.json'),
  folder: () => path.join(placeOf('files'), 'Personal'),
  call: (app, tool, input, seconds) => callHost(app, 'server/index.js', tool, input, seconds ? { timeout: seconds * 1000, isWork: true } : {}),
  route: callRoute,
  homeProjects: async () => (await callRoute('GET', '/api/workspace')).projects.map(({ path: place, name, types }) => ({ path: place, name, types })),
  homeRuns: async () => await callRoute('GET', '/api/runs').catch(() => []),
  startRun: async ({ prompt, title }) => {
    const { ai: { agent, providerId, model, effort } } = await getSettings()
    const [run] = await callRoute('POST', '/api/runs', { body: { project: placeOf('chats'), prompt, title, agent, providerId, model, effort, permission: 'auto', source: { kind: 'personal', label: 'Personal', page: 'personal' } } })
    return run
  },
  tell: () => broadcast({ type: 'changed', topic: 'personal', at: Date.now() })
})

let autoTimer = 0
let lastAuto = 0
const seenDone = new Set()

const unsub = onBroadcast(message => {
  if (message?.type === 'run.update' && message.run) personal.onRun(message.run)
  if (message?.type !== 'run.update' || message.run?.status !== 'done' || !message.run?.id) return
  if (seenDone.has(message.run.id)) return
  seenDone.add(message.run.id)
  if (seenDone.size > 200) seenDone.delete(seenDone.values().next().value)
  if (Date.now() - lastAuto < AUTO_GAP_MS) return
  clearTimeout(autoTimer)
  autoTimer = setTimeout(async () => {
    if (!(await getSettings()).personalEnabled) return
    lastAuto = Date.now()
    personal.analyze({ apply: true }).catch(error => console.error(`Personal analyze: ${error.message}`))
  }, AUTO_WAIT_MS)
  autoTimer.unref?.()
})

export function routes(route) {
  route('GET', '/api/personal', ({ query }) => personal.look({ kind: query.get('kind') }))
  route('POST', '/api/personal/items', ({ body }) => personal.save(body))
  route('DELETE', '/api/personal/items', ({ body }) => personal.remove(body))
  route('POST', '/api/personal/pdf', ({ body }) => personal.pdf(body))
  route('POST', '/api/personal/prepare', ({ body }) => personal.prepare({ id: body.id }), { person: true })
  route('POST', '/api/personal/pack', ({ body }) => personal.pack(body))
  route('GET', '/api/personal/notes', ({ query }) => personal.notes({ id: query.get('id') }))
  route('POST', '/api/personal/check', ({ body }) => personal.check(body))
  route('GET', '/api/personal/sources', () => personal.sources())
  route('POST', '/api/personal/sync', ({ body }) => personal.sync({ force: body.force === true }))
  route('POST', '/api/personal/analyze', ({ body }) => personal.analyze({ apply: body.apply !== false }))
  route('POST', '/api/personal/add', ({ body }) => personal.add(body), { person: true })
  route('POST', '/api/personal/show', ({ body }) => personal.show({ id: body.id, shown: body.shown === true }))
  route('POST', '/api/personal/paint', ({ body }) => personal.paint({ id: body.id, ai: body.ai === true }))
  route('GET', '/api/personal/picture', async ({ query }) => ({ __raw: { data: await personal.picture({ kind: query.get('kind'), id: query.get('id') }), type: 'image/jpeg' } }))
  route('POST', '/api/personal/photo', async ({ req }) => personal.setPhoto(await readBytes(req, MAX_PHOTO)), { rawBody: true })
  route('DELETE', '/api/personal/photo', () => personal.dropPhoto())
  route('POST', '/api/personal/live', ({ body }) => body.on === true ? personal.open(body) : personal.close(body))
  route('POST', '/api/personal/publish', ({ body }) => personal.publish(body), { person: true })
  route('POST', '/api/personal/file', async ({ req, query }) => personal.attach({ kind: query.get('kind'), id: query.get('id'), name: query.get('name'), bytes: await readBytes(req, MAX_FILE) }), { rawBody: true })
}

export const stop = () => {
  clearTimeout(autoTimer)
  unsub()
  return personal.stop()
}
