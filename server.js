import http from 'node:http'
import fsp from 'node:fs/promises'
import path from 'node:path'
import zlib from 'node:zlib'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { summary, agent, allowedRoots } from './lib/registry.js'
import { setAllowedRoots, readText, writeText, listTree, listBackups, readBackup, restoreBackup, httpError } from './lib/files.js'
import { listMcp, addMcp, removeMcp, copyMcp, toggleMcp } from './lib/mcp.js'
import { listSkills, createSkill, copySkill, deleteSkill } from './lib/skills.js'
import { listPlugins, togglePlugin } from './lib/plugins.js'
import { listSessions, usage, transcript, prompts, ensureScan } from './lib/sessions.js'
import { listContext, deleteMemory } from './lib/context.js'
import { POPULAR, searchRegistry, availablePlugins, installPlugin, uninstallPlugin, addMarketplace, updateMarketplaces } from './lib/catalog.js'
import { saversStatus, setCavemanMode } from './lib/savers.js'
import { insights, budgets, live } from './lib/insights.js'
import { getQuotas } from './lib/quotas.js'
import { logs, projects, toggleFollowup, toggleTask, toggleDocFollowup } from './lib/tracker.js'
import { getSettings, setSettings } from './lib/settings.js'
import { engineStatus } from './lib/cacheengine.js'
import { getPrices, setPrices } from './lib/pricing.js'
import { PACKAGES, detect, agentStatus, install, uninstall, resetConfig, clearConfig, removeLeftovers, getJob, listJobs } from './lib/manager.js'
import { listTrash, restoreTrash, purgeTrash } from './lib/trash.js'
import { saveProvider, deleteProvider } from './lib/providers.js'
import { scanModels, modelStatus, startModelScan } from './lib/models.js'
import { createRun, reply, editAndResend, configureRun, answerRun, stopRun, deleteRun, listRuns, getRun, runOptions, initRuns } from './lib/runs.js'
import { listCommands } from './lib/commands.js'
import { routeChat } from './lib/chatroute.js'
import { adbStatus, connectDevice, disconnectDevice, goWireless, pairByCode, screenshot, setAdbPath, startQrPairing, stopQrPairing } from './lib/adb.js'
import { closeAllMirrors, openMirror } from './lib/mirror.js'
import { handleUpgrade, broadcast, clientCount } from './lib/ws.js'
import { serialPorts, serialInfo, listSerial, openSerial, writeSerial, closeSerial, removeSerial, serialLog, resetBoard, closeAllSerial } from './lib/serial.js'
import { workspace, suggest, scanComputer, importProjects, system, knownProjects, knownProjectPaths, pinProject, hideProject, setMediaFolder, saveCustomCommand, deleteCustomCommand, openProject, devices } from './lib/workspace.js'
import { startProc, stopProc, inputProc, removeProc, listProcs, getProc, stopAll, cleanupOrphans } from './lib/procs.js'
import { burn } from './lib/burn.js'
import { sessionContext } from './lib/promptcache.js'
import { saveAttachment, rawAttachment, pruneAttachments } from './lib/attachments.js'
import { listDir, readFile, rawFile, writeFile, searchFiles } from './lib/fsbrowse.js'
import { scanProject, cleanProject, deleteProjectFolder } from './lib/projclean.js'
import { scanCleaner, runCleaner } from './lib/cleaner.js'
import { quickScan, quickClean } from './lib/quickclean.js'
import { pickFolder } from './lib/platform.js'
import { projectListeners, stopListener } from './lib/ports.js'
import { listTemplates, createFromTemplate } from './lib/templates.js'
import { overview as gitOverview, diff as gitDiff, action as gitAction, suggestMessage, history as gitHistory, compare as gitCompare, compareFile as gitCompareFile, conflict as gitConflict, mergeBase as gitMergeBase, resolveFile as gitResolve, mergeAction as gitMerge, cloneRepo } from './lib/git.js'
import { kaggleStatus, installCli, loginBrowser, saveToken, search as kaggleSearch, quota as kaggleQuota, projectInfo as kaggleProject, createProject as kaggleCreate, addSource, removeSource, setOptions, download as kaggleDownload, runRemote, pullOutput } from './lib/kaggle.js'
import { createCircuit, designList, openDesign, saveDesign, syncDesign, partDef, installKicad, importPartsFile, exportProject, openExport, versionList, duplicateVersion, switchVersion, deleteVersion, editVersion, openVersion } from './lib/circuit/project.js'
import { createCase, exportCase, openCase, readMesh, saveCase, saveMesh } from './lib/enclosure/project.js'
import { listModels, readModel } from './lib/circuit/models.js'
import { searchParts, libraryStatus } from './lib/circuit/library.js'
import { searchLcsc, lcscOffers, bestLcsc } from './lib/circuit/lcsc.js'
import { openTerminal, listTerminals, closeAllTerminals } from './lib/terminal.js'
import { startWatchers } from './lib/watch.js'
import { listLayouts, saveLayout, deleteLayout } from './lib/layouts.js'
import { askAI } from './lib/askai.js'
import { mediaList, mediaOp, streamMedia, streamThumb, uploadMedia } from './lib/media.js'
import { clipInfo, copyToClip } from './lib/clipboard.js'
import { pruneThumbs } from './lib/thumbs.js'
import * as biz from './lib/business.js'
import * as bizAi from './lib/business-ai.js'
import * as daraz from './lib/daraz.js'

