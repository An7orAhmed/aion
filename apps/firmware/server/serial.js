import fs from 'node:fs'
import fsp from 'node:fs/promises'
import tty from 'node:tty'
import path from 'node:path'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { expand, httpError } from '../../../core/files.js'
import { IS_WIN, IS_MAC } from '../../../core/platform.js'
import { broadcast } from '../../../core/ws.js'

const run = promisify(execFile)
const SERIAL = /^(\/dev\/[\w.-]+|COM\d{1,3})$/
const FRAMES = { '8N1': [8, 'N', 1], '8E1': [8, 'E', 1], '8O1': [8, 'O', 1], '8N2': [8, 'N', 2], '7E1': [7, 'E', 1], '7O1': [7, 'O', 1] }
const KEEP_BYTES = 512 * 1024
const FLUSH_MS = 40
const PY_CANDIDATES = [IS_WIN ? '~/.platformio/penv/Scripts/python.exe' : '~/.platformio/penv/bin/python', IS_WIN ? 'python' : 'python3']
const sessions = new Map()
let seq = 0
let pyCache

const publicSession = ({ rs, ws, rfd, wfd, child, chunks, pending, flush, ...s }) => s
const changed = s => broadcast({ type: 'serial.update', session: publicSession(s) })

export const checkPort = port => {
  if (!SERIAL.test(String(port || ''))) throw httpError(400, 'Bad serial port')
  return port
}

function keep(s, buf) {
  const t = Date.now()
  s.rx += buf.length
  s.chunks.push({ t, d: buf })
  s.size += buf.length
  while (s.size > KEEP_BYTES && s.chunks.length > 1) s.size -= s.chunks.shift().d.length
  s.pending.push(buf)
  s.flush ??= setTimeout(() => {
    s.flush = null
    if (!s.pending.length) return
    broadcast({ type: 'serial.data', id: s.id, t: Date.now(), d: Buffer.concat(s.pending.splice(0)).toString('base64'), rx: s.rx })
  }, FLUSH_MS)
}

function sttyArgs(baud, frame) {
  const [bits, parity, stop] = FRAMES[frame]
  return [String(baud), 'raw', '-echo', 'clocal', 'cread', '-crtscts', '-ixon', '-ixoff', `cs${bits}`, parity === 'N' ? '-parenb' : 'parenb', parity === 'O' ? 'parodd' : '-parodd', stop === 2 ? 'cstopb' : '-cstopb']
}

function openUnix(s) {
  const flags = fs.constants.O_NOCTTY | fs.constants.O_NONBLOCK
  try {
    s.rfd = fs.openSync(s.port, fs.constants.O_RDONLY | flags)
    s.wfd = fs.openSync(s.port, fs.constants.O_WRONLY | flags)
  } catch (e) {
    for (const fd of [s.rfd, s.wfd]) if (fd != null) fs.closeSync(fd)
    throw httpError(e.code === 'EBUSY' || e.code === 'EACCES' ? 409 : 400, e.code === 'EBUSY' ? 'Port busy, close other monitors' : e.code === 'ENOENT' ? 'Port not found' : e.message)
  }
  const r = spawn('stty', sttyArgs(s.baud, s.frame), { stdio: [s.rfd, 'ignore', 'pipe'] })
  return new Promise((resolve, reject) => {
    let err = ''
    r.stderr.on('data', d => (err += d))
    r.on('close', code => {
      if (code !== 0) {
        fs.closeSync(s.rfd)
        fs.closeSync(s.wfd)
        return reject(httpError(400, err.trim() || 'Could not set baud rate'))
      }
      s.rs = new tty.ReadStream(s.rfd)
      s.rs.setRawMode(true)
      s.ws = new tty.WriteStream(s.wfd)
      s.rs.on('data', d => keep(s, d))
      s.rs.on('error', () => ended(s, 'Disconnected'))
      s.rs.on('end', () => ended(s, 'Disconnected'))
      s.ws.on('error', () => ended(s, 'Disconnected'))
      resolve()
    })
  })
}

const PS_BRIDGE = `
$a = $args
$p = New-Object System.IO.Ports.SerialPort $a[0], ([int]$a[1]), ([System.IO.Ports.Parity]$a[2]), ([int]$a[3]), ([System.IO.Ports.StopBits]$a[4])
$p.ReadTimeout = 20
$p.Open()
$out = [Console]::OpenStandardOutput()
$in = [Console]::OpenStandardInput()
$ib = New-Object byte[] 4096
$ob = New-Object byte[] 4096
$task = $in.ReadAsync($ib, 0, $ib.Length)
while ($p.IsOpen) {
  if ($task.IsCompleted) {
    if ($task.Result -le 0) { break }
    $p.Write($ib, 0, $task.Result)
    $task = $in.ReadAsync($ib, 0, $ib.Length)
  }
  $n = $p.BytesToRead
  if ($n -gt 0) { $c = $p.Read($ob, 0, [Math]::Min($n, $ob.Length)); $out.Write($ob, 0, $c); $out.Flush() } else { Start-Sleep -Milliseconds 5 }
}
$p.Close()
`

