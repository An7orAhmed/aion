import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { listTrash, restoreTrash, purgeTrash } from '../../../core/trash.js'
import { getSettings, setSettings } from '../../../core/settings.js'
import { IS_WIN, openCommand, pickFolder, saveAs } from '../../../core/platform.js'
import { PORT, readBytes } from '../../../core/http.js'
import { listJobs, getJob } from '../../../core/jobs.js'
import { isHostBusy } from '../../../core/host.js'
import { moveOutput, outputRoot, outputState, placeOf } from '../../../core/output.js'
import { readText, writeText, httpError, listBackups, readBackup, restoreBackup } from '../../../core/files.js'
import { hasActiveChat } from '../../ai-agents/server/runs.js'
import { quickScan, quickClean } from './quickclean.js'
import { scanCleaner, runCleaner } from './cleaner.js'
import { studioState, switchStudio } from './studio.js'

const run = promisify(execFile)
const SERVICE_LABEL = 'local.aion'
const MAX_SAVE = 200 * 1024 * 1024
const managed = () => process.env.XPC_SERVICE_NAME === SERVICE_LABEL || process.env.AION_SHELL === '1'

async function changeOutput({ dir } = {}) {
  if (isHostBusy()) throw httpError(409, 'A tool is working right now, try again when it is done')
  if (hasActiveChat()) throw httpError(409, 'A chat is working right now, try again when it is done')
  return moveOutput(dir)
}

async function openOutput() {
  const root = outputRoot()
  if (!fs.existsSync(root)) throw httpError(404, 'The folder is not there')
  const [bin, args] = openCommand(root)
  await run(bin, args, { timeout: 8000 }).catch(error => {
    if (IS_WIN && typeof error.code === 'number') return
    throw httpError(500, error.message)
  })
  return { ok: true }
}

export function routes(route) {
  route('GET', '/api/file', ({ query }) => readText(query.get('path') || ''))
  route('PUT', '/api/file', ({ body }) => writeText(body.path, body.content))
  route('GET', '/api/settings', () => getSettings())
  route('PUT', '/api/settings', ({ body }) => setSettings(body))
  route('GET', '/api/output', () => outputState())
  route('POST', '/api/output', ({ body }) => changeOutput(body))
  route('POST', '/api/output/open', () => openOutput())
  route('GET', '/api/studio', () => studioState())
  route('POST', '/api/studio', ({ body }) => switchStudio(body))
  route('GET', '/api/service', () => ({ managed: managed(), pid: process.pid, startedAt: Date.now() - process.uptime() * 1000, node: process.version, port: PORT }))
  route('POST', '/api/service/restart', () => {
    if (!managed()) throw httpError(400, 'Only for the AION app or the background service')
    setTimeout(() => process.kill(process.pid, 'SIGTERM'), 300)
    return { ok: true, pid: process.pid }
  })
  route('GET', '/api/jobs', () => listJobs())
  route('GET', '/api/jobs/:id', ({ params }) => getJob(params.id))
  route('POST', '/api/pick-folder', ({ body }) => pickFolder(body))
  route('POST', '/api/save-as', async ({ req, query }) => saveAs({ name: query.get('name'), start: query.get('start') || placeOf('files'), content: await readBytes(req, MAX_SAVE) }), { rawBody: true })
  route('GET', '/api/cleaner', () => scanCleaner())
  route('POST', '/api/cleaner', ({ body }) => runCleaner(body.ids))
  route('GET', '/api/quickclean', () => quickScan())
  route('POST', '/api/quickclean', ({ body }) => quickClean(body))
  route('GET', '/api/trash', () => listTrash())
  route('POST', '/api/trash/restore', ({ body }) => restoreTrash(body.id))
  route('POST', '/api/trash/purge', ({ body }) => purgeTrash(body.id))
  route('GET', '/api/backups', () => listBackups())
  route('GET', '/api/backups/view', ({ query }) => readBackup(query.get('id') || ''))
  route('POST', '/api/backups/restore', ({ body }) => restoreBackup(body.id))
}