const PORT = Number(process.env.PORT || 9999)
const HOST = '127.0.0.1'
const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')
const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`])
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.wasm': 'application/wasm' }

const gzip = promisify(zlib.gzip)
const COMPRESSIBLE = /^(text\/|application\/(json|wasm)|image\/svg\+xml)/
const STATIC_CACHE_MAX = 64
const staticCache = new Map()
const APP_CSP = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; base-uri 'none'; connect-src 'self' ws://localhost:${PORT} ws://127.0.0.1:${PORT}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'`
const SVG_CSP = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'"

setAllowedRoots(allowedRoots())

const exactRoutes = new Map()
const paramRoutes = []
const route = (method, pattern, handler) => {
  if (!pattern.includes(':')) exactRoutes.set(`${method} ${pattern}`, handler)
  else paramRoutes.push({ method, parts: pattern.split('/'), handler })
}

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
route('GET', '/api/file', ({ query }) => readText(query.get('path') || ''))
route('PUT', '/api/file', ({ body }) => writeText(body.path, body.content))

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
route('GET', '/api/projects/known', async () => (await knownProjects()).list)
route('POST', '/api/projects/followup', ({ body }) => toggleDocFollowup(body.project, body.file, body.line, body.done))
route('POST', '/api/projects/task', ({ body }) => toggleTask(body.project, body.line, body.done, body.file))
route('GET', '/api/settings', () => getSettings())
route('PUT', '/api/settings', ({ body }) => setSettings(body))
const SERVICE_LABEL = 'local.agent-hub'
const managed = () => process.env.XPC_SERVICE_NAME === SERVICE_LABEL
route('GET', '/api/service', () => ({ managed: managed(), pid: process.pid, startedAt: Date.now() - process.uptime() * 1000, node: process.version, port: PORT }))
route('POST', '/api/service/restart', () => {
  if (!managed()) throw httpError(400, 'Not running as the background service')
  setTimeout(() => process.kill(process.pid, 'SIGTERM'), 300)
  return { ok: true, pid: process.pid }
})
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
route('GET', '/api/jobs', () => listJobs())
route('GET', '/api/jobs/:id', ({ params }) => getJob(params.id))

route('GET', '/api/runs', () => listRuns())
route('GET', '/api/runs/options', () => runOptions())
route('POST', '/api/chat/route', ({ body }) => routeChat(body || {}))
route('GET', '/api/runs/commands', ({ query }) => listCommands({ agent: query.get('agent') || 'claude', project: query.get('project') || '' }))
route('POST', '/api/runs', async ({ body }) => Promise.all((Array.isArray(body.agents) ? body.agents : [body]).slice(0, 8).map(a => createRun({ ...body, ...a }))))
route('GET', '/api/runs/:id', ({ params, query }) => getRun(params.id, query.get('before')))
route('POST', '/api/runs/:id/reply', ({ params, body }) => reply(params.id, body.text, body.attachments))
route('POST', '/api/runs/:id/edit', ({ params, body }) => editAndResend(params.id, body || {}))
route('POST', '/api/runs/:id/config', ({ params, body }) => configureRun(params.id, body))
route('POST', '/api/runs/:id/answer', ({ params, body }) => answerRun(params.id, body))
route('POST', '/api/attachments', ({ body }) => saveAttachment(body))
route('GET', '/api/attachments/raw', async ({ query }) => ({ __raw: await rawAttachment(query.get('path')) }))
route('POST', '/api/runs/:id/stop', ({ params }) => stopRun(params.id))
route('DELETE', '/api/runs/:id', ({ params }) => deleteRun(params.id))
route('POST', '/api/providers', ({ body }) => saveProvider(body))
route('DELETE', '/api/providers', ({ body }) => deleteProvider(body.id))
route('GET', '/api/models', () => modelStatus())
route('POST', '/api/models/scan', () => scanModels())