function openWin(s) {
  const [bits, parity, stop] = FRAMES[s.frame]
  const names = { N: 'None', E: 'Even', O: 'Odd' }
  s.child = spawn('powershell.exe', ['-NoProfile', '-Command', `& { ${PS_BRIDGE} }`, s.port, String(s.baud), names[parity], String(bits), stop === 2 ? 'Two' : 'One'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
  s.ws = s.child.stdin
  s.child.stdout.on('data', d => keep(s, d))
  let err = ''
  s.child.stderr.on('data', d => (err += d))
  s.child.on('close', () => ended(s, err.trim().split('\n').pop() || 'Disconnected'))
}

function ended(s, reason) {
  if (s.status !== 'open') return
  release(s)
  s.status = 'closed'
  s.error = s.stopping ? null : reason
  changed(s)
}

function release(s) {
  s.rs?.destroy()
  s.ws?.destroy()
  s.child?.kill()
  s.rs = s.ws = s.child = null
}

export async function openSerial(body) {
  const port = checkPort(body?.port)
  const baud = Number(body?.baud)
  if (!Number.isInteger(baud) || baud < 50 || baud > 4000000) throw httpError(400, 'Bad baud rate')
  const frame = FRAMES[body?.frame] ? body.frame : '8N1'
  for (const s of sessions.values()) {
    if (s.port !== port) continue
    if (s.status === 'open') throw httpError(409, 'Port already open')
    sessions.delete(s.id)
  }
  const s = { id: `s${(++seq).toString(36)}${Date.now().toString(36).slice(-4)}`, project: String(body?.project || ''), port, baud, frame, status: 'open', error: null, openedAt: Date.now(), rx: 0, tx: 0, chunks: [], size: 0, pending: [], flush: null }
  if (IS_WIN) openWin(s)
  else await openUnix(s)
  sessions.set(s.id, s)
  changed(s)
  return publicSession(s)
}

const need = id => {
  const s = sessions.get(id)
  if (!s) throw httpError(404, 'Unknown session')
  return s
}

export function writeSerial(id, body) {
  const s = need(id)
  if (s.status !== 'open') throw httpError(409, 'Port closed')
  const data = body?.hex != null ? Buffer.from(String(body.hex).replace(/[^0-9a-f]/gi, ''), 'hex') : Buffer.from(String(body?.text ?? ''), 'utf8')
  if (!data.length) return { ok: true, tx: s.tx }
  s.ws.write(data)
  s.tx += data.length
  return { ok: true, tx: s.tx }
}

export function closeSerial(id) {
  const s = need(id)
  s.stopping = true
  if (s.status === 'open' || s.status === 'paused') {
    release(s)
    s.status = 'closed'
    s.error = null
    changed(s)
  }
  return { ok: true }
}

export function removeSerial(id) {
  const s = need(id)
  if (s.status === 'open') closeSerial(id)
  sessions.delete(id)
  broadcast({ type: 'serial.delete', id })
  return { ok: true }
}

export const listSerial = () => [...sessions.values()].map(publicSession)

export function serialLog(id) {
  const s = need(id)
  return { ...publicSession(s), chunks: s.chunks.map(c => ({ t: c.t, d: c.d.toString('base64') })) }
}

async function reopen(s) {
  s.stopping = false
  s.status = 'open'
  s.error = null
  try {
    if (IS_WIN) openWin(s)
    else await openUnix(s)
  } catch (e) {
    s.status = 'closed'
    s.error = e.message
  }
  changed(s)
}

export async function pauseSerial(project, port) {
  const hit = [...sessions.values()].filter(s => s.status === 'open' && (port ? s.port === port : s.project === project))
  for (const s of hit) {
    s.stopping = true
    release(s)
    s.status = 'paused'
    changed(s)
  }
  if (hit.length) await new Promise(r => setTimeout(r, 300))
  return hit
}

export async function resumeSerial(list) {
  await new Promise(r => setTimeout(r, 800))
  for (const s of list) if (sessions.get(s.id) === s && s.status === 'paused') await reopen(s)
}

async function pyserial() {
  if (pyCache !== undefined) return pyCache
  pyCache = null
  for (const c of PY_CANDIDATES) {
    const bin = c.includes('/') ? expand(c) : c
    if (bin !== c && !fs.existsSync(bin)) continue
    const ok = await run(bin, ['-c', 'import serial'], { timeout: 8000 }).then(() => true, () => false)
    if (ok) return (pyCache = bin)
  }
  return pyCache
}

const RESET = `import sys, time, serial
s = serial.Serial()
s.port = sys.argv[1]
s.dtr = False
s.rts = True
s.open()
time.sleep(0.12)
s.rts = False
time.sleep(0.05)
s.close()`

export async function resetBoard(id) {
  const s = need(id)
  const py = await pyserial()
  if (!py) throw httpError(400, 'Needs pyserial (PlatformIO or pip install pyserial)')
  const paused = await pauseSerial(null, s.port)
  try {
    await run(py, ['-c', RESET, s.port], { timeout: 8000 })
  } finally {
    await resumeSerial(paused)
  }
  return { ok: true }
}

export async function serialInfo() {
  return { reset: Boolean(await pyserial()), frames: Object.keys(FRAMES) }
}

const PORT_NAME = IS_MAC ? /^cu\.(usb|SLAB|wch|SiLabs|CP210|ch34)/i : /^tty(USB|ACM)\d+$/

export async function serialPorts() {
  if (IS_WIN) {
    const { stdout } = await run('powershell.exe', ['-NoProfile', '-Command', '[System.IO.Ports.SerialPort]::GetPortNames()'], { timeout: 8000 }).catch(() => ({ stdout: '' }))
    return [...new Set(stdout.split(/\r?\n/).map(x => x.trim()).filter(Boolean))].map(id => ({ id, name: id }))
  }
  const names = await fsp.readdir('/dev').catch(() => [])
  return names.filter(n => PORT_NAME.test(n)).sort().map(n => ({ id: path.join('/dev', n), name: n.replace(/^cu\./, '') }))
}

export function closeAllSerial() {
  for (const s of sessions.values()) if (s.status === 'open') release(s)
}
