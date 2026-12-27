import path from 'node:path'
import { execFile } from 'node:child_process'
import { DATA_DIR } from '../../../core/files.js'
import { IS_MAC } from '../../../core/platform.js'
import { checkTool, runTool } from '../../../core/tools.js'
import { broadcast } from '../../../core/ws.js'
import { createSchedule } from './schedule.js'
import { timeIn } from './when.js'

const TICK_MS = 15 * 1000
const SHOW = ['-e', 'on run {theText, theTitle}', '-e', 'display notification theText with title theTitle sound name "Glass"', '-e', 'end run']

function tell(notice) {
  broadcast({ type: 'schedule', notice })
  if (IS_MAC) execFile('/usr/bin/osascript', [...SHOW, notice.body, `AION: ${notice.title}`], { timeout: 10000 }, error => error && console.error('Notification', error.message))
}

const schedule = createSchedule({ file: path.join(DATA_DIR, 'schedule.json'), tell, checkTool, runTool: (id, input) => runTool(id, input, { by: 'schedule' }) })
const beat = () => schedule.tick().catch(error => console.error('Schedule', error))
let timer

export function routes(route) {
  route('GET', '/api/schedule', () => schedule.list())
  route('GET', '/api/schedule/brief', () => schedule.brief())
  route('GET', '/api/schedule/results', ({ query }) => schedule.results({ id: query.get('id') }))
  route('GET', '/api/schedule/time', ({ query }) => timeIn(query.get('place'), Date.now()))
  route('POST', '/api/schedule/remind', ({ body }) => schedule.remind(body))
  route('POST', '/api/schedule/tool', ({ body }) => schedule.tool(body))
  route('POST', '/api/schedule/remove', ({ body }) => schedule.remove(body))
}

export function start() {
  timer = setInterval(beat, TICK_MS)
  beat()
}

export const stop = () => clearInterval(timer)