async function external(projects) {
  const own = new Set(listProcs().filter(p => p.status === 'running').flatMap(p => p.urls.map(u => Number(u.split(':').pop().split('/')[0]))))
  return (await projectListeners(projects).catch(() => [])).filter(l => !l.ports.some(port => own.has(port)))
}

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
route('GET', '/api/kaggle/status', () => kaggleStatus())
route('POST', '/api/kaggle/install', () => installCli())
route('POST', '/api/kaggle/login', () => loginBrowser())
route('POST', '/api/kaggle/token', ({ body }) => saveToken(body.token))
route('GET', '/api/kaggle/search', ({ query }) => kaggleSearch(query.get('type'), query.get('q')))
route('GET', '/api/kaggle/quota', () => kaggleQuota())
route('GET', '/api/kaggle/project', ({ query }) => kaggleProject(query.get('project')))
route('POST', '/api/kaggle/projects', ({ body }) => kaggleCreate(body))
route('POST', '/api/kaggle/sources', ({ body }) => addSource(body.project, body.type, body.ref))
route('POST', '/api/kaggle/sources/remove', ({ body }) => removeSource(body.project, body.type, body.ref))
route('POST', '/api/kaggle/options', ({ body }) => setOptions(body.project, body))
route('POST', '/api/kaggle/download', ({ body }) => kaggleDownload(body.project))
route('POST', '/api/kaggle/run', ({ body }) => runRemote(body.project, body))
route('POST', '/api/kaggle/output', ({ body }) => pullOutput(body.project))
route('GET', '/api/circuit/files', ({ query }) => designList(query.get('project')))
route('GET', '/api/circuit/design', ({ query }) => openDesign(query.get('project'), query.get('file'), query.get('stamp')))
route('PUT', '/api/circuit/design', ({ body }) => saveDesign(body))
route('GET', '/api/circuit/versions', ({ query }) => versionList(query.get('project')))
route('POST', '/api/circuit/versions', ({ body }) => duplicateVersion(body))
route('POST', '/api/circuit/versions/use', ({ body }) => switchVersion(body))
route('POST', '/api/circuit/versions/delete', ({ body }) => deleteVersion(body))
route('POST', '/api/circuit/versions/rename', ({ body }) => editVersion(body))
route('GET', '/api/circuit/versions/design', ({ query }) => openVersion(query.get('project'), query.get('version'), query.get('file')))
route('POST', '/api/circuit/projects', ({ body }) => createCircuit(body))
route('POST', '/api/circuit/sync', ({ body }) => syncDesign(body))
route('GET', '/api/circuit/parts', ({ query }) => searchParts(query.get('q'), query.get('kind') || 'symbol'))
route('GET', '/api/circuit/part', ({ query }) => partDef(query.get('id'), query.get('kind')))
route('GET', '/api/circuit/libraries', () => libraryStatus())
route('POST', '/api/circuit/libraries', () => installKicad())
route('GET', '/api/circuit/models', () => listModels())
route('GET', '/api/circuit/model', ({ query }) => readModel(query.get('name')))
route('POST', '/api/circuit/import', ({ body }) => importPartsFile(body))
route('POST', '/api/circuit/export', ({ body }) => exportProject(body))
route('POST', '/api/circuit/export/open', ({ body }) => openExport(body))
route('GET', '/api/case', ({ query }) => openCase(query.get('project'), query.get('file'), query.get('stamp')))
route('PUT', '/api/case', ({ body }) => saveCase(body))
route('POST', '/api/case', ({ body }) => createCase(body))
route('GET', '/api/case/mesh', ({ query }) => readMesh(query.get('project'), query.get('file')))
route('POST', '/api/case/mesh', ({ body }) => saveMesh(body))
route('POST', '/api/case/export', ({ body }) => exportCase(body))
route('GET', '/api/circuit/lcsc/search', ({ query }) => searchLcsc(query.get('q')))
route('GET', '/api/circuit/lcsc/best', ({ query }) => bestLcsc(Object.fromEntries(query)))
route('GET', '/api/circuit/lcsc/offers', ({ query }) => lcscOffers(query.get('codes')))
route('GET', '/api/git', ({ query }) => gitOverview(query.get('project')))
route('GET', '/api/git/diff', ({ query }) => gitDiff(query.get('project'), query.get('path'), query.get('staged') === '1'))
route('GET', '/api/git/log', ({ query }) => gitHistory(query.get('project'), { skip: query.get('skip'), limit: query.get('limit'), ref: query.get('ref') || '' }))
route('GET', '/api/git/compare', ({ query }) => gitCompare(query.get('project'), { to: query.get('to') || 'WORKTREE', from: query.get('from') || '' }))
route('GET', '/api/git/compare/file', ({ query }) => gitCompareFile(query.get('project'), { to: query.get('to') || 'WORKTREE', from: query.get('from') || '', path: query.get('path'), oldPath: query.get('old') || '' }))
route('GET', '/api/git/mergebase', ({ query }) => gitMergeBase(query.get('project'), query.get('a'), query.get('b')))
route('GET', '/api/git/conflict', ({ query }) => gitConflict(query.get('project'), query.get('path')))
route('POST', '/api/git/resolve', ({ body }) => gitResolve(body.project, body.path, body.content))
route('POST', '/api/git/merge/:action', ({ params, body }) => gitMerge(body.project, params.action, body))
route('POST', '/api/git/message', ({ body }) => suggestMessage(body.project))
route('POST', '/api/git/clone', ({ body }) => cloneRepo(body))
route('POST', '/api/git/:action', ({ params, body }) => gitAction(body.project, params.action, body))
route('GET', '/api/system', () => system())
route('GET', '/api/workspace/suggest', () => suggest())
route('GET', '/api/workspace/scan', () => scanComputer())
route('POST', '/api/workspace/import', ({ body }) => importProjects(body.paths))
route('GET', '/api/workspace/disk', ({ query }) => scanProject(query.get('project')))
route('POST', '/api/workspace/clean', ({ body }) => cleanProject(body.project, body.paths))
route('POST', '/api/workspace/delete', ({ body }) => deleteProjectFolder(body.project, body))
route('POST', '/api/pick-folder', ({ body }) => pickFolder(body))
route('GET', '/api/cleaner', () => scanCleaner())
route('POST', '/api/cleaner', ({ body }) => runCleaner(body.ids))
route('GET', '/api/terminals', () => listTerminals())
route('GET', '/api/quickclean', () => quickScan())
route('POST', '/api/quickclean', ({ body }) => quickClean(body))
route('POST', '/api/workspace/pin', ({ body }) => pinProject(body.path))
route('POST', '/api/workspace/media', ({ body }) => setMediaFolder(body.path, body.media !== false))
route('POST', '/api/workspace/hide', ({ body }) => hideProject(body.path, body.hidden !== false))
route('POST', '/api/workspace/command', ({ body }) => saveCustomCommand(body.project, body))
route('DELETE', '/api/workspace/command', ({ body }) => deleteCustomCommand(body.project, body.label))
route('POST', '/api/workspace/open', ({ body }) => openProject(body.project, body.app))
route('GET', '/api/flutter/devices', () => devices())
route('GET', '/api/adb', ({ query }) => adbStatus({ fresh: query.get('fresh') === '1' }))
route('POST', '/api/adb/path', ({ body }) => setAdbPath(body.path))
route('POST', '/api/adb/connect', ({ body }) => connectDevice(body.host))
route('POST', '/api/adb/disconnect', ({ body }) => disconnectDevice(body.serial))
route('POST', '/api/adb/wireless', ({ body }) => goWireless(body.serial))
route('POST', '/api/adb/pair', ({ body }) => pairByCode(body))
route('POST', '/api/adb/qr', () => startQrPairing())
route('DELETE', '/api/adb/qr', () => stopQrPairing())
route('GET', '/api/adb/screenshot', ({ query }) => screenshot(query.get('serial')))
route('GET', '/api/serial/ports', () => serialPorts())
route('GET', '/api/serial/info', () => serialInfo())
route('GET', '/api/serial', () => listSerial())
route('POST', '/api/serial', ({ body }) => openSerial(body))
route('GET', '/api/serial/:id', ({ params }) => serialLog(params.id))
route('POST', '/api/serial/:id/write', ({ params, body }) => writeSerial(params.id, body))
route('POST', '/api/serial/:id/close', ({ params }) => closeSerial(params.id))
route('POST', '/api/serial/:id/reset', ({ params }) => resetBoard(params.id))
route('DELETE', '/api/serial/:id', ({ params }) => removeSerial(params.id))
route('GET', '/api/procs', () => listProcs())
route('POST', '/api/procs', ({ body }) => startProc(body))
route('GET', '/api/procs/:id', ({ params }) => getProc(params.id))
route('POST', '/api/procs/:id/stop', ({ params }) => stopProc(params.id))
route('POST', '/api/procs/:id/input', ({ params, body }) => inputProc(params.id, body.text))
route('DELETE', '/api/procs/:id', ({ params }) => removeProc(params.id))
route('GET', '/api/media/list', ({ query }) => mediaList(query.get('project'), query.get('path')))
route('POST', '/api/media/op', ({ body }) => mediaOp(body))
route('GET', '/api/clipboard', () => clipInfo())
route('POST', '/api/clipboard', ({ body }) => copyToClip(body))
route('GET', '/api/fs/list', ({ query }) => listDir(query.get('project'), query.get('path')))
route('GET', '/api/fs/search', ({ query }) => searchFiles(query.get('project'), query.get('q')))
route('GET', '/api/fs/read', ({ query }) => readFile(query.get('project'), query.get('path')))
route('GET', '/api/fs/raw', async ({ query }) => ({ __raw: await rawFile(query.get('project'), query.get('path')) }))
route('PUT', '/api/fs/write', ({ body }) => writeFile(body.project, body.path, body.content))

