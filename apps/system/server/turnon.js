import { httpError } from '../../../core/files.js'
import { getJob, startJob } from '../../../core/jobs.js'

const LOOK_MS = 4000
const MAX_TURNS = 20
const amount = bytes => `${(bytes / 1e9).toFixed(1)} GB`

async function repairPart({ id }, { repair, progress, write }) {
  let reached = -1
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const look = async () => {
      const { bytes, total } = await progress({ part: id }).catch(() => ({}))
      if (total) write(`  ${amount(bytes)} of ${amount(total)}`)
      return bytes ?? 0
    }
    const timer = setInterval(look, LOOK_MS)
    try {
      return await repair({ part: id })
    } catch (error) {
      const bytes = await look()
      if (!/takes too long/.test(error.message) || bytes <= reached) throw error
      reached = bytes
    } finally {
      clearInterval(timer)
    }
  }
}

export async function turnOn({ parts, check, repair, progress, switchOn, write }) {
  const left = []
  const broken = new Set()
  for (const part of parts) {
    const group = part.id.split('-')[0]
    if (broken.has(group)) continue
    write(`Checking ${part.name}`)
    let { ok, problem } = await check({ part: part.id })
    if (!ok) {
      write(`Repairing ${part.name}: ${problem}`)
      const failed = await repairPart(part, { repair, progress, write }).then(() => null, error => error.message)
      const after = failed ? { ok: false, problem: failed } : await check({ part: part.id })
      ok = after.ok
      problem = after.problem
    }
    if (ok) {
      write(`Ready: ${part.name}`)
      continue
    }
    if (part.need) throw new Error(`${part.name}: ${problem}`)
    broken.add(group)
    left.push(`${part.name}: ${problem}`)
    write(`Not ready: ${left.at(-1)}`)
  }
  await switchOn()
  return { left }
}

export function makeSwitch({ id, engine, isOn, switchTo }) {
  let current = null
  const jobNow = () => current && getJob(current.id)

  async function state() {
    const job = jobNow()
    const isRunning = job?.status === 'running'
    const lines = job?.log.trim().split('\n') || []
    return {
      on: await isOn(),
      ...(isRunning ? { working: lines.at(-1).trim() || 'Starting' } : {}),
      ...(job?.status === 'failed' ? { problem: lines.at(-1) } : {}),
      ...(current ? { job: current.id, left: current.left } : {}),
      ...(isRunning ? {} : await engine.health())
    }
  }

  async function set({ on }) {
    const isRunning = jobNow()?.status === 'running'
    if (!on) {
      if (isRunning) throw httpError(409, 'The health check is still running')
      await switchTo(false)
      current = null
      return { on: false }
    }
    if (!isRunning) {
      const started = { left: [] }
      current = started
      started.id = startJob(id, 'turn on', [async write => {
        const { left } = await turnOn({ ...engine, parts: await engine.parts(), switchOn: () => switchTo(true), write: text => write(`${text}\n`) })
        started.left = left
        return left.length ? `On, without ${left.join('; ')}` : 'On, every part is healthy'
      }]).id
    }
    return { job: current.id }
  }

  return { state, set }
}
