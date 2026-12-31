import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

const { DATA_DIR } = await import('../core/files.js')
const { placeOf } = await import('../core/output.js')
const { quickScan, quickClean } = await import('../apps/system/server/quickclean.js')

const OLD = new Date(Date.now() - 25 * 3600 * 1000)
const FRESH = new Date(Date.now() - 2 * 3600 * 1000)

function makeFile(file, size, at) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, Buffer.alloc(size, 1))
  fs.utimesSync(file, at, at)
}

test('quick cleanup clears only AION cache older than 24h', async () => {
  const oldFiles = [
    path.join(placeOf('parts'), 'old-scene.mp4'),
    path.join(placeOf('board'), 'old-board.jpg'),
    path.join(placeOf('drafts'), 'old-draft.jpg'),
    path.join(placeOf('temp'), 'aion-old/tmp.bin'),
    path.join(DATA_DIR, 'thumbs', 'old-thumb.jpg'),
    path.join(DATA_DIR, 'cache', 'old-cache.bin')
  ]
  const freshFiles = [
    path.join(placeOf('parts'), 'fresh-scene.mp4'),
    path.join(placeOf('board'), 'fresh-board.jpg'),
    path.join(placeOf('drafts'), 'fresh-draft.jpg'),
    path.join(placeOf('temp'), 'aion-fresh/tmp.bin'),
    path.join(DATA_DIR, 'thumbs', 'fresh-thumb.jpg'),
    path.join(DATA_DIR, 'cache', 'fresh-cache.bin')
  ]
  const kept = path.join(placeOf('studio'), 'my-video/my-video.mp4')
  for (const file of oldFiles) makeFile(file, 300_000, OLD)
  fs.utimesSync(path.join(placeOf('temp'), 'aion-old'), OLD, OLD)
  for (const file of freshFiles) makeFile(file, 300_000, FRESH)
  fs.utimesSync(path.join(placeOf('temp'), 'aion-fresh'), FRESH, FRESH)
  makeFile(kept, 300_000, OLD)

  const before = await quickScan()
  const entry = before.disk.find(({ id }) => id === 'aion-cache')
  assert.ok(entry, 'aion-cache appears in quick cleanup')
  assert.equal(entry.label, 'AION cache')
  assert.equal(entry.note, 'Older than 24h')
  assert.ok(entry.size >= 1_800_000 && entry.size < 2_400_000, `unexpected size ${entry.size}`)

  const cleaned = await quickClean({ ids: ['aion-cache'] })
  assert.ok(cleaned.freed >= 1_800_000, `expected freed >= 1.8 MB, got ${cleaned.freed}`)
  for (const file of oldFiles) assert.equal(fs.existsSync(file), false, `old cache removed: ${path.basename(file)}`)
  for (const file of freshFiles) assert.equal(fs.existsSync(file), true, `fresh cache kept: ${path.basename(file)}`)
  assert.equal(fs.existsSync(kept), true, 'studio video kept')

  const after = await quickScan()
  assert.equal(after.disk.find(({ id }) => id === 'aion-cache'), undefined, 'nothing left to clean')
  assert.ok(inHome('.aion'))
})
