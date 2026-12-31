import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { HOME, DATA_DIR, expand, tilde, httpError, readJson, atomicWrite, writeText } from '../../../core/files.js'
import { placeOf } from '../../../core/output.js'
import { ENV_PATH, IS_WIN, childEnv, shellArgs, killTree, which } from '../../../core/platform.js'
import { startJob, getJob } from '../../../core/jobs.js'
import { knownProjects, pinProject } from '../../projects/server/workspace.js'
import { broadcast } from '../../../core/ws.js'

const VENV = path.join(DATA_DIR, 'tools', 'kaggle')
const BIN_DIR = path.join(VENV, IS_WIN ? 'Scripts' : 'bin')
const CLI = path.join(BIN_DIR, IS_WIN ? 'kaggle.exe' : 'kaggle')
const KAGGLE_DIR = path.join(HOME, '.kaggle')
const TOKEN_FILE = path.join(KAGGLE_DIR, 'access_token')
const META = 'kernel-metadata.json'
const MCP_URL = 'https://www.kaggle.com/mcp'
const HEADERS_HELPER = fileURLToPath(new URL('./kaggle-mcp-headers.js', import.meta.url))
const POLL_MS = Number(process.env.KAGGLE_POLL_MS || 15000)
const MAX_POLL_ERRORS = 5
const LOGIN_TIMEOUT = 300000

const SEGMENT = '[A-Za-z0-9][A-Za-z0-9_.-]*'
const refPattern = (min, max = min) => new RegExp(`^${SEGMENT}(/${SEGMENT}){${min - 1},${max - 1}}$`)

export const SOURCES = {
  dataset: {
    key: 'dataset_sources',
    pattern: refPattern(2),
    folder: ref => ref.split('/')[1],
    download: (ref, dir) => ['datasets', 'download', ref, '-p', dir, '--unzip']
  },
  competition: {
    key: 'competition_sources',
    pattern: refPattern(1),
    folder: ref => ref,
    download: (ref, dir) => ['competitions', 'download', ref, '-p', dir]
  },
  model: {
    key: 'model_sources',
    pattern: refPattern(5),
    folder: ref => ref.split('/').slice(1).join('/'),
    download: (ref, dir) => ['models', 'instances', 'versions', 'download', ref, '-p', dir, '--untar']
  },
  notebook: {
    key: 'kernel_sources',
    pattern: refPattern(2),
    folder: ref => ref.split('/')[1],
    download: (ref, dir) => ['kernels', 'output', ref, '-p', dir]
  }
}

const ACCELERATORS = ['', 'NvidiaTeslaT4', 'TpuV5E8', 'TpuV6E8']

const activeJobs = new Map()

function execCli(args, { cwd = HOME, onData, timeout = 60000 } = {}) {
  return new Promise(resolve => {
    const child = spawn(CLI, args, { cwd, env: childEnv({ PATH: ENV_PATH, PYTHONUNBUFFERED: '1' }), stdio: ['ignore', 'pipe', 'pipe'], detached: !IS_WIN })
    let stdout = ''
    let output = ''
    const collect = chunk => {
      output += chunk
      onData?.(String(chunk))
    }
    child.stdout.on('data', chunk => {
      stdout += chunk
      collect(chunk)
    })
    child.stderr.on('data', collect)
    const timer = setTimeout(() => killTree(child.pid, 'SIGKILL'), timeout)
    const finish = code => {
      clearTimeout(timer)
      resolve({ code, stdout, output })
    }
    child.on('error', error => {
      output += error.message
      finish(1)
    })
    child.on('close', finish)
  })
}

const isInstalled = () => fs.existsSync(CLI)

function requireCli() {
  if (!isInstalled()) throw httpError(400, 'Install the Kaggle CLI first')
}

const lastLine = text => text.trim().split('\n').pop() || 'Kaggle command failed'

async function cliOrThrow(args, options) {
  requireCli()
  const result = await execCli(args, options)
  if (result.code !== 0) throw httpError(502, lastLine(result.output))
  return result
}

async function account() {
  const { code, stdout } = await execCli(['config', 'view'], { timeout: 30000 })
  const read = name => stdout.match(new RegExp(`^- ${name}: (.+)$`, 'm'))?.[1].trim()
  const user = read('username')
  return code === 0 && user && user !== 'None' ? { user, method: read('auth_method') || '' } : null
}

