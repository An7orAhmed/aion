import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { httpError } from '../../../core/files.js'
import { IS_WIN, openCommand, revealCommand } from '../../../core/platform.js'
import { resolve } from './fsbrowse.js'
import { kindOf } from './media.js'

const run = promisify(execFile)
const PLAYABLE = ['image', 'video', 'audio']

export async function showFile({ project, path, how } = {}) {
  if (!['reveal', 'open'].includes(how)) throw httpError(400, '"how" is reveal or open')
  const { target } = await resolve(project, path)
  if (!fs.existsSync(target)) throw httpError(404, 'File not found')
  if (how === 'open' && !PLAYABLE.includes(kindOf(target))) throw httpError(400, 'Only pictures, videos and sounds can be opened')
  return launch(target, how)
}

export async function launch(target, how) {
  const [bin, args] = how === 'reveal' ? revealCommand(target) : openCommand(target)
  await run(bin, args, { timeout: 8000 }).catch(error => {
    if (IS_WIN && typeof error.code === 'number') return
    throw httpError(500, error.code === 'ENOENT' ? `${bin} not found` : error.message)
  })
  return { ok: true }
}
