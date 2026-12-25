import { spawn } from 'node:child_process'
import { HOME, httpError } from './files.js'
import { ENV_PATH, childEnv } from './platform.js'

const jobs = new Map()
let jobSeq = 0

export function startJob(agentId, action, steps, { onDone } = {}) {
  const id = String(++jobSeq)
  const job = { id, agent: agentId, action, status: 'running', log: '', started: Date.now(), ended: null }
  jobs.set(id, job)
  const write = text => {
    job.log = (job.log + text).slice(-60000)
  }
  ;(async () => {
    for (const step of steps) {
      if (typeof step === 'function') {
        try {
          write(`${await step(write)}\n`)
        } catch (e) {
          write(`${e.message}\n`)
          job.status = 'failed'
          break
        }
        continue
      }
      const [cmd, args, stepOpts = {}] = step
      write(`$ ${stepOpts.label || [cmd, ...args].join(' ')}\n`)
      const code = await new Promise(resolve => {
        const child = spawn(cmd, args, { env: childEnv({ PATH: ENV_PATH, HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1', CI: '1', ...stepOpts.env }), cwd: stepOpts.cwd || HOME, stdio: ['ignore', 'pipe', 'pipe'] })
        child.stdout.on('data', d => write(d.toString()))
        child.stderr.on('data', d => write(d.toString()))
        child.on('error', e => {
          write(`${e.message}\n`)
          resolve(1)
        })
        child.on('close', resolve)
      })
      if (code !== 0) {
        write(`exit ${code}\n`)
        job.status = 'failed'
        break
      }
    }
    if (job.status === 'running') job.status = 'done'
    job.ended = Date.now()
    await Promise.resolve(onDone?.(job)).catch(() => {})
  })()
  return job
}

export function getJob(id) {
  const job = jobs.get(String(id))
  if (!job) throw httpError(404, 'Job not found')
  return job
}

export function listJobs() {
  return [...jobs.values()].slice(-20).reverse().map(({ log, ...j }) => j)
}
