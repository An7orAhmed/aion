import os from 'node:os'
import { promises as fsp } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { setTimeout as pause } from 'node:timers/promises'
import { IS_MAC, IS_LINUX } from '../../../core/platform.js'

const run = promisify(execFile)
const SAMPLE_MS = 500
const STALE_MS = 30000

function coreTimes(cores) {
  let busy = 0
  let idle = 0
  for (const { times } of cores) {
    busy += times.user + times.nice + times.sys + times.irq
    idle += times.idle
  }
  return { busy, idle }
}

export function busyShare(before, after) {
  const start = coreTimes(before)
  const end = coreTimes(after)
  const busy = end.busy - start.busy
  const idle = end.idle - start.idle
  return busy < 0 || idle < 0 || busy + idle === 0 ? null : busy / (busy + idle)
}

export function cpuMeter({ cpus = os.cpus, now = Date.now, wait = pause } = {}) {
  let last = null
  return async () => {
    if (!last || now() - last.at > STALE_MS) {
      last = { at: now(), cores: cpus() }
      await wait(SAMPLE_MS)
    }
    const next = { at: now(), cores: cpus() }
    const share = busyShare(last.cores, next.cores)
    last = next
    return share
  }
}

export function macMemoryUsed(report) {
  const pageSize = Number(report.match(/page size of (\d+)/)?.[1])
  if (!pageSize) return null
  const pages = key => Number(report.match(new RegExp(`${key}:\\s+(\\d+)`))?.[1] || 0)
  return (pages('Anonymous pages') - pages('Pages purgeable') + pages('Pages wired down') + pages('Pages occupied by compressor')) * pageSize
}

export async function memoryUsed() {
  const total = os.totalmem()
  if (IS_MAC) {
    const used = macMemoryUsed(await run('vm_stat').then(r => r.stdout).catch(() => ''))
    if (used) return Math.min(1, used / total)
  }
  if (IS_LINUX) {
    const available = (await fsp.readFile('/proc/meminfo', 'utf8').catch(() => '')).match(/MemAvailable:\s+(\d+)/)
    if (available) return 1 - (Number(available[1]) * 1024) / total
  }
  return 1 - os.freemem() / total
}