export async function kaggleStatus() {
  const installed = isInstalled()
  return { installed, account: installed ? await account() : null }
}

async function findPython() {
  for (const name of ['python3.13', 'python3.12', 'python3.11', 'python3', 'python']) {
    const [shell, args] = shellArgs(`${name} -c "import sys; sys.exit(sys.version_info < (3, 11))"`)
    const ok = await new Promise(resolve => {
      const child = spawn(shell, args, { stdio: 'ignore', env: childEnv({ PATH: ENV_PATH }) })
      child.on('error', () => resolve(false))
      child.on('close', code => resolve(code === 0))
    })
    if (ok) return name
  }
  return null
}

async function installSteps() {
  const python = path.join(BIN_DIR, IS_WIN ? 'python.exe' : 'python')
  const packages = ['kaggle>=2.2', 'six']
  const step = (command, label) => {
    const [shell, args] = shellArgs(command)
    return [shell, args, { label }]
  }
  if (await which('uv')) {
    return [step(`uv venv --allow-existing --python 3.12 "${VENV}"`, 'create venv'), step(`uv pip install --python "${python}" --upgrade ${packages.map(p => `"${p}"`).join(' ')}`, 'install kaggle')]
  }
  const system = await findPython()
  if (!system) throw httpError(400, 'Needs Python 3.11+ or uv')
  return [step(`${system} -m venv "${VENV}"`, 'create venv'), step(`"${python}" -m pip install --upgrade ${packages.map(p => `"${p}"`).join(' ')}`, 'install kaggle')]
}

function startSingle(key, action, steps, onDone) {
  const running = activeJobs.get(key)
  if (running && getJob(running).status === 'running') return getJob(running)
  const job = startJob('kaggle', action, steps, {
    onDone: async finished => {
      broadcast({ type: 'changed', topic: 'kaggle', at: Date.now() })
      await onDone?.(finished)
    }
  })
  activeJobs.set(key, job.id)
  return job
}

export const installCli = async () => startSingle('install', 'install CLI', await installSteps())

export function loginBrowser() {
  requireCli()
  return startSingle('login', 'sign in', [async write => {
    const { code } = await execCli(['auth', 'login', '--force'], { onData: write, timeout: LOGIN_TIMEOUT })
    if (code !== 0) throw new Error('Sign in failed')
    return 'Signed in'
  }])
}

export async function saveToken(token) {
  requireCli()
  const value = String(token || '').trim()
  if (!/^KGAT_[A-Za-z0-9_-]{8,}$/.test(value)) throw httpError(400, 'Token starts with KGAT_')
  const previous = await fsp.readFile(TOKEN_FILE, 'utf8').catch(() => null)
  await fsp.mkdir(KAGGLE_DIR, { recursive: true, mode: 0o700 })
  await fsp.writeFile(TOKEN_FILE, value, { mode: 0o600 })
  await fsp.chmod(TOKEN_FILE, 0o600)
  const signedIn = await account()
  if (signedIn) return signedIn
  if (previous === null) await fsp.rm(TOKEN_FILE, { force: true })
  else await fsp.writeFile(TOKEN_FILE, previous)
  throw httpError(400, 'Kaggle rejected this token')
}

