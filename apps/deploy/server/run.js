import { spawn } from 'node:child_process'
import { ENV_PATH, childEnv, killTree } from '../../../core/platform.js'

const MAX_OUTPUT = 4 * 1024 * 1024

export function runProgram(bin, args, { folder, seconds = 60 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: folder, env: childEnv({ PATH: ENV_PATH, NO_COLOR: '1' }), detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const text = { out: '', problem: '' }
    let isLate = false
    child.stdout.setEncoding('utf8').on('data', data => (text.out = (text.out + data).slice(-MAX_OUTPUT)))
    child.stderr.setEncoding('utf8').on('data', data => (text.problem = (text.problem + data).slice(-20000)))
    const timer = setTimeout(() => {
      isLate = true
      killTree(child.pid, 'SIGKILL')
    }, seconds * 1000)
    child.on('error', error => {
      clearTimeout(timer)
      reject(new Error(error.code === 'ENOENT' ? `${bin} is not installed` : error.message))
    })
    child.on('close', code => {
      clearTimeout(timer)
      if (isLate) return reject(new Error(`${bin} took longer than ${seconds} s. Look at the target before you try again`))
      if (code) return reject(new Error(`${bin}: ${(text.problem || text.out).trim().split('\n').slice(-6).join('\n').slice(-1200) || `ended with code ${code}`}`))
      resolve(text)
    })
  })
}
