import fs from 'node:fs'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { openChannel, broadcast } from '../../../core/ws.js'
import { HOME, expand } from '../../../core/files.js'
import { IS_MAC, IS_WIN, shQuote, childEnv } from '../../../core/platform.js'

const MAX_HISTORY = 256 * 1024
const MAX_BACKLOG = 2 * 1024 * 1024
const DRAIN_MS = 40
const RESIZE_MS = 80
const TTY_MARK = /\x1b\]777;(\/dev\/[\w/]+)\x07/
const ALT_SCREEN = /\x1b\[\?(?:1049|1047|47)([hl])/g

const MAX_SHELLS = 12
const SHELL_ID = /^[a-z0-9]{1,20}$/

const shells = new Map()

const clamp = (value, min, max, fallback) => Math.min(max, Math.max(min, Math.floor(Number(value)) || fallback))
const sizeFrom = message => ({ cols: clamp(message.cols, 10, 500, 80), rows: clamp(message.rows, 2, 300, 24) })

export const listTerminals = () => [...shells.keys()]
function isFolder(folder) {
  try {
    return path.isAbsolute(folder) && fs.statSync(folder).isDirectory()
  } catch {
    return false
  }
}

const announce = () => broadcast({ type: 'terminals', ids: listTerminals() })

function shellCommand({ cols, rows }) {
  const bin = fs.existsSync(process.env.SHELL || '') ? process.env.SHELL : IS_MAC ? '/bin/zsh' : '/bin/bash'
  const start = `stty rows ${rows} cols ${cols}; printf '\\033]777;%s\\007' "$(tty)"; exec ${shQuote(bin)} -il`
  const script = IS_MAC ? 'script -q /dev/null /bin/sh -c "$1"' : 'script -qfc "$1" /dev/null'
  return ['/bin/sh', ['-c', `cat | { ${script}; kill -TERM 0; }`, 'sh', start]]
}

function applySize(target, { cols, rows }) {
  if (target.tty) execFile('stty', [IS_MAC ? '-f' : '-F', target.tty, 'rows', String(rows), 'cols', String(cols)], () => {})
}

function resize(target, size) {
  if (target.size.cols === size.cols && target.size.rows === size.rows) return
  target.size = size
  clearTimeout(target.resizeTimer)
  target.resizeTimer = setTimeout(() => applySize(target, target.size), RESIZE_MS)
}

function redraw(target) {
  applySize(target, { ...target.size, rows: target.size.rows - 1 })
  target.resizeTimer = setTimeout(() => applySize(target, target.size), RESIZE_MS)
}

function remember(target, chunk) {
  target.history.push(chunk)
  target.bytes += chunk.length
  while (target.bytes > MAX_HISTORY && target.history.length > 1) {
    target.bytes -= target.history.shift().length
    target.trimmed = true
  }
  for (const [, state] of chunk.toString('latin1').matchAll(ALT_SCREEN)) target.fullScreen = state === 'h'
}

function historyOf(target) {
  const data = Buffer.concat(target.history)
  if (!target.trimmed) return data
  const body = data.subarray(data.indexOf(10) + 1)
  return target.fullScreen ? Buffer.concat([Buffer.from('\x1b[?1049h'), body]) : body
}

function throttle(target) {
  if (![...target.channels].some(channel => channel.backlog() > MAX_BACKLOG)) return target.child.stdout.resume()
  target.child.stdout.pause()
  setTimeout(throttle, DRAIN_MS, target)
}

function onOutput(target, chunk) {
  if (!target.tty) {
    const mark = chunk.toString('latin1').match(TTY_MARK)
    if (mark) {
      target.tty = mark[1]
      applySize(target, target.size)
    }
  }
  remember(target, chunk)
  for (const channel of target.channels) channel.binary(chunk)
  throttle(target)
}

function startShell(id, size, folder) {
  const [bin, args] = shellCommand(size)
  const child = spawn(bin, args, {
    cwd: folder || HOME,
    detached: true,
    env: childEnv({ TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'AION', LANG: process.env.LANG || 'en_US.UTF-8' })
  })
  const target = { id, child, size, name: folder && path.basename(folder), channels: new Set(), tty: null, history: [], bytes: 0, trimmed: false, fullScreen: false, resizeTimer: null }
  const finish = error => {
    if (shells.get(id) !== target) return
    shells.delete(id)
    clearTimeout(target.resizeTimer)
    const message = { type: 'exit', error: error?.message || (target.tty ? null : 'Shell did not start') }
    target.channels.forEach(channel => channel.json(message))
  }
  child.stdout.on('data', chunk => onOutput(target, chunk))
  child.stderr.on('data', chunk => onOutput(target, chunk))
  child.stdin.on('error', () => {})
  child.on('error', finish)
  child.on('close', () => finish())
  shells.set(id, target)
  announce()
  return target
}

function closeShell(target) {
  if (!target.child.pid) return
  try {
    process.kill(-target.child.pid, 'SIGHUP')
  } catch {}
}

export const closeAllTerminals = () => shells.forEach(closeShell)

function attach(channel, id, size, folder) {
  const running = shells.get(id)
  if (running) resize(running, size)
  const target = running || startShell(id, size, folder)
  channel.json({ type: 'replay', name: target.name })
  if (target.bytes) channel.binary(historyOf(target))
  channel.json({ type: 'live' })
  target.channels.add(channel)
  if (target.fullScreen) redraw(target)
  return target
}

export function openTerminal(req, socket, allowed) {
  const id = new URL(req.url, 'http://x').searchParams.get('id') || ''
  let target = null
  const refuse = error => {
    channel.json({ type: 'exit', error })
    channel.close()
  }
  const channel = openChannel(req, socket, {
    allowed,
    onMessage: message => {
      if (refusal) return
      if (message.type === 'start' && !target) {
        const folder = message.folder ? expand(String(message.folder)) : null
        if (folder && !shells.has(id) && !isFolder(folder)) return refuse('Folder is missing')
        target = attach(channel, id, sizeFrom(message), folder)
      }
      if (!target || shells.get(id) !== target) return
      if (message.type === 'input') target.child.stdin.write(String(message.data))
      if (message.type === 'resize') resize(target, sizeFrom(message))
      if (message.type === 'kill') closeShell(target)
    },
    onClose: () => target?.channels.delete(channel)
  })
  const refusal = IS_WIN ? 'Terminal needs macOS or Linux'
    : !SHELL_ID.test(id) ? 'Bad terminal id'
      : !shells.has(id) && shells.size >= MAX_SHELLS ? `Up to ${MAX_SHELLS} terminals` : null
  if (channel && refusal) refuse(refusal)
}