export async function search(type, query) {
  const commands = { dataset: ['datasets', 'list'], competition: ['competitions', 'list'], model: ['models', 'list'], notebook: ['kernels', 'list'] }
  if (!commands[type]) throw httpError(400, 'Unknown type')
  const { stdout } = await cliOrThrow([...commands[type], `--search=${String(query || '').slice(0, 100)}`, '--format', 'json'])
  const start = stdout.indexOf('[')
  if (start < 0) return []
  const rows = JSON.parse(stdout.slice(start, stdout.lastIndexOf(']') + 1))
  return rows.slice(0, 20).map(row => ({ ref: String(row.ref).replace(/^https?:\/\/[^/]+\/(competitions|c)\//, ''), title: row.title || '' }))
}

export async function quota() {
  const { stdout } = await cliOrThrow(['quota', '--format', 'json'])
  const start = stdout.indexOf('[')
  return start < 0 ? [] : JSON.parse(stdout.slice(start, stdout.lastIndexOf(']') + 1))
}

async function projectDir(project) {
  const { list } = await knownProjects()
  if (!list.some(p => p.path === project)) throw httpError(404, 'Unknown project')
  return expand(project)
}

async function readMeta(dir) {
  const meta = await readJson(path.join(dir, META), null)
  if (!meta) throw httpError(404, `No ${META}`)
  return meta
}

const writeMeta = (dir, meta) => writeText(path.join(dir, META), JSON.stringify(meta, null, 2) + '\n', { trusted: true })

function sourceOf(type, ref) {
  const source = SOURCES[type]
  const value = String(ref || '').trim()
  if (!source || !source.pattern.test(value)) throw httpError(400, `Invalid ${type || 'source'} reference`)
  return { source, value }
}

const inputDir = (dir, source, ref) => path.join(dir, 'input', source.folder(ref))

const hasFiles = dir => fs.existsSync(dir) && fs.readdirSync(dir).length > 0

export async function projectInfo(project) {
  const dir = await projectDir(project)
  const meta = await readMeta(dir)
  const inputs = Object.entries(SOURCES).flatMap(([type, source]) => (meta[source.key] || []).map(ref => ({ type, ref, downloaded: hasFiles(inputDir(dir, source, ref)) })))
  const outputs = await fsp.readdir(path.join(dir, 'output')).catch(() => [])
  const jobId = activeJobs.get(project)
  return {
    ...await kaggleStatus(),
    id: meta.id || '',
    codeFile: meta.code_file || '',
    accelerator: String(meta.enable_tpu) === 'true' || String(meta.enable_gpu) === 'true' ? meta.machine_shape || 'NvidiaTeslaT4' : '',
    internet: String(meta.enable_internet) === 'true',
    inputs,
    outputs: outputs.filter(name => !name.startsWith('.')).slice(0, 50),
    job: jobId ? getJob(jobId) : null
  }
}

export async function addSource(project, type, ref) {
  const dir = await projectDir(project)
  const { source, value } = sourceOf(type, ref)
  const meta = await readMeta(dir)
  meta[source.key] = [...new Set([...(meta[source.key] || []), value])]
  await writeMeta(dir, meta)
  return { ok: true }
}

export async function removeSource(project, type, ref) {
  const dir = await projectDir(project)
  const { source, value } = sourceOf(type, ref)
  const meta = await readMeta(dir)
  meta[source.key] = (meta[source.key] || []).filter(item => item !== value)
  await writeMeta(dir, meta)
  return { ok: true }
}

function applyAccelerator(meta, accelerator) {
  if (!ACCELERATORS.includes(accelerator)) throw httpError(400, 'Unknown accelerator')
  meta.enable_gpu = String(accelerator.startsWith('Nvidia'))
  meta.enable_tpu = String(accelerator.startsWith('Tpu'))
  meta.machine_shape = accelerator
}

export async function setOptions(project, { accelerator, internet }) {
  const dir = await projectDir(project)
  const meta = await readMeta(dir)
  if (accelerator !== undefined) applyAccelerator(meta, accelerator)
  if (internet !== undefined) meta.enable_internet = String(Boolean(internet))
  await writeMeta(dir, meta)
  return { ok: true }
}

const cliStep = (args, options = {}) => async write => {
  write(`$ kaggle ${args.join(' ')}\n`)
  const { code, output } = await execCli(args, { onData: write, timeout: 3600000, ...options })
  if (code !== 0) throw new Error(/403|forbidden/i.test(output) ? 'Access denied. Accept the rules on kaggle.com first' : 'Failed')
  return 'done'
}

export async function download(project) {
  const dir = await projectDir(project)
  const meta = await readMeta(dir)
  requireCli()
  const steps = Object.entries(SOURCES).flatMap(([type, source]) => (meta[source.key] || []).flatMap(ref => {
    const target = inputDir(dir, source, sourceOf(type, ref).value)
    const fetchStep = cliStep(source.download(ref, target))
    return [async write => {
      await fsp.mkdir(target, { recursive: true })
      await fetchStep(write)
      return type === 'competition' ? unzipAll(target) : `saved ${tilde(target)}`
    }]
  }))
  if (!steps.length) throw httpError(400, 'Add an input first')
  return startSingle(project, 'download inputs', steps)
}

async function unzipAll(dir) {
  const archives = (await fsp.readdir(dir)).filter(name => name.endsWith('.zip'))
  const python = path.join(BIN_DIR, IS_WIN ? 'python.exe' : 'python')
  for (const name of archives) {
    const file = path.join(dir, name)
    const code = await new Promise(resolve => {
      const child = spawn(python, ['-I', '-m', 'zipfile', '-e', file, dir], { stdio: 'ignore' })
      child.on('error', () => resolve(1))
      child.on('close', resolve)
    })
    if (code !== 0) throw new Error(`Could not unzip ${name}`)
    await fsp.rm(file)
  }
  return `saved ${tilde(dir)}`
}

const kernelId = meta => {
  if (!refPattern(2).test(meta.id || '')) throw httpError(400, `Set "id" in ${META}`)
  return meta.id
}

const fetchOutput = (dir, id) => cliStep(['kernels', 'output', id, '-p', path.join(dir, 'output'), '--force'])

async function waitForKernel(id, write) {
  let errors = 0
  let previous = ''
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, POLL_MS))
    const { code, output } = await execCli(['kernels', 'status', id])
    const status = output.match(/has status "(?:\w+\.)?(\w+)"/)?.[1].toLowerCase()
    if (code !== 0 || !status) {
      if (++errors >= MAX_POLL_ERRORS) throw new Error(`Lost track of the run: ${lastLine(output)}`)
      continue
    }
    errors = 0
    if (status !== previous) write(`status: ${status}\n`)
    previous = status
    if (status === 'complete') return
    if (/error|cancel/.test(status)) return output.match(/Failure message: "(.+)"/)?.[1] || status
  }
}

export async function runRemote(project, { timeout } = {}) {
  const dir = await projectDir(project)
  const meta = await readMeta(dir)
  const id = kernelId(meta)
  requireCli()
  const seconds = Number(timeout) || 0
  const args = ['kernels', 'push', '-p', dir, ...(meta.machine_shape ? ['--accelerator', meta.machine_shape] : []), ...(seconds > 0 ? ['-t', String(Math.floor(seconds))] : [])]
  return startSingle(project, 'run on Kaggle', [
    async write => {
      const { code, output } = await execCli(args, { onData: write, timeout: 600000 })
      if (code !== 0 || /push error|^error/im.test(output)) throw new Error('Push failed')
      return 'pushed'
    },
    async write => {
      const failure = await waitForKernel(id, write)
      await fetchOutput(dir, id)(write)
      if (failure) throw new Error(`Run failed: ${failure}`)
      return 'output saved to output/'
    }
  ])
}

export async function pullOutput(project) {
  const dir = await projectDir(project)
  const id = kernelId(await readMeta(dir))
  requireCli()
  return startSingle(project, 'get output', [fetchOutput(dir, id)])
}

const PATHS_CELL = `from pathlib import Path

ON_KAGGLE = Path('/kaggle/input').exists()
INPUT = Path('/kaggle/input' if ON_KAGGLE else 'input')
OUTPUT = Path('/kaggle/working' if ON_KAGGLE else 'output')
OUTPUT.mkdir(parents=True, exist_ok=True)


def source(name):
  matches = [INPUT / name, *INPUT.glob(f'*/{name}'), *INPUT.glob(f'*/*/{name}')]
  return next((path for path in matches if path.exists()), INPUT / name)`

const codeCell = code => ({ cell_type: 'code', execution_count: null, metadata: {}, outputs: [], source: code.split('\n').map((line, index, lines) => index < lines.length - 1 ? `${line}\n` : line) })

const notebook = ref => JSON.stringify({
  cells: [codeCell(PATHS_CELL), codeCell(ref ? `data = source('${ref}')\nprint(*data.rglob('*'), sep='\\n')` : `print(INPUT, OUTPUT)`)],
  metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' }, language_info: { name: 'python' } },
  nbformat: 4,
  nbformat_minor: 4
}, null, 1) + '\n'

const agentRules = name => `# ${name}: Kaggle project

| Path | Role |
|---|---|
| \`${META}\` | Notebook id, accelerator, inputs |
| \`input/\` | Local copy of Kaggle inputs (read only, not in git) |
| \`output/\` | Results, mirrors \`/kaggle/working\` |

- Keep the first notebook cell. Read with \`source('name')\`, write to \`OUTPUT\`
- CLI: \`${tilde(CLI)}\`
- Download input: \`kaggle datasets download owner/name -p input/name --unzip\`
- GPU run: \`kaggle kernels push -p .\` then \`kaggle kernels status <id>\` and \`kaggle kernels output <id> -p output\`
- Quota: \`kaggle quota\`
- Ask before pushing a GPU run, it spends weekly quota
`

async function writeIfMissing(file, content) {
  if (fs.existsSync(file)) return
  await atomicWrite(file, content)
}

async function scaffold(dir, name, user, sourceType, ref, accelerator) {
  const metaFile = path.join(dir, META)
  const pulled = await readJson(metaFile, null)
  const meta = pulled || {
    id: `${user}/${name}`,
    title: name,
    code_file: 'notebook.ipynb',
    language: 'python',
    kernel_type: 'notebook',
    is_private: 'true',
    enable_internet: 'true',
    dataset_sources: [],
    competition_sources: [],
    kernel_sources: [],
    model_sources: []
  }
  if (pulled && !String(pulled.id).startsWith(`${user}/`)) {
    Object.assign(meta, { id: `${user}/${name}`, title: name, is_private: 'true' })
    delete meta.id_no
  }
  if (!pulled || accelerator) applyAccelerator(meta, accelerator)
  if (SOURCES[sourceType] && sourceType !== 'notebook') meta[SOURCES[sourceType].key] = [ref]
  await atomicWrite(metaFile, JSON.stringify(meta, null, 2) + '\n')
  if (!pulled) await writeIfMissing(path.join(dir, 'notebook.ipynb'), notebook(SOURCES[sourceType]?.folder(ref)))
  await writeIfMissing(path.join(dir, 'AGENTS.md'), agentRules(name))
  await writeIfMissing(path.join(dir, 'CLAUDE.md'), '@AGENTS.md\n')
  await writeIfMissing(path.join(dir, '.gitignore'), '.DS_Store\ninput/\noutput/\n.ipynb_checkpoints/\n.mcp.json\n')
  await writeIfMissing(path.join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { kaggle: { type: 'http', url: MCP_URL, headersHelper: `node "${HEADERS_HELPER}"` } } }, null, 2) + '\n')
  await fsp.mkdir(path.join(dir, 'input'), { recursive: true })
  await fsp.mkdir(path.join(dir, 'output'), { recursive: true })
}

