import fsp from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { tempDir } from '../../../core/output.js'
import { which } from '../../../core/platform.js'

const run = promisify(execFile)
export const WAIT_MS = 270 * 1000
const HINTS = { ffmpeg: 'brew install ffmpeg', 'whisper-cli': 'brew install whisper-cpp', ffprobe: 'brew install ffmpeg' }

export async function runProgram(name, args) {
  const bin = await which(name)
  if (!bin) throw new Error(`${name} is missing. Ask the user to install it: ${HINTS[name]}`)
  return run(bin, args, { timeout: WAIT_MS, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 }).catch(error => {
    throw new Error(error.killed ? 'This takes longer than 4 minutes. Cut the file into parts with video.change' : `${name} failed: ${(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200)}`)
  })
}

export async function inTemp(work) {
  const dir = await tempDir('voice')
  try {
    return await work(dir)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}
