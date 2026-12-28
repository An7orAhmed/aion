import { BIG_BODY } from '../../../core/http.js'
import { httpError, listTree, setAllowedRoots } from '../../../core/files.js'
import { startWatchers } from './watch.js'
import { logs, toggleFollowup, projects, toggleDocFollowup, toggleTask } from './tracker.js'
import { listSkills, createSkill, copySkill, deleteSkill } from './skills.js'
import { findRepoSkills, installFromRepo, installFiles } from './skillinstall.js'
import { listSessions, transcript, prompts, usage, ensureScan } from './sessions.js'
import { saversStatus, setCavemanMode } from './savers.js'
import { listRuns, runOptions, createRun, getRun, reply, editAndResend, configureRun, answerRun, stopRun, deleteRun, initRuns } from './runs.js'
import { searchRuns } from './runsearch.js'
import { summary, agent, allowedRoots } from './registry.js'
import { getQuotas } from './quotas.js'
import { saveProvider, deleteProvider } from './providers.js'
import { sessionContext } from './promptcache.js'
import { getPrices, setPrices } from './pricing.js'
import { listPlugins, togglePlugin } from './plugins.js'
import { modelStatus, scanModels, startModelScan } from './models.js'
import { listMcp, addMcp, removeMcp, copyMcp, toggleMcp } from './mcp.js'
import { PACKAGES, detect, agentStatus, install, uninstall, resetConfig, clearConfig, removeLeftovers } from './manager.js'
import { insights, budgets, live } from './insights.js'
import { listContext, deleteMemory } from './context.js'
import { listCommands } from './commands.js'
import { routeChat } from './chatroute.js'
import { searchRegistry, POPULAR, availablePlugins, installPlugin, uninstallPlugin, addMarketplace, updateMarketplaces } from './catalog.js'
import { engineStatus } from './cacheengine.js'
import { burn } from './burn.js'
import { makeFolder, saveInFolder, saveAttachment, rawAttachment, pruneAttachments } from './attachments.js'
import { askAI } from './askai.js'
import { KNOWLEDGE_DIR, LESSONS_DIR } from '../../../core/data.js'