export async function createProject(body) {
  requireCli()
  const signedIn = await account()
  if (!signedIn) throw httpError(400, 'Sign in to Kaggle first')
  const name = String(body?.name || '').trim()
  if (!/^[a-z][a-z0-9-]{4,49}$/.test(name)) throw httpError(400, 'Name: 5 to 50 small letters, numbers or -')
  const parent = path.resolve(expand(String(body.parent || placeOf('projects'))))
  if (parent !== HOME && !parent.startsWith(HOME + path.sep)) throw httpError(400, 'Pick a folder inside your home folder')
  const dir = path.join(parent, name)
  if (fs.existsSync(dir)) throw httpError(409, `${tilde(dir)} already exists`)
  const sourceType = body.source || 'blank'
  const ref = sourceType === 'blank' ? '' : sourceOf(sourceType, body.ref).value
  const accelerator = String(body.accelerator || '')
  if (!ACCELERATORS.includes(accelerator)) throw httpError(400, 'Unknown accelerator')
  await fsp.mkdir(dir, { recursive: true })
  const pull = sourceType === 'notebook' ? [cliStep(['kernels', 'pull', ref, '-p', dir, '-m'])] : []
  const job = startJob('kaggle', 'create project', [
    ...pull,
    async () => {
      await scaffold(dir, name, signedIn.user, sourceType, ref, accelerator)
      return `created ${tilde(dir)}`
    }
  ], {
    onDone: async finished => {
      if (finished.status !== 'done') return
      await pinProject(dir)
      broadcast({ type: 'changed', topic: 'tracker', at: Date.now() })
    }
  })
  return { ...job, project: tilde(dir) }
}
