import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { HOME, atomicWrite, expand, isSecret, tilde } from './files.js'

const run = promisify(execFile)
export const SEARCH_PATH = ['~/.local/bin', '/opt/homebrew/bin', '/usr/local/bin', '~/.bun/bin', '~/.npm-global/bin', '~/.cargo/bin', '/usr/bin'].map(expand)
export const ENV_PATH = [...new Set([...SEARCH_PATH, ...(process.env.PATH || '').split(':'), path.dirname(process.execPath)])].join(':')

export const SAFE_GIT = ['-c', 'core.fsmonitor=false']

export const IS_WIN = process.platform === 'win32'

export function childEnv(extra = {}) {
  const { PORT, AION_SHELL, AION_HOST_PORT, ...rest } = process.env
  return { ...rest, ...extra }
}
export const IS_MAC = process.platform === 'darwin'
export const IS_LINUX = process.platform === 'linux'

export function shQuote(s) {
  const str = String(s)
  if (IS_WIN) return `"${str.replace(/["%^&|<>]/g, c => c === '"' ? '\\"' : `^${c}`)}"`
  return `'${str.replace(/'/g, `'\\''`)}'`
}

export function shellArgs(cmd) {
  if (IS_WIN) return ['cmd.exe', ['/d', '/s', '/c', cmd]]
  const sh = process.env.SHELL && fs.existsSync(process.env.SHELL) ? process.env.SHELL : fs.existsSync('/bin/zsh') ? '/bin/zsh' : '/bin/bash'
  return [sh, [/(zsh|bash)$/.test(sh) ? '-lic' : '-c', cmd]]
}

export function killTree(pid, signal = 'SIGTERM') {
  if (!pid) return
  if (IS_WIN) {
    execFile('taskkill', ['/pid', String(pid), '/T', ...(signal === 'SIGINT' ? [] : ['/F'])], () => {})
    return
  }
  try {
    process.kill(-pid, signal)
  } catch {}
}

export function openCommand(target, app) {
  if (IS_MAC) return ['open', [...({ vscode: ['-a', 'Visual Studio Code'], terminal: ['-a', 'Terminal'] }[app] || []), target]]
  if (IS_WIN) {
    if (app === 'vscode') return ['cmd.exe', ['/d', '/c', 'code', target]]
    if (app === 'terminal') return ['cmd.exe', ['/d', '/c', 'start', '', 'cmd', '/K', `cd /d "${target}"`]]
    return ['explorer.exe', [target]]
  }
  if (app === 'vscode') return ['code', [target]]
  if (app === 'terminal') return ['x-terminal-emulator', ['--working-directory', target]]
  return ['xdg-open', [target]]
}

export function revealCommand(file) {
  if (IS_MAC) return ['open', ['-R', file]]
  if (IS_WIN) return ['explorer.exe', [`/select,${file}`]]
  return ['xdg-open', [path.dirname(file)]]
}

async function walkSize(p, deadline) {
  const st = await fsp.lstat(p).catch(() => null)
  if (!st) return 0
  if (!st.isDirectory()) return st.size
  if (Date.now() > deadline) return 0
  const entries = await fsp.readdir(p).catch(() => [])
  let total = 0
  for (const e of entries) total += await walkSize(path.join(p, e), deadline)
  return total
}

export async function sizes(paths, { timeout = 90000 } = {}) {
  const out = new Map()
  const existing = []
  for (const p of paths) if (await fsp.lstat(p).catch(() => null)) existing.push(p)
  if (!existing.length) return out
  if (!IS_WIN) {
    for (let i = 0; i < existing.length; i += 200) {
      const chunk = existing.slice(i, i + 200)
      const res = await run('du', ['-sk', ...chunk], { timeout, maxBuffer: 16 * 1024 * 1024 }).catch(e => ({ stdout: e.stdout || '' }))
      for (const line of res.stdout.split('\n')) {
        const m = line.match(/^(\d+)\t(.+)$/)
        if (m) out.set(m[2], Number(m[1]) * 1024)
      }
    }
  }
  const deadline = Date.now() + timeout
  for (const p of existing) if (!out.has(p)) out.set(p, await walkSize(p, deadline))
  return out
}

export const sizeOf = async p => (await sizes([p])).get(p) || 0

export async function diskInfo(dir) {
  const s = await fsp.statfs(dir).catch(() => null)
  return s ? { total: s.blocks * s.bsize, free: s.bavail * s.bsize } : null
}

export async function which(bin) {
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';') : ['']
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    for (const ext of exts) {
      const full = path.join(dir, bin + ext)
      if (await fsp.access(full, fs.constants.X_OK).then(() => true, () => false)) return full
    }
  }
  return null
}

const PICK_TITLES = { project: 'Choose a project folder', export: 'Choose where to save', output: 'Choose where AION keeps its files' }
const SAVE_TITLE = 'Save as'
const MAC_CANCELLED = '(-128)'
const macScript = (names, choose) => [`on run {${names}}`, 'set startAt to POSIX file startFolder as alias', 'tell application "System Events"', 'activate', `set picked to ${choose} default location startAt`, 'end tell', 'POSIX path of picked', 'end run'].flatMap(line => ['-e', line])
const MAC_PICKER = macScript('pickTitle, startFolder', 'choose folder with prompt pickTitle')
const MAC_SAVER = macScript('pickTitle, startFolder, fileName', 'choose file name with prompt pickTitle default name fileName')
const WIN_PICKER = 'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = $env:PICK_TITLE; $d.SelectedPath = $env:PICK_START; if ($d.ShowDialog() -eq "OK") { $d.SelectedPath }'
const WIN_SAVER = 'Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.SaveFileDialog; $d.Title = $env:PICK_TITLE; $d.InitialDirectory = $env:PICK_START; $d.FileName = $env:PICK_NAME; if ($d.ShowDialog() -eq "OK") { $d.FileName }'
const powershell = script => ['powershell.exe', ['-NoProfile', '-STA', '-Command', script]]

const PICKERS = {
  darwin: (title, start) => [['osascript', [...MAC_PICKER, title, start]]],
  linux: (title, start) => [['zenity', ['--file-selection', '--directory', `--title=${title}`, `--filename=${start}/`]], ['kdialog', ['--getexistingdirectory', start]]],
  win32: () => [powershell(WIN_PICKER)]
}
const SAVERS = {
  darwin: (title, start, name) => [['osascript', [...MAC_SAVER, title, start, name]]],
  linux: (title, start, name) => [['zenity', ['--file-selection', '--save', '--confirm-overwrite', `--title=${title}`, `--filename=${path.join(start, name)}`]], ['kdialog', ['--getsavefilename', path.join(start, name)]]],
  win32: () => [powershell(WIN_SAVER)]
}

async function startFolder(wanted) {
  const full = expand(String(wanted || '').trim())
  const stat = path.isAbsolute(full) ? await fsp.stat(full).catch(() => null) : null
  return stat?.isDirectory() ? path.resolve(full) : HOME
}

async function askDialog(dialogs, title, start, name = '') {
  const from = await startFolder(start)
  for (const [bin, args] of (dialogs[process.platform] || (() => []))(title, from, name)) {
    try {
      const { stdout } = await run(bin, args, { timeout: 300000, env: { ...process.env, PICK_TITLE: title, PICK_START: from, PICK_NAME: name } })
      const picked = stdout.trim().replace(/(?<=.)\/$/, '')
      return picked ? { path: picked, short: tilde(picked) } : { cancelled: true }
    } catch (error) {
      if (error.code === 'ENOENT') continue
      if (IS_MAC && !error.killed && !String(error.stderr).includes(MAC_CANCELLED)) return { error: `The dialog did not open: ${String(error.stderr).trim() || error.message}` }
      return { cancelled: true }
    }
  }
  return { error: 'No file dialog available on this system', unavailable: true }
}

export const pickFolder = ({ purpose, start } = {}) => askDialog(PICKERS, PICK_TITLES[purpose] || PICK_TITLES.project, start)

export async function saveAs({ name, start, content }) {
  const clean = path.basename(String(name || '').replace(/[\\/:\0-\x1f]+/g, '-')) || 'file'
  const picked = await askDialog(SAVERS, SAVE_TITLE, start, clean)
  if (!picked.path) return picked
  const end = path.extname(clean)
  const hasEnd = path.extname(picked.path).toLowerCase() === end.toLowerCase()
  const full = hasEnd ? picked.path : picked.path + end
  if (!hasEnd && fs.existsSync(full)) return { error: `${path.basename(full)} is already there` }
  if (isSecret(full)) return { error: 'Protected name' }
  try {
    await atomicWrite(full, typeof content === 'function' ? content() : content)
  } catch (error) {
    return { error: `Cannot save in ${tilde(path.dirname(full))}: ${error.code || error.message}` }
  }
  return { path: full, short: tilde(full) }
}
