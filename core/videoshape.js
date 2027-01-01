import { execFile } from 'node:child_process'
import fsp from 'node:fs/promises'
import { promisify } from 'node:util'
import { ENV_PATH, childEnv } from './platform.js'

const PROBE = ['-v', 'error', '-protocol_whitelist', 'file', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_side_data=rotation', '-of', 'json']
const WAIT_MS = 10000
const LANES = 6
const run = promisify(execFile)
const known = new Map()

async function probe(file) {
  const { stdout } = await run('ffprobe', [...PROBE, file], { env: childEnv({ PATH: ENV_PATH }), timeout: WAIT_MS })
  const { width, height, side_data_list: extras = [] } = JSON.parse(stdout).streams?.[0] || {}
  if (!width || !height) throw new Error('No picture size')
  const isTurned = Math.abs(extras.find(({ rotation }) => rotation !== undefined)?.rotation || 0) % 180 === 90
  return isTurned ? width > height : height > width
}

export async function isTall(file) {
  try {
    const { mtimeMs, size } = await fsp.stat(file)
    const stamp = `${mtimeMs} ${size}`
    if (known.get(file)?.stamp !== stamp) known.set(file, { stamp, tall: await probe(file) })
    return known.get(file).tall
  } catch {
    return false
  }
}

export async function tallOf(files) {
  const waiting = [...files]
  const tall = new Set()
  const lane = async () => {
    for (let file = waiting.shift(); file; file = waiting.shift()) if (await isTall(file)) tall.add(file)
  }
  await Promise.all(Array.from({ length: LANES }, lane))
  return tall
}
