import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { DATA_DIR, HOME, isSecret, tilde } from '../../../core/files.js'
import { isPrivateFile } from '../../security/server/secrets.js'

const STORE = path.join(DATA_DIR, 'points')
const MAX_BYTES = 25 * 1024 * 1024
const MAX_FILES = 50000
const KEEP = 30
const SHOW = 200
const DIFF_CHARS = 20000
const CLEAN_EVERY = 10
const IGNORED = ['node_modules/', '.venv/', 'venv/', '__pycache__/', '.pio/', '.dart_tool/', 'Pods/', '.next/', '.DS_Store', '']
const FIXED = ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0']
const OUTER = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')))
const PERSON = { GIT_AUTHOR_NAME: 'AION', GIT_AUTHOR_EMAIL: 'aion@localhost', GIT_COMMITTER_NAME: 'AION', GIT_COMMITTER_EMAIL: 'aion@localhost' }

const lines = text => text.split('\0').filter(Boolean)
const joined = list => list.map(item => `${item}\0`).join('')

function gitFor(store, root) {
  return (args, { input = '', index, codes = [0], literal = false } = {}) => new Promise((resolve, reject) => {
    const env = { ...OUTER, ...PERSON, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', ...(index ? { GIT_INDEX_FILE: index } : {}) }
    const child = spawn('git', [...FIXED, ...(literal ? ['--literal-pathspecs'] : []), `--git-dir=${store}`, `--work-tree=${root}`, ...args], { cwd: root, env })
    const [out, problems] = [[], []]
    child.stdout.on('data', chunk => out.push(chunk))
    child.stderr.on('data', chunk => problems.push(chunk))
    child.stdin.on('error', () => {})
    child.on('error', error => reject(error.code === 'ENOENT' ? new Error('git is missing') : error))
    child.on('close', code => codes.includes(code) ? resolve(Buffer.concat(out).toString('utf8')) : reject(new Error(Buffer.concat(problems).toString('utf8').trim().split('\n')[0] || `git ended with ${code}`)))
    child.stdin.end(input)
  })
}

async function open(project) {
  const root = await fsp.realpath(project).catch(() => project)
  const [home, data] = await Promise.all([HOME, DATA_DIR].map(dir => fsp.realpath(dir).catch(() => dir)))
  const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep)
  if (!(await fsp.stat(root).catch(() => null))?.isDirectory() || isInside(home, root) || isInside(root, data)) throw new Error('"project" must be a project folder')
  const store = path.join(STORE, `${crypto.createHash('sha256').update(root).digest('hex').slice(0, 16)}.git`)
  const git = gitFor(store, root)
  if (!fs.existsSync(path.join(store, 'HEAD'))) {
    await fsp.mkdir(store, { recursive: true, mode: 0o700 })
    await git(['init', '-q'])
  }
  await fsp.mkdir(path.join(store, 'info'), { recursive: true })
  await fsp.writeFile(path.join(store, 'info', 'exclude'), IGNORED.join('\n'))
  await fsp.writeFile(path.join(store, 'info', 'attributes'), '* -text -filter -ident -working-tree-encoding -export-subst\n')
  return { root, store, git }
}

async function filesOf({ root, store, git }) {
  const listed = lines(await git(['ls-files', '-z', '-o', '--exclude-standard'], { index: path.join(store, 'no-index') }))
  if (listed.length > MAX_FILES) throw new Error(`More than ${MAX_FILES} files. Pick a smaller folder, or add a .gitignore`)
  const [files, left] = [[], []]
  for (const file of listed) {
    if (file.endsWith('/')) left.push(`${file} (its own git repo)`)
    else if (isSecret(file) || isPrivateFile(file)) left.push(`${file} (private)`)
    else {
      const stat = await fsp.lstat(path.join(root, file)).catch(() => null)
      if (!stat) continue
      if (stat.size > MAX_BYTES) left.push(`${file} (above ${MAX_BYTES / 1024 / 1024} MB)`)
      else files.push(file)
    }
  }
  return { files, left }
}

async function treeOf(box) {
  const [{ files, left }, old] = await Promise.all([filesOf(box), box.git(['ls-files', '-z', '-c'])])
  const wanted = new Set(files)
  const gone = lines(old).filter(file => !wanted.has(file))
  if (gone.length) await box.git(['update-index', '--force-remove', '-z', '--stdin'], { input: joined(gone) })
  await box.git(['update-index', '--add', '--replace', '-z', '--stdin'], { input: joined(files) })
  return { tree: (await box.git(['write-tree'])).trim(), files, left }
}

async function list(git) {
  const text = await git(['for-each-ref', '--format=%(refname:lstrip=2)%00%(tree)%00%(contents:subject)', 'refs/points'])
  return text.split('\n').filter(Boolean).map(line => {
    const [point, tree, note] = line.split('\0')
    return { point, tree, note, at: parseInt(point.slice(1), 36) }
  }).sort((a, b) => b.at - a.at)
}

