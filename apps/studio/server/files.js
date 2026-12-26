import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'

async function hashOf(file) {
  const hash = crypto.createHash('sha256')
  await pipeline(fs.createReadStream(file, { highWaterMark: 4 * 1024 * 1024 }), hash)
  return hash.digest('hex')
}

export async function badFiles(dir, files, { deep = false } = {}) {
  const checked = await Promise.all(Object.entries(files).map(async ([name, [size, hash]]) => {
    const file = path.join(dir, name)
    const stat = await fsp.stat(file).catch(() => null)
    const isGood = stat?.isFile() && stat.size === size && (!deep || !hash || await hashOf(file) === hash)
    return isGood ? null : name
  }))
  return checked.filter(Boolean)
}

export async function dropBadFiles(dir, files) {
  for (const name of await badFiles(dir, files, { deep: true })) await fsp.rm(path.join(dir, name), { force: true })
}

export async function bytesIn(dir) {
  const entries = await fsp.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])
  const sizes = await Promise.all(entries.filter(entry => entry.isFile()).map(entry => fsp.stat(path.join(entry.parentPath, entry.name)).then(({ size }) => size, () => 0)))
  return sizes.reduce((sum, size) => sum + size, 0)
}
