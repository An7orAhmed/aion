import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { promisify } from 'node:util'
import { ENV_PATH, childEnv } from '../../../core/platform.js'

const TYPES = ['.jpg', '.png', '.jpeg']
const PROBE = ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0']
const run = promisify(execFile)

async function isTall(video) {
  const { stdout } = await run('ffprobe', [...PROBE, video], { env: childEnv({ PATH: ENV_PATH }), timeout: 10000 }).catch(() => ({ stdout: '' }))
  const [width, height] = stdout.trim().split(',').map(Number)
  return height > width
}

export async function coverOf(video) {
  const name = video.replace(/\.[^.]+$/, '')
  const order = await isTall(video) ? [`${name}-9x16`, name] : [name]
  return order.flatMap(base => TYPES.map(type => base + type)).find(file => fs.existsSync(file)) || null
}
