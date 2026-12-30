import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { ENV_PATH, childEnv, which } from '../../../core/platform.js'
import { MODELS, arrivedBytes, fetchModel, hasModel, speechFile } from '../../voice/server/models.js'

const run = promisify(execFile)
const INSTALL_MS = 1700 * 1000
const SPARE_BYTES = 2e9

const model = (id, name, size, need) => ({
  id: `${id}-model`, name, need,
  check: async () => {
    if (!hasModel(size)) return 'is not downloaded'
    return (await fsp.stat(speechFile(size))).size === MODELS[size].size ? null : 'is damaged'
  },
  repair: async () => {
    const file = speechFile(size)
    await fsp.mkdir(path.dirname(file), { recursive: true })
    const { bavail, bsize } = await fsp.statfs(path.dirname(file))
    if (bavail * bsize < MODELS[size].size + SPARE_BYTES) throw new Error('The disk is too full, free 3 GB first')
    await fetchModel(size)
  },
  progress: async () => ({ bytes: await arrivedBytes(size), total: MODELS[size].size })
})

const PARTS = [
  {
    id: 'engine', name: 'Speech engine', need: true,
    check: async () => {
      const bin = await which('whisper-cli')
      if (!bin) return 'is not installed'
      return run(bin, ['--help'], { timeout: 20000 }).then(() => null, () => 'does not start')
    },
    repair: async () => {
      const brew = await which('brew')
      if (!brew) throw new Error('Homebrew is missing. Install it from https://brew.sh, then try again')
      const action = await which('whisper-cli') ? 'reinstall' : 'install'
      await run(brew, [action, 'whisper-cpp'], { timeout: INSTALL_MS, maxBuffer: 1e8, env: childEnv({ PATH: ENV_PATH, HOMEBREW_NO_AUTO_UPDATE: '1', NONINTERACTIVE: '1' }) }).catch(error => {
        throw new Error((error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200))
      })
    }
  },
  model('language', 'Language finder', 'base', true),
  model('english', 'English', 'best', true),
  model('bangla', 'Bangla', 'bangla', false)
]

const partOf = wanted => PARTS.find(({ id }) => id === wanted)

async function check({ part }) {
  const { id, name, need, check: look } = partOf(part)
  const problem = await look()
  return { id, name, need, ok: !problem, ...(problem ? { problem } : {}) }
}

export const engine = {
  parts: async () => PARTS.map(({ id, name, need }) => ({ id, name, need })),
  check,
  repair: ({ part }) => partOf(part).repair(),
  progress: async ({ part }) => await partOf(part).progress?.() || {},
  health: async () => {
    const parts = await Promise.all(PARTS.map(({ id }) => check({ part: id })))
    return { ok: parts.every(({ ok, need }) => ok || !need), parts }
  }
}
