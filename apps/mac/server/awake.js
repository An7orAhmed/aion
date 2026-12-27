import { spawn } from 'node:child_process'
import { httpError } from '../../../core/files.js'

const MOST_MINUTES = 24 * 60

export function createAwake({ onChange = () => {} } = {}) {
  let child = null
  let until = null

  const state = () => ({ on: Boolean(child), until })
  function stop() {
    const old = child
    child = null
    until = null
    old?.kill()
  }
  function set({ minutes = 0 }) {
    const time = Number(minutes)
    if (!(time >= 0 && time <= MOST_MINUTES)) throw httpError(400, `"minutes" is 0 to ${MOST_MINUTES}`)
    stop()
    if (time) {
      const mine = spawn('/usr/bin/caffeinate', ['-di', '-t', String(Math.round(time * 60)), '-w', String(process.pid)], { stdio: 'ignore' })
      child = mine
      until = Date.now() + time * 60000
      const gone = () => {
        if (child !== mine) return
        stop()
        onChange()
      }
      mine.once('error', gone)
      mine.once('exit', gone)
    }
    onChange()
    return state()
  }
  return { state, set, stop }
}
