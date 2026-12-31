import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DATA_DIR, HOME, expand, httpError, isSecret, readJson, tilde } from './files.js'
import { SETTINGS_FILE, setOutput } from './settings.js'

export const DEFAULT_OUTPUT = path.join(HOME, 'Public', 'AION')
const ROOT_NAME = 'AION'
const FOLDERS = {
  studio: 'Studio',
  projects: 'Projects',
  files: 'Files',
  chats: 'Chats',
  notes: 'Notes',
  presenter: 'Presenter',
  drafts: 'Drafts',
  parts: path.join('Cache', 'Video'),
  board: path.join('Cache', 'Board'),
  temp: 'Temp'
}
const OWN = [...new Set(Object.values(FOLDERS).map(folder => folder.split(path.sep)[0]))]
const BEFORE = [
  [path.join(HOME, 'Movies', 'AION'), 'studio'],
  [path.join(DATA_DIR, 'notes'), 'notes'],
  [path.join(DATA_DIR, 'presenter'), 'presenter'],
  [path.join(DATA_DIR, 'cache', 'drafts'), 'drafts'],
  [path.join(DATA_DIR, 'cache', 'video'), 'parts'],
  [path.join(DATA_DIR, 'cache', 'board'), 'board']
]
const FINDER_FILE = '.DS_Store'
const TEMP_MARK = 'aion-'
const TEMP_KEEP_MS = 24 * 3600 * 1000
const KEPT_PAST = 10

const PLAYS = /\.(mp4|m4v|mov|webm|mkv|m4a|mp3|wav)$/i

export const workName = file => path.basename(file).replace(/(\.[^.]+\.credit)?\.[^.]+$/, '')
const within = (file, dir) => file === dir || file.startsWith(dir + path.sep)
const statOf = file => fsp.lstat(file).catch(error => {
  if (error.code === 'ENOENT') return null
  throw error
})
const namesIn = async dir => (await fsp.readdir(dir)).filter(name => name !== FINDER_FILE)

function saved() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'))
  } catch {
    return {}
  }
}

const rootIn = ({ outputDir }) => outputDir ? path.resolve(expand(outputDir)) : DEFAULT_OUTPUT
export const outputRoot = () => rootIn(saved())
export const placeOf = name => path.join(outputRoot(), FOLDERS[name])
export const outputState = () => ({ dir: tilde(outputRoot()), isDefault: outputRoot() === DEFAULT_OUTPUT, folders: Object.fromEntries(Object.keys(FOLDERS).map(name => [name, tilde(placeOf(name))])) })

function movedPlace(file, settings, root) {
  const past = (settings.outputPast || []).map(dir => path.resolve(expand(dir))).filter(dir => dir !== root)
  const olds = [...BEFORE.map(([dir, name]) => [dir, path.join(root, FOLDERS[name])]), ...past.flatMap(dir => OWN.map(name => [path.join(dir, name), path.join(root, name)]))]
  const found = olds.find(([dir]) => within(file, dir))
  return found ? path.join(found[1], path.relative(found[0], file)) : file
}

export function currentPlace(file) {
  if (fs.existsSync(file)) return file
  const settings = saved()
  const root = rootIn(settings)
  const moved = movedPlace(file, settings, root)
  const studio = path.join(root, FOLDERS.studio)
  return path.dirname(moved) === studio && path.extname(moved) && !fs.existsSync(moved) ? path.join(studio, workName(moved), path.basename(moved)) : moved
}

export async function tempDir(name) {
  const make = async dir => {
    await fsp.mkdir(dir, { recursive: true })
    return fsp.mkdtemp(path.join(dir, `${TEMP_MARK}${name}-`))
  }
  return make(placeOf('temp')).catch(() => make(os.tmpdir()))
}

async function dropOldTemp() {
  const dir = placeOf('temp')
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    if (!name.startsWith(TEMP_MARK)) continue
    const stat = await statOf(path.join(dir, name))
    if (stat && Date.now() - stat.mtimeMs > TEMP_KEEP_MS) await fsp.rm(path.join(dir, name), { recursive: true, force: true })
  }
}

async function planMoves(from, to) {
  const [source, target] = await Promise.all([statOf(from), statOf(to)])
  if (!source) return { moves: [], clashes: [] }
  if (!target) return { moves: [{ from, to }], clashes: [] }
  if (!source.isDirectory() || !target.isDirectory()) return { moves: [], clashes: [to] }
  const plans = await Promise.all((await namesIn(from)).map(name => planMoves(path.join(from, name), path.join(to, name))))
  return { moves: plans.flatMap(({ moves }) => moves), clashes: plans.flatMap(({ clashes }) => clashes) }
}

