import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { DATA_DIR, httpError } from '../../../core/files.js'
import { ENV_PATH, childEnv } from '../../../core/platform.js'
import { getSettings } from '../../../core/settings.js'
import { persona, withPersona } from './identity.js'
import { providerRuntime, resolveAntigravityModel } from './providers.js'

const NAMES = { claude: 'Claude Code', codex: 'Codex', antigravity: 'Google Antigravity' }

function agyResponse(out) {
  try {
    return JSON.parse(out.split('\n').filter(l => l.startsWith('{')).pop()).response || ''
  } catch {
    return out
  }
}

export async function askAI(prompt, { cwd = DATA_DIR, timeout = 180000, task = '' } = {}) {
  const settings = await getSettings()
  const saved = settings.ai
  const ai = task === 'business' && settings.businessAi?.agent ? settings.businessAi
    : task === 'commit' && saved.commitModel ? { ...saved, model: saved.commitModel, effort: '' }
      : saved
  const runtime = await providerRuntime(ai.providerId, ai.agent)
  const tmp = ai.agent === 'codex' ? await fsp.mkdtemp(path.join(os.tmpdir(), 'hub-ask-')) : null
  const identity = task === 'commit' ? '' : await persona()
  const last = tmp && path.join(tmp, 'last.txt')
  const agyModel = ai.agent === 'antigravity' && ai.model ? await resolveAntigravityModel(ai.model, ai.effort) : ai.model
  const args = ai.agent === 'claude'
    ? ['-p', '--output-format', 'text', '--permission-mode', 'plan', ...(identity ? ['--append-system-prompt', identity] : []), ...(ai.model ? ['--model', ai.model] : []), ...(ai.effort ? ['--effort', ai.effort] : [])]
    : ai.agent === 'antigravity'
      ? ['--output-format', 'json', '--mode', 'plan', `--print=${identity ? withPersona(prompt, identity) : prompt}`, ...(agyModel ? ['--model', agyModel] : []), ...(ai.effort ? ['--effort', ai.effort] : [])]
      : ['exec', '--skip-git-repo-check', '-s', 'read-only', '--output-last-message', last, ...(ai.model ? ['-m', ai.model] : []), ...(ai.effort ? ['-c', `model_reasoning_effort="${ai.effort}"`] : []), ...(identity ? ['-c', `developer_instructions=${JSON.stringify(identity)}`] : []), ...runtime.args, '-C', cwd, '-']
  try {
    const out = await new Promise((resolve, reject) => {
      const child = spawn(ai.agent === 'antigravity' ? 'agy' : ai.agent, args, { cwd, env: childEnv({ PATH: ENV_PATH, ...runtime.env }), stdio: ['pipe', 'pipe', 'pipe'] })
      let stdout = ''
      let err = ''
      const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
      child.stdout.on('data', d => (stdout += d))
      child.stderr.on('data', d => (err = (err + d).slice(-4000)))
      child.on('error', e => reject(httpError(500, e.code === 'ENOENT' ? `${NAMES[ai.agent]} is not installed` : e.message)))
      child.on('close', code => {
        clearTimeout(timer)
        if (code !== 0) return reject(httpError(500, err.trim().split('\n').pop() || `${NAMES[ai.agent]} failed`))
        resolve(stdout)
      })
      child.stdin.end(ai.agent === 'antigravity' ? '' : prompt)
    })
    const text = last ? await fsp.readFile(last, 'utf8').catch(() => out) : ai.agent === 'antigravity' ? agyResponse(out) : out
    if (!text.trim()) throw httpError(500, 'AI gave no answer')
    return text
  } finally {
    if (tmp) await fsp.rm(tmp, { recursive: true, force: true }).catch(() => {})
  }
}
