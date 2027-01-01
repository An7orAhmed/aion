import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { HOME, checkPath, expand, httpError, isSecret, realPlace } from '../../../core/files.js'
import { FIRMWARE_FILE, readFirmwareBytes } from '../shared/sim/firmware.js'

const MAX_BYTES = 8 * 1024 * 1024
const MAX_DEPTH = 7
const MAX_FOLDERS = 1500
const MAX_LISTED = 60
const MAX_PATH = 400
const SKIPPED = new Set(['node_modules', '.git', 'libdeps', 'managed_components', 'CMakeFiles', 'bootloader'])
const OPEN_HIDDEN = new Set(['.pio'])

const isInside = (child, parent) => child === parent || child.startsWith(parent + path.sep)

async function rootOf(dir) {
  const home = await fsp.realpath(HOME)
  const start = await fsp.realpath(dir)
  for (let at = start; at !== home && isInside(at, home); at = path.dirname(at)) if (fs.existsSync(path.join(at, '.git'))) return at
  return start
}

export async function listFirmware(dir) {
  const root = await rootOf(dir)
  const found = []
  let folders = [root]
  let seen = 0
  for (let depth = 0; depth < MAX_DEPTH && folders.length && seen < MAX_FOLDERS; depth++) {
    const batch = folders.slice(0, MAX_FOLDERS - seen)
    seen += batch.length
    const lists = await Promise.all(batch.map(async folder => [folder, await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])]))
    folders = lists.flatMap(([folder, entries]) => entries
      .filter(entry => entry.isDirectory() && !SKIPPED.has(entry.name) && (!entry.name.startsWith('.') || OPEN_HIDDEN.has(entry.name)))
      .map(entry => path.join(folder, entry.name)))
    for (const [folder, entries] of lists) found.push(...entries.filter(entry => entry.isFile() && /\.(hex|elf)$/i.test(entry.name) && !/^(bootloader|partitions)\./i.test(entry.name)).map(entry => path.join(folder, entry.name)))
  }
  const dated = await Promise.all(found.map(async file => ({ file, at: (await fsp.stat(file).catch(() => null))?.mtimeMs || 0 })))
  const base = await fsp.realpath(dir)
  return dated.filter(({ file, at }) => at && !isSecret(file)).sort((a, b) => b.at - a.at).slice(0, MAX_LISTED).map(({ file }) => path.relative(base, file))
}

async function placeOf(dir, file) {
  const full = path.resolve(dir, expand(file))
  const real = await realPlace(full)
  if (isSecret(full) || isSecret(real)) throw httpError(403, 'Protected file')
  return isInside(real, await rootOf(dir)) ? real : checkPath(full)
}

export async function loadFirmware(dir, file, model) {
  if (typeof file !== 'string' || !FIRMWARE_FILE.test(file) || file.length > MAX_PATH || file.includes('\0')) throw httpError(400, 'Pick a firmware file, .hex, .elf or .bin')
  const real = await placeOf(dir, file)
  if (!FIRMWARE_FILE.test(real)) throw httpError(400, 'Pick a firmware file, .hex, .elf or .bin')
  const stat = await fsp.stat(real).catch(() => null)
  if (!stat?.isFile()) throw httpError(404, `No firmware at ${file}, build it first`)
  if (stat.size > MAX_BYTES) throw httpError(400, 'This firmware file is too big')
  try {
    return readFirmwareBytes(await fsp.readFile(real), real, model)
  } catch (error) {
    throw httpError(400, `${path.basename(file)}: ${error.message}`)
  }
}