async function carry({ from, to }) {
  await fsp.mkdir(path.dirname(to), { recursive: true })
  try {
    await fsp.rename(from, to)
    return { from, to }
  } catch (error) {
    if (error.code !== 'EXDEV') throw error
  }
  try {
    await fsp.cp(from, to, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true, force: false, errorOnExist: true })
  } catch (error) {
    await fsp.rm(to, { recursive: true, force: true })
    throw error
  }
  return { from, to, isCopy: true }
}

async function carryAll(moves, commit = () => {}) {
  const done = []
  try {
    for (const move of moves) done.push(await carry(move))
    await commit()
  } catch (error) {
    for (const { from, to, isCopy } of done.reverse()) await (isCopy ? fsp.rm(to, { recursive: true, force: true }) : fsp.rename(to, from))
    throw error
  }
  for (const { from, isCopy } of done) if (isCopy) await fsp.rm(from, { recursive: true, force: true })
}

async function dropEmpty(dir) {
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => null)
  if (!entries) return
  for (const entry of entries) if (entry.isDirectory()) await dropEmpty(path.join(dir, entry.name))
  if ((await namesIn(dir)).length) return
  await fsp.rm(path.join(dir, FINDER_FILE), { force: true })
  await fsp.rmdir(dir)
}

const makeRoot = async root => {
  if (!await statOf(root)) await fsp.mkdir(root, { recursive: true, mode: 0o700 })
}

async function sortWorks() {
  const studio = placeOf('studio')
  const loose = (await fsp.readdir(studio, { withFileTypes: true }).catch(() => [])).filter(entry => entry.isFile() && !entry.name.startsWith('.')).map(({ name }) => name)
  const names = new Set(loose.filter(file => PLAYS.test(file)).map(workName))
  for (const file of loose.filter(item => names.has(workName(item)))) {
    const { moves } = await planMoves(path.join(studio, file), path.join(studio, workName(file), file))
    await carryAll(moves)
  }
}

export async function prepareOutput() {
  try {
    await makeRoot(outputRoot())
    for (const [from, name] of BEFORE) {
      const { moves, clashes } = await planMoves(from, placeOf(name))
      await carryAll(moves)
      if (clashes.length) console.error(`Still in ${tilde(from)}, the same name is in ${tilde(placeOf(name))}: ${clashes.map(file => path.basename(file)).join(', ')}`)
      await dropEmpty(from)
    }
    await sortWorks()
    await dropOldTemp()
  } catch (error) {
    console.error(`Output folder ${tilde(outputRoot())}: ${error.message}`)
  }
}

async function checkRoot(given) {
  const wanted = expand(String(given || '').trim())
  if (!path.isAbsolute(wanted)) throw httpError(400, 'Give a full folder path')
  const full = path.resolve(wanted)
  const parent = path.basename(full) === ROOT_NAME ? path.dirname(full) : full
  const real = await fsp.realpath(parent).catch(() => null)
  if (!real || !(await fsp.stat(real)).isDirectory()) throw httpError(404, `No folder ${tilde(parent)}`)
  await fsp.access(real, fs.constants.W_OK).catch(() => {
    throw httpError(403, `AION cannot write in ${tilde(real)}`)
  })
  const root = path.join(real, ROOT_NAME)
  const inHome = path.relative(await fsp.realpath(HOME), root)
  if (isSecret(root) || /^(\.(?!\.)|Library(\/|\\|$))/.test(inHome)) throw httpError(400, 'Choose a normal folder, not a hidden or system one')
  return root
}

let isMoving = false

export async function moveOutput(given) {
  if (isMoving) throw httpError(409, 'The folder is moving right now')
  isMoving = true
  try {
    const [old, root] = [outputRoot(), given ? await checkRoot(given) : DEFAULT_OUTPUT]
    if (root === old) return outputState()
    if (within(root, old) || within(old, root)) throw httpError(400, 'Choose a folder outside the one of now')
    const strange = await statOf(root) ? (await namesIn(root)).filter(name => !OWN.includes(name)) : []
    if (strange.length) throw httpError(409, `${tilde(root)} is there already with other files`)
    const plans = await Promise.all(OWN.map(name => planMoves(path.join(old, name), path.join(root, name))))
    const clashes = plans.flatMap(({ clashes: list }) => list)
    if (clashes.length) throw httpError(409, `Already there: ${clashes.slice(0, 3).map(tilde).join(', ')}`)
    await makeRoot(root)
    const { outputPast = [] } = await readJson(SETTINGS_FILE, {})
    const past = [...new Set([tilde(old), ...outputPast])].filter(dir => dir !== tilde(root)).slice(0, KEPT_PAST)
    await carryAll(plans.flatMap(({ moves }) => moves), () => setOutput(root === DEFAULT_OUTPUT ? '' : tilde(root), past))
    await dropEmpty(old).catch(error => console.error(`Old output folder: ${error.message}`))
    return outputState()
  } finally {
    isMoving = false
  }
}
