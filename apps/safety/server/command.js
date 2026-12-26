import { spawn } from 'node:child_process'
import { childEnv, killTree } from '../../../core/platform.js'

const KEEP = 4000
const { NODE_TEST_CONTEXT, NODE_OPTIONS, ...BASE_ENV } = childEnv({ CI: '1', NO_COLOR: '1', FORCE_COLOR: '0' })
const COLORS = /\x1b\[[0-9;]*[A-Za-z]/g
const running = new Set()

process.on('exit', () => running.forEach(pid => killTree(pid, 'SIGKILL')))

export function runCommand(bin, args, { cwd, seconds }) {
  return new Promise(resolve => {
    const started = Date.now()
    const child = spawn(bin, args, { cwd, env: BASE_ENV, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' })
    let text = ''
    let isLate = false
    const add = chunk => (text = (text + chunk).slice(-KEEP))
    const timer = setTimeout(() => {
      isLate = true
      killTree(child.pid, 'SIGKILL')
    }, seconds * 1000)
    const finish = (code, missing = false) => {
      clearTimeout(timer)
      running.delete(child.pid)
      resolve({ code, missing, isLate, text: text.replace(COLORS, '').trim(), seconds: Math.round((Date.now() - started) / 100) / 10 })
    }
    if (child.pid) running.add(child.pid)
    child.stdout.setEncoding('utf8').on('data', add)
    child.stderr.setEncoding('utf8').on('data', add)
    child.on('error', error => finish(null, error.code === 'ENOENT'))
    child.on('close', code => finish(code))
  })
}