route('GET', '/api/trash', () => listTrash())
route('POST', '/api/trash/restore', ({ body }) => restoreTrash(body.id))
route('POST', '/api/trash/purge', ({ body }) => purgeTrash(body.id))

route('GET', '/api/backups', () => listBackups())
route('GET', '/api/backups/view', ({ query }) => readBackup(query.get('id') || ''))
route('POST', '/api/backups/restore', ({ body }) => restoreBackup(body.id))

route('GET', '/api/business', ({ query }) => biz.getBusiness(query.get('days') || 30))
route('PUT', '/api/business/config', ({ body }) => biz.saveConfig(body))
route('POST', '/api/business/channels', ({ body }) => biz.saveChannel(body))
route('POST', '/api/business/channels/:id/verify', ({ params }) => biz.verifyChannel(params.id))
route('POST', '/api/business/channels/:id/autoconnect', ({ params, body }) => biz.autoConnectChannel(params.id, body))
route('POST', '/api/business/products', ({ body }) => biz.saveProduct(body))
route('POST', '/api/business/products/:id/stock', ({ params, body }) => biz.adjustStock(params.id, body.delta))
route('DELETE', '/api/business/products/:id', ({ params }) => biz.deleteProduct(params.id))
route('POST', '/api/business/customers', ({ body }) => biz.saveCustomer(body))
route('DELETE', '/api/business/customers/:id', ({ params }) => biz.deleteCustomer(params.id))
route('POST', '/api/business/sales', ({ body }) => biz.saveSale(body))
route('DELETE', '/api/business/sales/:id', ({ params }) => biz.deleteSale(params.id))
route('POST', '/api/business/invoices', ({ body }) => biz.saveInvoice(body))
route('POST', '/api/business/invoices/from-sale', ({ body }) => biz.invoiceFromSale(body.saleId))
route('DELETE', '/api/business/invoices/:id', ({ params }) => biz.deleteInvoice(params.id))
route('POST', '/api/business/purchases', ({ body }) => biz.savePurchase(body))
route('DELETE', '/api/business/purchases/:id', ({ params }) => biz.deletePurchase(params.id))
route('POST', '/api/business/suppliers', ({ body }) => biz.saveSupplier(body))
route('DELETE', '/api/business/suppliers/:id', ({ params }) => biz.deleteSupplier(params.id))
route('POST', '/api/business/marketing/posts', ({ body }) => biz.savePost(body))
route('DELETE', '/api/business/marketing/posts/:id', ({ params }) => biz.deletePost(params.id))
route('POST', '/api/business/marketing/campaigns', ({ body }) => biz.saveCampaign(body))
route('DELETE', '/api/business/marketing/campaigns/:id', ({ params }) => biz.deleteCampaign(params.id))
route('GET', '/api/business/social/facebook', () => biz.getFacebookFeed())
route('POST', '/api/business/social/facebook/comment', ({ body }) => biz.replyFacebookComment(body))
route('POST', '/api/business/social/facebook/message', ({ body }) => biz.sendFacebookMessage(body))
route('POST', '/api/business/social/publish', ({ body }) => biz.publishMultiSocial(body))
route('POST', '/api/business/support/tickets', ({ body }) => biz.saveTicket(body))
route('DELETE', '/api/business/support/tickets/:id', ({ params }) => biz.deleteTicket(params.id))
route('POST', '/api/business/support/templates', ({ body }) => biz.saveTemplate(body))
route('DELETE', '/api/business/support/templates/:id', ({ params }) => biz.deleteTemplate(params.id))
route('POST', '/api/business/kpis', ({ body }) => biz.saveKpi(body))
route('DELETE', '/api/business/kpis/:id', ({ params }) => biz.deleteKpi(params.id))
route('POST', '/api/business/tasks', ({ body }) => biz.saveTask(body))
route('DELETE', '/api/business/tasks/:id', ({ params }) => biz.deleteTask(params.id))
route('GET', '/api/business/export', async ({ query }) => ({ __raw: await biz.exportCsv(query.get('kind') || 'sales') }))
route('POST', '/api/business/import-csv', ({ body }) => biz.importCsv(body.kind, body.csv, body.channel))
route('GET', '/api/business/backup', () => biz.exportBackup())
route('POST', '/api/business/backup', ({ body }) => biz.importBackup(body))
route('POST', '/api/business/ai', ({ body }) => biz.aiBusiness(body.kind, body.payload || {}))
route('GET', '/api/business/chat', () => bizAi.getBusinessChatState())
route('POST', '/api/business/chat/threads', ({ body }) => bizAi.createChatThread(body))
route('DELETE', '/api/business/chat/threads/:id', ({ params }) => bizAi.deleteChatThread(params.id))
route('POST', '/api/business/chat/send', ({ body }) => bizAi.sendBusinessChat(body))
route('POST', '/api/business/chat/apply', ({ body }) => bizAi.applyBusinessChatAction(body))
route('PUT', '/api/business/chat/memory', ({ body }) => bizAi.saveAiMemory(body))
route('GET', '/api/business/daraz/status', ({ req }) => daraz.getDarazStatus(req.headers.host || ''))
route('POST', '/api/business/daraz/config', ({ body }) => daraz.saveDarazConfig(body))
route('POST', '/api/business/daraz/exchange', ({ body }) => daraz.exchangeDarazCode(body.code))
route('GET', '/api/business/daraz/callback', async ({ query }) => {
  const code = query.get('code') || ''
  try {
    const out = await daraz.exchangeDarazCode(code)
    return { __raw: { data: daraz.renderOAuthCallbackHtml({ ok: true, message: out.verifyMsg || 'Daraz store authorized and connected.' }), type: 'text/html; charset=utf-8' } }
  } catch (e) {
    return { __raw: { data: daraz.renderOAuthCallbackHtml({ ok: false, message: e.message || 'Authorization failed' }), type: 'text/html; charset=utf-8' } }
  }
})
route('POST', '/api/business/daraz/refresh', () => daraz.refreshDarazToken())
route('POST', '/api/business/daraz/disconnect', () => daraz.disconnectDaraz())
route('POST', '/api/business/daraz/sync', ({ body }) => daraz.syncDarazStore(body || {}))
route('GET', '/api/business/daraz/products', ({ query }) => daraz.getDarazProducts({
  filter: query.get('filter') || 'all',
  limit: query.get('limit') || 50,
  offset: query.get('offset') || 0,
  search: query.get('search') || ''
}))
route('GET', '/api/business/daraz/orders', ({ query }) => daraz.getDarazOrders({
  days: query.get('days') || 30,
  status: query.get('status') || '',
  limit: query.get('limit') || 50,
  offset: query.get('offset') || 0
}))
route('GET', '/api/business/daraz/finance', ({ query }) => daraz.getDarazFinance({ days: query.get('days') || 30 }))
route('GET', '/api/business/daraz/categories', ({ query }) => daraz.getDarazCategories(query.get('q') || ''))
route('GET', '/api/business/daraz/category-attrs', ({ query }) => daraz.getDarazCategoryAttributes(query.get('id') || ''))
route('GET', '/api/business/daraz/brands', ({ query }) => daraz.getDarazBrands({ search: query.get('q') || '', startRow: query.get('startRow') || 0, pageSize: query.get('pageSize') || 50 }))
route('POST', '/api/business/daraz/image/migrate', ({ body }) => daraz.migrateDarazImage(body.url))
route('POST', '/api/business/daraz/products/price-qty', ({ body }) => daraz.updateDarazPriceQuantity(body))
route('POST', '/api/business/daraz/products/create', ({ body }) => daraz.createDarazProduct(body))
route('POST', '/api/business/daraz/products/update', ({ body }) => daraz.updateDarazProduct(body))
route('POST', '/api/business/daraz/products/deactivate', ({ body }) => daraz.deactivateDarazProduct(body))
route('POST', '/api/business/daraz/orders/providers', ({ body }) => daraz.getDarazShipmentProviders(body))
route('POST', '/api/business/daraz/orders/pack', ({ body }) => daraz.packDarazOrder(body))
route('POST', '/api/business/daraz/orders/document', ({ body }) => daraz.getDarazPackageDocument(body))
route('POST', '/api/business/daraz/orders/rts', ({ body }) => daraz.readyToShipDarazPackage(body))
route('POST', '/api/business/daraz/orders/cancel/validate', ({ body }) => daraz.validateDarazCancel(body))
route('POST', '/api/business/daraz/orders/cancel', ({ body }) => daraz.cancelDarazOrder(body))
route('GET', '/api/business/daraz/im/sessions', ({ query }) => daraz.getDarazImSessions({ days: query.get('days') || 30, pageSize: query.get('pageSize') || 20, lastSessionId: query.get('lastSessionId') || '' }))
route('GET', '/api/business/daraz/im/messages', ({ query }) => daraz.getDarazImMessages({ sessionId: query.get('sessionId') || '', days: query.get('days') || 30, pageSize: query.get('pageSize') || 20 }))
route('POST', '/api/business/daraz/im/send', ({ body }) => daraz.sendDarazImMessage(body))
route('POST', '/api/business/daraz/im/read', ({ body }) => daraz.markDarazImRead(body))
route('GET', '/api/business/daraz/reviews', ({ query }) => daraz.getDarazReviews({ itemId: query.get('itemId') || '', days: query.get('days') || 90, page: query.get('page') || 1 }))
route('POST', '/api/business/daraz/reviews/reply', ({ body }) => daraz.replyDarazReview(body))
route('GET', '/api/business/daraz/promotions', ({ query }) => daraz.getDarazPromotions({ status: query.get('status') || '' }))
route('POST', '/api/business/daraz/promotions/voucher', ({ body }) => daraz.createDarazVoucher(body))
route('POST', '/api/business/daraz/promotions/toggle', ({ body }) => daraz.toggleDarazPromotion(body))