async function saveNow(box, note, { force = false } = {}) {
  const [{ tree, files, left }, known] = await Promise.all([treeOf(box), list(box.git)])
  const facts = { files: files.length, ...(left.length ? { 'not saved': left.slice(0, SHOW) } : {}) }
  if (!force && known[0]?.tree === tree) return { point: known[0].point, ...facts, note: 'Nothing changed since this point' }
  const commit = (await box.git(['commit-tree', tree], { input: note })).trim()
  const point = `p${Math.max(Date.now(), (known[0]?.at || 0) + 1).toString(36)}`
  await box.git(['update-ref', `refs/points/${point}`, commit])
  const old = known.slice(KEEP - 1)
  for (const item of old) await box.git(['update-ref', '-d', `refs/points/${item.point}`])
  if (old.length && parseInt(point.slice(1), 36) % CLEAN_EVERY === 0) await box.git(['gc', '-q', '--prune=now'])
  return { point, ...facts }
}

async function pick(git, point) {
  const known = await list(git)
  const found = point ? known.find(item => item.point === point) : known[0]
  if (!found) throw new Error(`No point ${point || 'yet, use safety.save'}`)
  return found
}

async function compare({ git }, from, to) {
  const parts = lines(await git(['diff-tree', '-r', '-z', '--no-renames', '--name-status', from, to]))
  return Array.from({ length: parts.length / 2 }, (_, i) => ({ state: parts[2 * i], file: parts[2 * i + 1] }))
}

const turns = new Map()
const inTurn = work => async input => {
  const box = await open(input.project)
  const next = (turns.get(box.store) || Promise.resolve()).then(() => work(box, input))
  turns.set(box.store, next.catch(() => {}))
  return next
}

export const save = inTurn((box, { note = '' }) => saveNow(box, String(note).replace(/\s+/g, ' ').trim().slice(0, 120) || 'Saved'))

export const points = inTurn(async ({ git, root }) => ({
  project: tilde(root),
  points: (await list(git)).map(({ point, note, at }) => ({ point, at: new Date(at).toLocaleString('sv'), note }))
}))

export const changes = inTurn(async (box, { point, file }) => {
  const from = await pick(box.git, point)
  const { tree } = await treeOf(box)
  if (file) {
    const diff = await box.git(['diff-tree', '-p', '--no-ext-diff', '--no-textconv', '--no-renames', from.tree, tree, '--', file], { literal: true })
    return { point: from.point, file, diff: diff.length > DIFF_CHARS ? `${diff.slice(0, DIFF_CHARS)}\n… ${diff.length - DIFF_CHARS} more characters` : diff || 'No change' }
  }
  const all = await compare(box, from.tree, tree)
  const named = wanted => all.filter(({ state }) => wanted.includes(state)).map(item => item.file).slice(0, SHOW)
  return { point: from.point, note: from.note, count: all.length, changed: named('MT'), added: named('A'), deleted: named('D') }
})

export const undo = inTurn(async (box, { point, files }) => {
  const to = await pick(box.git, point || 'given')
  const now = await saveNow(box, `Before going back to ${to.point}`, { force: true })
  const { tree } = await pick(box.git, now.point)
  const all = await compare(box, to.tree, tree)
  const strange = files?.find(name => !all.some(({ file }) => file === name))
  if (strange) throw new Error(`${strange} did not change since ${to.point}`)
  const wanted = files?.length ? all.filter(({ file }) => files.includes(file)) : all
  const isThere = file => fsp.lstat(path.join(box.root, file)).then(() => true, () => false)
  const kept = []
  const back = []
  for (const { state, file } of wanted.filter(item => item.state !== 'A')) {
    if (state === 'D' && await isThere(file)) kept.push(file)
    else back.push(file)
  }
  const rules = back.filter(file => path.basename(file) === '.gitignore')
  const bring = list => list.length ? box.git(['checkout', '-q', to.tree, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: joined(list), literal: true }) : null
  const added = wanted.filter(({ state }) => state === 'A').map(({ file }) => file)
  await bring(rules)
  const ignored = new Set(added.length ? lines(await box.git(['check-ignore', '--no-index', '-z', '--stdin'], { input: joined(added), codes: [0, 1] })) : [])
  const removed = added.filter(file => !ignored.has(file))
  kept.push(...ignored)
  for (const file of removed) {
    await fsp.rm(path.join(box.root, file), { force: true })
    for (let dir = path.dirname(file); dir !== '.'; dir = path.dirname(dir)) if (!await fsp.rmdir(path.join(box.root, dir)).then(() => true, () => false)) break
  }
  await bring(back.filter(file => !rules.includes(file)))
  return { point: to.point, 'brought back': back.length, removed: removed.length, ...(kept.length ? { kept, why: 'These were ignored or too large at one of the two points, they stay as they are' } : {}), 'undo this with': now.point }
})