export function routes(route) {
  route('GET', '/api/agents', async () => Promise.all(summary().map(async a => {
    if (!PACKAGES[a.id]) return a
    const { installs } = await detect(a.id)
    return { ...a, installed: installs.length > 0, leftover: !installs.length && a.installed }
  })))
  route('GET', '/api/agents/:id/files', ({ params }) => {
    const a = agent(params.id)
    if (!a) throw httpError(404, 'Unknown agent')
    return listTree(a.root, { depth: 4, skip: a.skip || [] })
  })
  route('GET', '/api/mcp', () => listMcp())
  route('POST', '/api/mcp', ({ body }) => addMcp(body.agent, body.server))
  route('DELETE', '/api/mcp', ({ body }) => removeMcp(body.agent, body.name, body.project))
  route('POST', '/api/mcp/copy', ({ body }) => copyMcp(body.from, body.name, body.targets || [], body.project))
  route('POST', '/api/mcp/toggle', ({ body }) => toggleMcp(body.agent, body.name, body.enabled))
  route('GET', '/api/plugins', () => listPlugins())
  route('POST', '/api/plugins/toggle', ({ body }) => togglePlugin(body.id, body.enabled))
  route('GET', '/api/skills', () => listSkills())
  route('POST', '/api/skills', ({ body }) => createSkill(body.agent, body.name, body.description))
  route('POST', '/api/skills/copy', ({ body }) => copySkill(body.dir, body.targets || []))
  route('DELETE', '/api/skills', ({ body }) => deleteSkill(body.dir))
  route('POST', '/api/skills/repo', ({ body }) => findRepoSkills(body))
  route('POST', '/api/skills/repo/install', ({ body }) => installFromRepo(body))
  route('POST', '/api/skills/files', ({ body }) => installFiles(body), { maxBody: BIG_BODY })
  route('GET', '/api/context', () => listContext())
  route('DELETE', '/api/memory', ({ body }) => deleteMemory(body.path))
  route('GET', '/api/catalog/mcp', async ({ query }) => query.get('q') || query.get('cursor') ? searchRegistry(query.get('q') || '', query.get('cursor') || '') : { popular: POPULAR, ...(await searchRegistry('').catch(e => ({ servers: [], error: e.message }))) })
  route('GET', '/api/catalog/plugins', () => availablePlugins())
  route('POST', '/api/catalog/plugins/install', ({ body }) => installPlugin(body.id))
  route('POST', '/api/catalog/plugins/uninstall', ({ body }) => uninstallPlugin(body.id))
  route('POST', '/api/catalog/marketplaces', ({ body }) => addMarketplace(body.source))
  route('POST', '/api/catalog/marketplaces/update', () => updateMarketplaces())
  route('GET', '/api/sessions', ({ query }) => listSessions(query.get('project') || ''))
  route('GET', '/api/sessions/:agent/transcript', ({ params, query }) => transcript(params.agent, query.get('id') || ''))
  route('GET', '/api/sessions/:agent/context', ({ params, query }) => sessionContext(params.agent, query.get('id') || ''))
  route('GET', '/api/prompts', () => prompts())
  route('GET', '/api/usage', () => usage())
  route('POST', '/api/rescan', async () => {
    await ensureScan(true)
    return { ok: true }
  })
  route('GET', '/api/savers', () => saversStatus())
  route('POST', '/api/caveman/mode', ({ body }) => setCavemanMode(body.mode))
  route('GET', '/api/insights', () => insights())
  route('GET', '/api/budgets', () => budgets())
  route('GET', '/api/quotas', ({ query }) => getQuotas({ agent: query.get('agent') || '', force: query.get('force') === '1' }))
  route('GET', '/api/burn', () => burn())
  route('GET', '/api/live', () => live())
  route('GET', '/api/tracker', () => logs())
  route('POST', '/api/tracker/toggle', ({ body }) => toggleFollowup(body.file, body.line, body.done))
  route('GET', '/api/projects', () => projects())
  route('POST', '/api/projects/followup', ({ body }) => toggleDocFollowup(body.project, body.file, body.line, body.done))
  route('POST', '/api/projects/task', ({ body }) => toggleTask(body.project, body.line, body.done, body.file))
  route('POST', '/api/ai/test', async () => {
    const at = Date.now()
    const text = await askAI('Reply with the single word OK.', { timeout: 90000 })
    return { text: text.trim().slice(0, 200), ms: Date.now() - at }
  })
  route('GET', '/api/cache-engine', () => engineStatus())
  route('GET', '/api/prices', async () => ({ ...await getPrices(), scanned: (await modelStatus()).claude }))
  route('PUT', '/api/prices', ({ body }) => setPrices(body.custom))
  route('GET', '/api/manage', async () => Object.fromEntries(await Promise.all(Object.keys(PACKAGES).map(async id => [id, await detect(id)]))))
  route('GET', '/api/manage/:id', ({ params }) => agentStatus(params.id))
  route('POST', '/api/manage/:id/install', ({ params }) => install(params.id))
  route('POST', '/api/manage/:id/uninstall', ({ params, body }) => uninstall(params.id, body.method))
  route('POST', '/api/manage/:id/reset', ({ params }) => resetConfig(params.id))
  route('POST', '/api/manage/:id/clear', ({ params }) => clearConfig(params.id))
  route('POST', '/api/manage/:id/leftovers', ({ params, body }) => removeLeftovers(params.id, body.paths))
  route('GET', '/api/runs', () => listRuns())
  route('GET', '/api/runs/search', ({ query }) => searchRuns(Object.fromEntries(query)))
  route('GET', '/api/runs/options', () => runOptions())
  route('POST', '/api/chat/route', ({ body }) => routeChat(body || {}))
  route('GET', '/api/runs/commands', ({ query }) => listCommands({ agent: query.get('agent') || 'claude', project: query.get('project') || '' }))
  route('POST', '/api/runs', async ({ body }) => Promise.all((Array.isArray(body.agents) ? body.agents : [body]).slice(0, 8).map(a => createRun({ ...body, ...a }))))
  route('GET', '/api/runs/:id', ({ params, query }) => getRun(params.id, query.get('before')))
  route('POST', '/api/runs/:id/reply', ({ params, body }) => reply(params.id, body.text, body.attachments))
  route('POST', '/api/runs/:id/edit', ({ params, body }) => editAndResend(params.id, body || {}))
  route('POST', '/api/runs/:id/config', ({ params, body }) => configureRun(params.id, body))
  route('POST', '/api/runs/:id/answer', ({ params, body }) => answerRun(params.id, body))
  route('POST', '/api/attachments', ({ body }) => saveAttachment(body), { maxBody: BIG_BODY })
  route('POST', '/api/attachments/folder', ({ body }) => makeFolder(body))
  route('POST', '/api/attachments/file', ({ req, query }) => saveInFolder(req, query.get('folder'), query.get('path')), { rawBody: true })
  route('GET', '/api/attachments/raw', async ({ query }) => ({ __raw: await rawAttachment(query.get('path')) }))
  route('POST', '/api/runs/:id/stop', ({ params }) => stopRun(params.id))
  route('DELETE', '/api/runs/:id', ({ params }) => deleteRun(params.id))
  route('POST', '/api/providers', ({ body }) => saveProvider(body))
  route('DELETE', '/api/providers', ({ body }) => deleteProvider(body.id))
  route('GET', '/api/models', () => modelStatus())
  route('POST', '/api/models/scan', () => scanModels())
}

export const hello = () => ({ runs: listRuns() })

export async function init() {
  setAllowedRoots([...allowedRoots(), KNOWLEDGE_DIR, LESSONS_DIR])
  await initRuns()
  pruneAttachments().catch(() => {})
}

export function start() {
  ensureScan().catch(e => console.error(e))
  startWatchers()
  startModelScan()
}
