import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { which } from './platform.js'

const run = promisify(execFile)
const WAIT_MS = 45000
const MAX_BYTES = 20 * 1024 * 1024
const BROWSERS = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']
const FLAGS = ['--headless=new', '--use-mock-keychain', '--disable-gpu', '--no-first-run', '--disable-extensions']

async function findBrowser() {
  for (const file of BROWSERS) if (await fsp.access(file).then(() => true, () => false)) return file
  const found = await which('google-chrome') || await which('chromium') || await which('msedge')
  if (!found) throw new Error('This needs Chrome, Edge or Chromium. Ask the user to install one')
  return found
}

export async function runBrowser(args, { makes } = {}) {
  const bin = await findBrowser()
  const profile = await fsp.mkdtemp(path.join(os.tmpdir(), 'aion-browser-'))
  try {
    const { stdout } = await run(bin, [...FLAGS, `--user-data-dir=${profile}`, ...args], { timeout: WAIT_MS, maxBuffer: MAX_BYTES }).catch(async error => {
      if (makes && await fsp.stat(makes).catch(() => null)) return { stdout: '' }
      throw new Error(error.killed ? 'The browser took too long' : `The browser failed: ${error.message.split('\n')[0].slice(0, 200)}`)
    })
    if (makes && !await fsp.stat(makes).catch(() => null)) throw new Error('The browser made no file')
    return stdout
  } finally {
    await fsp.rm(profile, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}
