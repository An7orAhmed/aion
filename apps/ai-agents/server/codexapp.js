import fs from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec$ = promisify(execFile)

export const CODEX_POLICY = {
  auto: { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  'read-only': { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  'workspace-write': { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  full: { sandbox: 'danger-full-access', approvalPolicy: 'never', approvalsReviewer: 'user' }
}

export const CODEX_FEATURES = ['-c', 'features.default_mode_request_user_input=true']

export function appServerArgs(runtimeArgs) {
  const args = []
  for (let i = 0; i < runtimeArgs.length; i++) {
    if (runtimeArgs[i] === '--oss') continue
    if (runtimeArgs[i] === '--local-provider') args.push('-c', `model_provider="${runtimeArgs[++i]}"`)
    else args.push(runtimeArgs[i])
  }
  return ['app-server', ...CODEX_FEATURES, ...args]
}

export function rpcClient(stdin) {
  let next = 1
  const pending = new Map()
  const open = () => !stdin.writableEnded && !stdin.destroyed
  const write = o => open() && stdin.write(`${JSON.stringify(o)}\n`)
  return {
    open,
    request(method, params) {
      return new Promise((resolve, reject) => {
        if (!open()) return reject(new Error('Codex is not running'))
        const id = next++
        pending.set(id, { resolve, reject })
        write({ id, method, params })
      })
    },
    notify: method => write({ method }),
    respond: (id, result) => write({ id, result }),
    reject: (id, message) => write({ id, error: { code: -32601, message } }),
    handle(o) {
      if (o.id == null || o.method || !pending.has(o.id)) return false
      const p = pending.get(o.id)
      pending.delete(o.id)
      if (o.error) p.reject(new Error(o.error.message || 'Codex request failed'))
      else p.resolve(o.result)
      return true
    },
    idle: () => pending.size === 0,
    close() {
      for (const p of pending.values()) p.reject(new Error('Codex closed'))
      pending.clear()
      if (open()) stdin.end()
    }
  }
}

export const codexInput = (text, images) => [{ type: 'text', text }, ...images.map(f => ({ type: 'localImage', path: f.path }))]

export const changeText = changes => (changes || []).map(c => `${c.kind?.type || c.kind || 'edit'} ${c.path}`).join(', ')

export async function makeWorktree(cwd, dir, branch) {
  const { stdout } = await exec$('git', ['-C', cwd, 'rev-parse', '--show-toplevel'])
  const root = stdout.trim()
  await fs.promises.mkdir(path.dirname(dir), { recursive: true })
  await exec$('git', ['-C', root, 'worktree', 'add', '-b', branch, dir, 'HEAD'])
  return path.join(dir, path.relative(root, cwd))
}
