import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { resolve } from './fsbrowse.js'
import { httpError } from './files.js'
import { which, childEnv, killTree, IS_WIN } from './platform.js'

const TIMEOUT = 20000
const MAX_OUT = 200000
const MAX_CODE = 100000
const LANGS = { python: 'python', py: 'python', python3: 'python', js: 'node', javascript: 'node', node: 'node', mjs: 'node' }

const PY_BACKEND = `import atexit, os
from matplotlib.backends.backend_agg import FigureCanvasAgg as FigureCanvas, FigureManagerBase as FigureManager
_count = [0]
def show(*args, **kwargs):
    import matplotlib.pyplot as plt
    for n in plt.get_fignums():
        _count[0] += 1
        plt.figure(n).savefig(os.path.join(os.environ['HUB_FIG_DIR'], 'fig-%03d.png' % _count[0]), dpi=110, bbox_inches='tight')
    plt.close('all')
atexit.register(show)
`

async function pythonBin(root) {
  for (const venv of ['.venv', 'venv']) {
    const bin = path.join(root, venv, IS_WIN ? 'Scripts/python.exe' : 'bin/python')
    if (fs.existsSync(bin)) return bin
  }
  return (await which('python3')) || (await which('python')) || (fs.existsSync('/usr/bin/python3') ? '/usr/bin/python3' : null)
}

export async function runCode(project, body) {
  const lang = LANGS[String(body?.lang || '').toLowerCase()]
  if (!lang) throw httpError(400, 'Only Python and JavaScript can run')
  const code = String(body.code || '')
  if (!code.trim()) throw httpError(400, 'Nothing to run')
  if (code.length > MAX_CODE) throw httpError(413, 'Code too long')
  const { root } = await resolve(project, '')
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hub-run-'))
  try {
    let bin
    let file
    if (lang === 'python') {
      bin = await pythonBin(root)
      if (!bin) throw httpError(400, 'Python not found')
      file = path.join(dir, 'main.py')
      await fsp.writeFile(file, code)
      await fsp.writeFile(path.join(dir, 'hub_backend.py'), PY_BACKEND)
    } else {
      bin = process.execPath
      file = path.join(dir, /^\s*(import|export)\s/m.test(code) ? 'main.mjs' : 'main.js')
      await fsp.writeFile(file, code)
    }
    const started = Date.now()
    const out = await new Promise(done => {
      const child = spawn(bin, lang === 'python' ? ['-u', file] : [file], { cwd: root, env: childEnv({ PYTHONIOENCODING: 'utf-8', MPLBACKEND: 'module://hub_backend', PYTHONPATH: [dir, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter), HUB_FIG_DIR: dir, FORCE_COLOR: '0' }), detached: !IS_WIN, stdio: ['ignore', 'pipe', 'pipe'] })
      const chunks = []
      let size = 0
      let cut = false
      const take = stream => data => {
        if (size >= MAX_OUT) return (cut = true)
        const text = data.toString()
        size += text.length
        chunks.push({ stream, text })
      }
      child.stdout.on('data', take('out'))
      child.stderr.on('data', take('err'))
      const timer = setTimeout(() => {
        chunks.push({ stream: 'err', text: `\nStopped after ${TIMEOUT / 1000}s` })
        killTree(child.pid, 'SIGKILL')
      }, TIMEOUT)
      child.on('error', e => {
        clearTimeout(timer)
        done({ chunks: [{ stream: 'err', text: e.message }], code: -1 })
      })
      child.on('close', exit => {
        clearTimeout(timer)
        if (cut) chunks.push({ stream: 'err', text: '\nOutput cut' })
        done({ chunks, code: exit })
      })
    })
    const figs = (await fsp.readdir(dir)).filter(n => /^fig-\d+\.png$/.test(n)).sort()
    const images = await Promise.all(figs.slice(0, 8).map(async n => `data:image/png;base64,${(await fsp.readFile(path.join(dir, n))).toString('base64')}`))
    return { ...out, images, ms: Date.now() - started, runtime: lang === 'python' ? path.basename(bin) : `node ${process.version}` }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

const PIP_NAMES = { sklearn: 'scikit-learn', cv2: 'opencv-python', PIL: 'pillow', yaml: 'pyyaml', bs4: 'beautifulsoup4', skimage: 'scikit-image', dotenv: 'python-dotenv' }

const execOut = (bin, args, cwd, timeout) => new Promise(done => {
  const child = spawn(bin, args, { cwd, env: childEnv(), detached: !IS_WIN, stdio: ['ignore', 'pipe', 'pipe'] })
  let log = ''
  const add = d => (log = (log + d).slice(-20000))
  child.stdout.on('data', add)
  child.stderr.on('data', add)
  const timer = setTimeout(() => killTree(child.pid, 'SIGKILL'), timeout)
  child.on('error', e => done({ code: -1, log: e.message }))
  child.on('close', code => {
    clearTimeout(timer)
    done({ code, log })
  })
})

export async function installPackage(project, name) {
  const pkg = PIP_NAMES[name] || String(name || '')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/.test(pkg)) throw httpError(400, 'Bad package name')
  const { root } = await resolve(project, '')
  const venv = path.join(root, '.venv')
  const py = path.join(venv, IS_WIN ? 'Scripts/python.exe' : 'bin/python')
  if (!fs.existsSync(py)) {
    const base = (await which('python3')) || (await which('python'))
    if (!base) throw httpError(400, 'Python not found')
    const made = await execOut(base, ['-m', 'venv', venv], root, 120000)
    if (made.code !== 0) throw httpError(500, made.log.trim().split('\n').pop() || 'venv failed')
    const ignore = path.join(root, '.gitignore')
    const current = await fsp.readFile(ignore, 'utf8').catch(() => '')
    if (!/^\.venv\/?$/m.test(current)) await fsp.appendFile(ignore, `${current && !current.endsWith('\n') ? '\n' : ''}.venv/\n`)
  }
  const out = await execOut(py, ['-m', 'pip', 'install', '--disable-pip-version-check', pkg], root, 900000)
  if (out.code !== 0) throw httpError(500, out.log.trim().split('\n').slice(-3).join(' ') || 'pip failed')
  return { ok: true, pkg }
}
