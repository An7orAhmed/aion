import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { LIBRARY_DIR } from '../../../core/data.js'
import { HOME, exists, isSecret, tilde } from '../../../core/files.js'
import { ENV_PATH, IS_MAC, killTree, which } from '../../../core/platform.js'

const exec = promisify(execFile)
const KITS_DIR = path.join(LIBRARY_DIR, 'science')
const PYTHON = '3.12'
const MAX_TEXT = 20000
const MAX_CODE = 200000
const SETUP_MS = 280 * 1000
const MAX_SECONDS = 270
const MAX_FILES = 50
const KITS = {
  math: ['numpy', 'scipy', 'sympy', 'pandas', 'matplotlib'],
  learn: ['numpy', 'pandas', 'scikit-learn', 'matplotlib'],
  statistics: ['numpy', 'pandas', 'statsmodels', 'matplotlib'],
  control: ['numpy', 'scipy', 'control', 'matplotlib'],
  fem: ['numpy', 'scipy', 'scikit-fem', 'meshio', 'matplotlib'],
  molecules: ['numpy', 'pandas', 'rdkit'],
  battery: ['numpy', 'pybamm', 'matplotlib'],
  biology: ['numpy', 'biopython'],
  networks: ['numpy', 'networkx', 'matplotlib']
}
const NAME = /^[a-z][a-z0-9-]{0,30}$/
const PACKAGE = /^[A-Za-z0-9][A-Za-z0-9._-]*(\[[A-Za-z0-9,_-]+\])?((==|>=|<=|~=)[0-9][0-9A-Za-z.*]*)?$/

async function uv(args, options) {
  const bin = await which('uv')
  if (!bin) throw new Error('uv is missing. Ask the user to install it: brew install uv')
  const { stdout } = await exec(bin, args, { timeout: SETUP_MS, maxBuffer: 16 * 1024 * 1024, env: { HOME, PATH: ENV_PATH }, ...options }).catch(error => {
    throw new Error(error.killed ? 'The download takes longer than 4 minutes, try again, it goes on where it stopped' : (error.stderr || error.message).trim().slice(-600))
  })
  return stdout
}

const pythonOf = name => path.join(KITS_DIR, name, 'bin', 'python')
const packagesIn = async name => (await fsp.readFile(path.join(KITS_DIR, name, 'packages.json'), 'utf8').then(JSON.parse).catch(() => []))

async function kits() {
  const names = (await fsp.readdir(KITS_DIR).catch(() => [])).filter(name => NAME.test(name) && exists(pythonOf(name)))
  return { ready: Object.fromEntries(await Promise.all(names.map(async name => [name, await packagesIn(name)]))), 'can be set up': Object.fromEntries(Object.entries(KITS).filter(([name]) => !names.includes(name))) }
}

async function setup({ kit, packages = [] }) {
  if (!NAME.test(kit)) throw new Error('"kit" is a short name in small letters')
  const wrong = packages.find(item => !PACKAGE.test(item))
  if (wrong) throw new Error(`"${wrong}" is not a package name`)
  const wanted = [...new Set([...(KITS[kit] || []), ...packages])]
  if (!wanted.length) throw new Error(`Give "packages", or a known kit: ${Object.keys(KITS).join(', ')}`)
  const dir = path.join(KITS_DIR, kit)
  await fsp.mkdir(KITS_DIR, { recursive: true })
  if (!exists(pythonOf(kit))) await uv(['venv', '--quiet', '--no-project', '--no-config', '--python', PYTHON, dir])
  await uv(['pip', 'install', '--quiet', '--no-config', '--only-binary', ':all:', '--compile-bytecode', '--link-mode', 'copy', '--python', pythonOf(kit), ...wanted])
  const list = JSON.parse(await uv(['pip', 'list', '--no-config', '--format', 'json', '--python', pythonOf(kit)])).map(({ name, version }) => `${name} ${version}`)
  await fsp.writeFile(path.join(dir, 'packages.json'), JSON.stringify(list))
  return { kit, folder: tilde(dir), packages: list }
}

