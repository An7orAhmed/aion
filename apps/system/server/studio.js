import { callHost, stopHost } from '../../../core/host.js'
import { getJob, startJob } from '../../../core/jobs.js'
import { getSettings, setStudio } from '../../../core/settings.js'
import { turnOn } from './turnon.js'

const HOUR_MS = 3600 * 1000
const ask = (name, input = {}, timeout = 300 * 1000) => callHost('studio', 'server/index.js', name, input, { timeout })
let current = null

export async function studioState() {
  const { studioEnabled: on } = await getSettings()
  const job = current && getJob(current.id)
  const isRunning = job?.status === 'running'
  const lines = job?.log.trim().split('\n') || []
  return {
    on,
    ...(isRunning ? { working: lines.slice(-1)[0]?.trim() || 'Starting' } : {}),
    ...(job?.status === 'failed' ? { problem: lines.at(-1) } : {}),
    ...(current ? { job: current.id, left: current.left } : {}),
    ...(isRunning ? {} : await ask('health'))
  }
}

export async function switchStudio({ on }) {
  const isRunning = current && getJob(current.id).status === 'running'
  if (!on) {
    if (isRunning) throw Object.assign(new Error('The health check is still running'), { status: 409 })
    await setStudio(false)
    stopHost('studio')
    current = null
    return { on: false }
  }
  if (!isRunning) {
    const started = { left: [] }
    current = started
    started.id = startJob('studio', 'turn on', [async write => {
      const { left } = await turnOn({
        parts: await ask('parts'),
        check: input => ask('check', input),
        repair: input => ask('repair', input, HOUR_MS),
        progress: input => ask('progress', input),
        switchOn: () => setStudio(true),
        write: text => write(`${text}\n`)
      })
      started.left = left
      return left.length ? `On, without ${left.join('; ')}` : 'On, every part is healthy'
    }]).id
  }
  return { job: current.id, note: 'It checks and repairs every part, then it is on. See system.studio' }
}