function match(parts, u) {
  if (parts.length !== u.length) return null
  const params = {}
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].startsWith(':')) params[parts[i].slice(1)] = decodeURIComponent(u[i])
    else if (parts[i] !== u[i]) return null
  }
  return params
}

const BIG_BODIES = ['/api/attachments', '/api/circuit/import', '/api/case/mesh']

async function readBody(req, limit = 4 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw httpError(413, 'Body too large')
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8')
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    throw httpError(400, 'Invalid JSON body')
  }
}

async function send(req, res, status, data, type = 'application/json', { sandbox = false, cacheControl = 'no-store', etag } = {}) {
  let body = type === 'application/json' ? Buffer.from(JSON.stringify(data)) : Buffer.isBuffer(data) ? data : Buffer.from(data)
  const headers = {
    'content-type': type,
    'cache-control': cacheControl,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': sandbox ? SVG_CSP : APP_CSP
  }
  if (etag) headers.etag = etag
  if (body.length > 1024 && COMPRESSIBLE.test(type) && /\bgzip\b/i.test(req.headers['accept-encoding'] || '')) {
    body = await gzip(body)
    headers['content-encoding'] = 'gzip'
    headers.vary = 'accept-encoding'
  }
  headers['content-length'] = body.length
  res.writeHead(status, headers)
  res.end(body)
}

