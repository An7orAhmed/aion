import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { httpError } from '../../../core/files.js'

const NAME = 'aion-mac'
const CALL_MS = 20000
const RESTART_MS = 3000
const MOST_RESTARTS = 5
const PLACES = [fileURLToPath(new URL(`../../../native/target/release/${NAME}`, import.meta.url)), path.join(path.dirname(process.execPath), NAME), `/Applications/AION.app/Contents/MacOS/${NAME}`]

async function findHelper() {
  for (const file of PLACES) if (await fsp.access(file, fsp.constants.X_OK).then(() => true, () => false)) return file
  throw httpError(503, 'The Mac helper is missing. Build it with: npm run native')
}

export function createHelper({ find = findHelper, onChange = () => {} } = {}) {
  let child = null
  let wanted = null
  let works = null
  let restarts = 0
  let timer = null

  const isNeeded = ({ mouse, dim }) => Object.values(mouse).some(Boolean) || Object.values(dim).some(Boolean)

  async function call(...input) {
    const file = await find()
    return new Promise((resolve, reject) => {
      execFile(file, input.map(String), { timeout: CALL_MS }, (error, stdout, stderr) => error ? reject(httpError(502, stderr.trim() || 'The Mac helper did not answer')) : resolve(JSON.parse(stdout)))
    })
  }

  function end() {
    clearTimeout(timer)
    const old = child
    child = null
    works = null
    old?.stdin.end()
    old?.kill()
  }

  async function open() {
    const file = await find()
    if (child || !wanted) return
    const mine = spawn(file, ['serve'], { stdio: ['pipe', 'pipe', 'ignore'] })
    child = mine
    mine.stdin.on('error', () => {})
    createInterface({ input: mine.stdout }).on('line', line => {
      if (child !== mine) return
      works = JSON.parse(line).mouse
      if (works) restarts = 0
      onChange()
    })
    const gone = () => {
      if (child !== mine) return
      child = null
      works = null
      if (restarts++ < MOST_RESTARTS) timer = setTimeout(() => open().then(tell).catch(console.error), RESTART_MS)
      onChange()
    }
    mine.once('error', gone)
    mine.once('exit', gone)
  }
  const tell = () => child?.stdin.write(`${JSON.stringify(wanted)}\n`)

  async function use(settings) {
    if (!isNeeded(settings)) {
      wanted = null
      return end()
    }
    wanted = settings
    clearTimeout(timer)
    if (!child) {
      restarts = 0
      await open()
    }
    tell()
  }
  return { call, use, stop: () => {
    wanted = null
    end()
  }, state: () => works, pid: () => child?.pid ?? null }
}
