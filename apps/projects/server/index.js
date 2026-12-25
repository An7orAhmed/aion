import { clientCount, broadcast } from '../../../core/ws.js'
import { knownProjects, workspace, system, suggest, scanComputer, importProjects, pinProject, setMediaFolder, hideProject, saveCustomCommand, deleteCustomCommand, openProject, devices, knownProjectPaths } from './workspace.js'
import { listTemplates, createFromTemplate } from './templates.js'
import { scanProject, cleanProject, deleteProjectFolder } from './projclean.js'
import { listProcs, startProc, getProc, stopProc, inputProc, removeProc, cleanupOrphans, stopAll } from './procs.js'
import { stopListener, projectListeners } from './ports.js'
import { listLayouts, saveLayout, deleteLayout } from './layouts.js'

const SYSTEM_EVERY_MS = 10000

async function external(projects) {
  const own = new Set(listProcs().filter(p => p.status === 'running').flatMap(p => p.urls.map(u => Number(u.split(':').pop().split('/')[0]))))
  return (await projectListeners(projects).catch(() => [])).filter(l => !l.ports.some(port => own.has(port)))
}

async function pushSystem() {
  if (!clientCount()) return
  broadcast({ type: 'system', system: await system().catch(() => null) })
  const { list } = await knownProjectPaths().catch(() => ({ list: [] }))
  broadcast({ type: 'external', list: await external(list) })
}

export function routes(route) {
  route('GET', '/api/projects/known', async () => (await knownProjects()).list)
  route('GET', '/api/workspace', async () => {
    const w = await workspace()
    return { ...w, system: await system(), procs: listProcs(), external: await external(w.projects) }
  })
  route('GET', '/api/layouts', () => listLayouts())
  route('POST', '/api/layouts', ({ body }) => saveLayout(body))
  route('DELETE', '/api/layouts/:id', ({ params }) => deleteLayout(params.id))
  route('POST', '/api/listeners/stop', ({ body }) => stopListener(body.pid))
  route('GET', '/api/templates', () => listTemplates())
  route('POST', '/api/templates', ({ body }) => createFromTemplate(body))
  route('GET', '/api/system', () => system())
  route('GET', '/api/workspace/suggest', () => suggest())
  route('GET', '/api/workspace/scan', () => scanComputer())
  route('POST', '/api/workspace/import', ({ body }) => importProjects(body.paths))
  route('GET', '/api/workspace/disk', ({ query }) => scanProject(query.get('project')))
  route('POST', '/api/workspace/clean', ({ body }) => cleanProject(body.project, body.paths))
  route('POST', '/api/workspace/delete', ({ body }) => deleteProjectFolder(body.project, body))
  route('POST', '/api/workspace/pin', ({ body }) => pinProject(body.path))
  route('POST', '/api/workspace/media', ({ body }) => setMediaFolder(body.path, body.media !== false))
  route('POST', '/api/workspace/hide', ({ body }) => hideProject(body.path, body.hidden !== false))
  route('POST', '/api/workspace/command', ({ body }) => saveCustomCommand(body.project, body))
  route('DELETE', '/api/workspace/command', ({ body }) => deleteCustomCommand(body.project, body.label))
  route('POST', '/api/workspace/open', ({ body }) => openProject(body.project, body.app))
  route('GET', '/api/flutter/devices', () => devices())
  route('GET', '/api/procs', () => listProcs())
  route('POST', '/api/procs', ({ body }) => startProc(body))
  route('GET', '/api/procs/:id', ({ params }) => getProc(params.id))
  route('POST', '/api/procs/:id/stop', ({ params }) => stopProc(params.id))
  route('POST', '/api/procs/:id/input', ({ params, body }) => inputProc(params.id, body.text))
  route('DELETE', '/api/procs/:id', ({ params }) => removeProc(params.id))
}

export const hello = () => ({ procs: listProcs() })

export async function init() {
  listTemplates().catch(() => {})
  await cleanupOrphans()
}

export function start() {
  setInterval(pushSystem, SYSTEM_EVERY_MS).unref()
  knownProjects().catch(() => {})
}

export const stop = () => stopAll()
