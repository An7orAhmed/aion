import { execFile } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { httpError } from '../../../core/files.js'
import { callHost } from '../../../core/host.js'
import { runTool, waitApproval } from '../../../core/tools.js'

const APP = 'Google Chrome'
const UPLOADS = ['Upload', 'Upload file', 'Upload thumbnail']
const TICK_TRIES = 3
const TICK_SECONDS = 1.5
const POLL_MS = 400
const ASK_SECONDS = 50
const start = promisify(execFile)

const desktop = (op, input, options) => callHost('desktop', 'server/index.js', op, input, options)
const openChrome = (...url) => start('/usr/bin/open', ['-a', APP, ...url]).catch(() => {
  throw httpError(503, 'Google Chrome is not installed')
})

async function askOnce() {
  const { approval } = await runTool('desktop.look', { window: APP, limit: 1 }, { by: 'Studio' })
  if (!approval) return
  let item
  do item = await waitApproval(approval, ASK_SECONDS)
  while (['waiting', 'running'].includes(item.status))
  if (item.status !== 'done') throw httpError(403, item.error || 'Chrome was not allowed')
}

export function createChrome({ hosts, open = openChrome, call = desktop, allowFirst = askOnce, pause = sleep }) {
  const isForUs = reason => hosts.some(host => (reason.startsWith('AION Bot wants to give the file ') && reason.endsWith(` to ${host} in ${APP}`))
    || UPLOADS.some(name => reason === `AION Bot wants to press button "${name}" in ${host} in ${APP}`))

  async function run(op, input) {
    const reason = await call(op, input, { part: 'asks' })
    if (reason && !isForUs(reason)) throw httpError(409, 'Chrome shows something else now. Try again')
    return call(op, input, { context: { allowed: reason } })
  }

  async function look(find) {
    const { page, items } = await run('look', { window: APP, find, all: false, from: 0, limit: 30 })
    return hosts.includes(URL.parse(page || '')?.host) ? items : []
  }

  async function seek(find, wanted, seconds) {
    const end = Date.now() + seconds * 1000
    while (true) {
      const line = (await look(find)).find(item => wanted.test(item.replace(/^e\d+ /, '')))
      if (line) return line.split(' ')[0]
      if (Date.now() >= end) return null
      await pause(POLL_MS)
    }
  }

  async function need(find, wanted, seconds = 20) {
    const id = await seek(find, wanted, seconds)
    if (!id) throw httpError(504, `"${find}" did not show in Chrome. Are you signed in there?`)
    return id
  }

  async function press(...target) {
    const id = await need(...target)
    await open()
    return run('press', { id, how: 'press' })
  }

  return {
    async open(url) {
      await open(url)
      await allowFirst()
    },
    need,
    seek,
    press,
    async tick(find, name) {
      const isOn = new RegExp(`^${name} on\\b`)
      for (let tries = 0; tries < TICK_TRIES; tries++) {
        await press(find, new RegExp(`^${name} (on|off)`))
        if (await seek(find, isOn, TICK_SECONDS)) return
      }
      throw httpError(409, `"${find}" did not stay on, set it in Chrome`)
    },
    async write(text, ...target) {
      const id = await need(...target)
      await open()
      return run('write', { id, text, enter: false })
    },
    give: file => run('file', { window: APP, file })
  }
}