const quote = text => JSON.stringify(text)
const rulesOf = ({ python, kit, folder, work }) => `(version 1)
(allow default)
(deny network*)
(deny appleevent-send)
(deny lsopen)
(deny mach-lookup)
(deny signal)
(allow signal (target self))
(deny process-exec*)
(allow process-exec* (subpath ${quote(kit)}) (subpath ${quote(python)}))
(deny file-write*)
(allow file-write* (subpath ${quote(work)}) (literal "/dev/null"))
(deny file-read-data (subpath ${quote(HOME)}) (subpath "/Volumes") (subpath "/private/tmp") (subpath "/private/var/folders"))
(allow file-read-data (subpath ${quote(kit)}) (subpath ${quote(python)}) (subpath ${quote(work)})${folder ? ` (subpath ${quote(folder)})` : ''})
`

async function filesIn(dir) {
  const entries = await fsp.readdir(dir, { recursive: true, withFileTypes: true })
  return entries.filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name))
}

function start(args, { cwd, seconds }) {
  return new Promise((resolve, reject) => {
    const child = spawn('/usr/bin/sandbox-exec', args, { cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { HOME: cwd, TMPDIR: cwd, MPLCONFIGDIR: path.join(cwd, '.cache'), MPLBACKEND: 'Agg', PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', PYTHONDONTWRITEBYTECODE: '1' } })
    const texts = { stdout: '', stderr: '' }
    let isLate = false
    for (const name of ['stdout', 'stderr']) child[name].setEncoding('utf8').on('data', chunk => (texts[name] = (texts[name] + chunk).slice(-MAX_TEXT)))
    const timer = setTimeout(() => {
      isLate = true
      killTree(child.pid, 'SIGKILL')
    }, seconds * 1000)
    child.on('error', reject)
    child.on('close', code => {
      clearTimeout(timer)
      killTree(child.pid, 'SIGKILL')
      resolve({ code, isLate, ...texts })
    })
  })
}

async function run({ kit, code, folder, out, seconds }) {
  if (!IS_MAC) throw new Error('Science runs in the macOS sandbox, other systems are not ready yet')
  if (!NAME.test(kit) || !exists(pythonOf(kit))) throw new Error(`No kit "${kit}" yet. Make it with science.setup, it asks the user`)
  if (!code.trim() || code.length > MAX_CODE) throw new Error(`"code" is 1 to ${MAX_CODE} characters`)
  if (out && exists(out)) throw new Error('"out" is there already, give a new folder')
  const source = folder ? await fsp.realpath(folder).catch(() => null) : null
  if (folder && !(source && (await fsp.stat(source)).isDirectory())) throw new Error(`No folder ${tilde(folder)}`)
  const home = await fsp.realpath(HOME)
  if (source && (isSecret(source) || `${home}/`.startsWith(`${source}/`) || path.relative(home, source).startsWith('.'))) throw new Error('Give one project folder, not a whole home or a hidden folder')
  const limit = Math.min(Math.max(1, seconds), MAX_SECONDS)
  const work = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'science-')))
  try {
    const kitDir = await fsp.realpath(path.join(KITS_DIR, kit))
    const python = path.dirname(path.dirname(await fsp.realpath(pythonOf(kit))))
    const script = path.join(work, '.script.py')
    await fsp.writeFile(script, code)
    const began = Date.now()
    const { code: exit, isLate, stdout, stderr } = await start(['-p', rulesOf({ python, kit: kitDir, folder: source, work }), path.join(kitDir, 'bin', 'python'), '-I', script, ...(source ? [source] : [])], { cwd: work, seconds: limit })
    const made = (await filesIn(work)).filter(file => !path.relative(work, file).startsWith('.'))
    if (out && made.length) {
      await fsp.mkdir(out, { recursive: true })
      for (const file of made) {
        const target = path.join(out, path.relative(work, file))
        await fsp.mkdir(path.dirname(target), { recursive: true })
        await fsp.copyFile(file, target, fsp.constants.COPYFILE_EXCL)
      }
    }
    return {
      worked: exit === 0 && !isLate,
      seconds: Math.round((Date.now() - began) / 100) / 10,
      output: stdout.trim(),
      ...(isLate ? { problem: `Stopped after ${limit} seconds` } : exit ? { problem: stderr.trim().slice(-3000) || `Ended with ${exit}` } : {}),
      ...(made.length ? { files: made.slice(0, MAX_FILES).map(file => out ? tilde(path.join(out, path.relative(work, file))) : path.relative(work, file)), ...(out ? {} : { hint: 'Give "out" to keep these files' }) } : {})
    }
  } finally {
    await fsp.rm(work, { recursive: true, force: true })
  }
}

export const tools = { kits, setup, run }