async function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1)
  let full = path.resolve(PUBLIC, rel)
  if (!full.startsWith(PUBLIC + path.sep)) return send(req, res, 403, { error: 'Forbidden' })
  let st = await fsp.stat(full).catch(() => null)
  if (!st?.isFile()) {
    full = path.join(PUBLIC, 'index.html')
    st = await fsp.stat(full)
  }
  const etag = `W/"${Math.trunc(st.mtimeMs).toString(36)}-${st.size.toString(36)}"`
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { etag, 'cache-control': 'no-cache' })
    return res.end()
  }
  const type = MIME[path.extname(full)] || 'application/octet-stream'
  const wantsGzip = st.size > 1024 && COMPRESSIBLE.test(type) && /\bgzip\b/i.test(req.headers['accept-encoding'] || '')
  const key = `${full}:${st.mtimeMs}:${st.size}:${wantsGzip ? 'gz' : 'raw'}`
  let body = staticCache.get(key)
  if (!body) {
    const raw = await fsp.readFile(full)
    body = wantsGzip ? await gzip(raw) : raw
    if (staticCache.size >= STATIC_CACHE_MAX) staticCache.delete(staticCache.keys().next().value)
    staticCache.set(key, body)
  }
  const headers = {
    'content-type': type,
    'cache-control': 'no-cache',
    etag,
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'referrer-policy': 'no-referrer',
    'content-security-policy': APP_CSP,
    'content-length': body.length
  }
  if (wantsGzip) {
    headers['content-encoding'] = 'gzip'
    headers.vary = 'accept-encoding'
  }
  res.writeHead(200, headers)
  res.end(body)
}

