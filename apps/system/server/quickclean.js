import os from 'node:os'
import path from 'node:path'
import fsp from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { IS_MAC, IS_WIN, IS_LINUX } from '../../../core/platform.js'
import { scanCleaner, runCleaner } from './cleaner.js'
import { listeners } from '../../projects/server/ports.js'

const run = promisify(execFile)
const DISK_TARGETS = ['aion-cache', 'temp', 'logs', 'pnpm', 'homebrew', 'android', 'simulator']
const MIN_AGE_SECONDS = 600
const IDLE_CPU = 1
const KILL_AFTER_MS = 3000
const RUNTIME = /^(node|nodejs|deno|bun|npm|npx|pnpm|yarn|tsx|esbuild|vite|next-server|python[\d.]*|uvicorn|gunicorn|flask|ruby|php|dart|dartvm)$/i
const HEADLESS = /(chrome|chromium|chrome-headless-shell)\b.*--headless/i
const IDLE_DAEMON = /GradleDaemon|KotlinCompileDaemon/
const DEV_APP = /^\/(Applications|System|usr\/libexec)\//

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function secondsOf(elapsed) {
  const [, days = 0, hours = 0, minutes, seconds] = elapsed.match(/^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/) || [0, 0, 0, 0, 0]
  return Number(days) * 86400 + Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
}

async function processes() {
  const { stdout } = await run('ps', ['-axww', '-o', 'pid=,ppid=,uid=,tty=,rss=,pcpu=,etime=,command='], { maxBuffer: 32 * 1024 * 1024 })
  return stdout.split('\n').flatMap(line => {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+([\d.]+)\s+(\S+)\s+(.+)$/)
    if (!match) return []
    const [pid, parent, uid] = match.slice(1, 4).map(Number)
    return [{ pid, parent, uid, tty: match[4], memory: Number(match[5]) * 1024, cpu: Number(match[6]), age: secondsOf(match[7]), command: match[8] }]
  })
}

async function managedPids() {
  if (!IS_MAC) return new Set()
  const { stdout } = await run('launchctl', ['list'])
  return new Set(stdout.split('\n').map(line => Number(line.split('\t')[0])).filter(Boolean))
}

async function isService(pid) {
  if (!IS_LINUX) return false
  const group = await fsp.readFile(`/proc/${pid}/cgroup`, 'utf8').catch(() => '')
  return group.trim().endsWith('.service')
}

function isLeftover(p) {
  if (HEADLESS.test(p.command)) return true
  if (IDLE_DAEMON.test(p.command)) return p.cpu < IDLE_CPU
  const bin = p.command.split(' ')[0]
  return !DEV_APP.test(bin) && RUNTIME.test(path.basename(bin))
}

function familyOf(root, all) {
  const family = [root]
  for (const member of family) family.push(...all.filter(p => p.parent === member.pid))
  return family
}

function labelOf(command) {
  if (HEADLESS.test(command)) return 'Headless browser'
  const daemon = command.match(IDLE_DAEMON)
  if (daemon) return daemon[0]
  const [bin, ...args] = command.split(' ')
  const script = args.find(arg => !arg.startsWith('-'))
  return [path.basename(bin), script && script.split('/').slice(-2).join('/')].filter(Boolean).join(' ')
}

async function findOrphans() {
  if (IS_WIN) return []
  const [all, managed, listening] = await Promise.all([processes(), managedPids(), listeners()])
  const uid = os.userInfo().uid
  const ports = new Map(listening.map(l => [l.pid, l.ports]))
  const orphans = []
  for (const p of all) {
    if (p.parent !== 1 || p.uid !== uid || !p.tty.startsWith('?') || p.age < MIN_AGE_SECONDS || managed.has(p.pid) || !isLeftover(p) || await isService(p.pid)) continue
    const family = familyOf(p, all)
    if (family.some(member => member.pid === process.pid)) continue
    orphans.push({
      pid: p.pid,
      label: labelOf(p.command),
      command: p.command.slice(0, 300),
      age: p.age,
      memory: family.reduce((sum, member) => sum + member.memory, 0),
      ports: family.flatMap(member => ports.get(member.pid) || []),
      family: family.map(member => member.pid)
    })
  }
  return orphans.sort((a, b) => b.memory - a.memory)
}

function signal(pids, name) {
  for (const pid of pids) {
    try {
      process.kill(pid, name)
    } catch {}
  }
}

const isAlive = pid => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

async function killOrphans(pids) {
  const picked = (await findOrphans()).filter(o => pids.includes(o.pid))
  const members = picked.flatMap(o => o.family)
  signal(members, 'SIGTERM')
  for (let waited = 0; waited < KILL_AFTER_MS && members.some(isAlive); waited += 200) await wait(200)
  signal(members.filter(isAlive), 'SIGKILL')
  if (members.some(isAlive)) await wait(200)
  const gone = picked.filter(o => !isAlive(o.pid))
  return { killed: gone.length, memory: gone.reduce((sum, o) => sum + o.memory, 0) }
}

async function purgeMemory() {
  if (IS_WIN) return false
  const command = IS_MAC ? ['/usr/sbin/purge'] : ['/bin/sh', '-c', 'sync; echo 1 > /proc/sys/vm/drop_caches']
  return run('sudo', ['-n', ...command], { timeout: 60000 }).then(() => true, () => false)
}

export async function quickScan() {
  const [{ targets }, orphans] = await Promise.all([scanCleaner(DISK_TARGETS), findOrphans()])
  return {
    disk: targets.map(({ id, label, note, size }) => ({ id, label, ...(note ? { note } : {}), size })),
    orphans: orphans.map(({ family, ...orphan }) => orphan)
  }
}

export async function quickClean({ ids = [], pids = [] }) {
  const picked = DISK_TARGETS.filter(id => ids.includes(id))
  const { killed, memory } = pids.length ? await killOrphans(pids) : { killed: 0, memory: 0 }
  const [disk, isPurged] = await Promise.all([picked.length ? runCleaner(picked) : { freed: 0 }, purgeMemory()])
  return { killed, memory, freed: disk.freed, isPurged }
}