const server = http.createServer(async (req, res) => {
  try {
    if (!ALLOWED_HOSTS.has(req.headers.host || '')) throw httpError(421, 'Bad host')
    const url = new URL(req.url, `http://${req.headers.host}`)
    if (req.method !== 'GET') {
      const origin = req.headers.origin
      if (origin && !ALLOWED_HOSTS.has(origin.replace(/^https?:\/\//, ''))) throw httpError(403, 'Bad origin')
      if (req.headers['x-agent-hub'] !== '1') throw httpError(403, 'Missing header')
    }
    if (!url.pathname.startsWith('/api/')) return await serveStatic(req, res, url.pathname)
    const q = url.searchParams
    if (url.pathname === '/api/media/raw' && (req.method === 'GET' || req.method === 'HEAD')) return await streamMedia(req, res, q.get('project'), q.get('path'), q.get('dl') === '1')
    if (url.pathname === '/api/media/thumb' && req.method === 'GET') return await streamThumb(req, res, q.get('project'), q.get('path'), Number(q.get('w')) || 240)
    if (url.pathname === '/api/media/upload' && req.method === 'POST') return send(req, res, 200, await uploadMedia(req, q.get('project'), q.get('path'), q.get('name')))
    let handler = exactRoutes.get(`${req.method} ${url.pathname}`)
    let params = handler ? {} : null
    if (!handler) {
      const u = url.pathname.split('/')
      for (const r of paramRoutes) {
        if (r.method !== req.method) continue
        params = match(r.parts, u)
        if (params) {
          handler = r.handler
          break
        }
      }
    }
    if (handler) {
      const body = req.method === 'GET' ? {} : await readBody(req, BIG_BODIES.includes(url.pathname) ? 30 * 1024 * 1024 : undefined)
      const out = await handler({ params, query: url.searchParams, body, req })
      if (out?.__raw) return send(req, res, 200, out.__raw.data, out.__raw.type, { sandbox: Boolean(out.__raw.sandbox) })
      return send(req, res, 200, out)
    }
    throw httpError(404, 'Not found')
  } catch (e) {
    if (!e.status) console.error(e)
    await send(req, res, e.status || 500, { ...(e.extra || {}), error: e.message })
  }
})

server.on('upgrade', (req, socket) => {
  const { pathname } = new URL(req.url, 'http://x')
  if (pathname === '/ws/mirror') return openMirror(req, socket, ALLOWED_HOSTS)
  if (pathname === '/ws/terminal') return openTerminal(req, socket, ALLOWED_HOSTS)
  if (pathname !== '/ws') return socket.destroy()
  handleUpgrade(req, socket, { allowed: ALLOWED_HOSTS, onConnect: send => send({ type: 'hello', runs: listRuns(), procs: listProcs() }) })
})

await initRuns()
listTemplates().catch(() => {})
pruneAttachments().catch(() => {})
pruneThumbs().catch(() => {})
await cleanupOrphans()
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopAll()
    closeAllSerial()
    closeAllMirrors()
    closeAllTerminals()
    setTimeout(() => process.exit(0), 300)
  })
}
setInterval(async () => {
  if (!clientCount()) return
  broadcast({ type: 'system', system: await system().catch(() => null) })
  const { list } = await knownProjectPaths().catch(() => ({ list: [] }))
  broadcast({ type: 'external', list: await external(list) })
}, 10000).unref()
server.listen(PORT, HOST, () => {
  console.log(`Agent Hub on http://localhost:${PORT}`)
  ensureScan().catch(e => console.error(e))
  knownProjects().catch(() => {})
  startWatchers()
  startModelScan()
})
