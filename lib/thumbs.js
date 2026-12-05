import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { execFile } from 'node:child_process'
import { DATA_DIR } from './files.js'
import { ENV_PATH } from './manager.js'
import { IS_MAC, childEnv } from './platform.js'

export const THUMB_DIR = path.join(DATA_DIR, 'thumbs')
export const THUMB_SIZES = [240, 480, 1600]
const RAW = /\.(arw|cr2|cr3|nef|nrw|dng|raf|orf|rw2|pef|srw|heic|heif|tif|tiff)$/i
const IMAGE = /\.(jpe?g|png|webp|bmp|avif)$/i
const VIDEO = /\.(mp4|m4v|mov|webm|mkv|avi|ogv)$/i
const LIMIT = Math.max(2, Math.min(8, os.cpus().length - 2))
const CACHE_CAP = 1.5 * 1024 ** 3

let running = 0
const queue = []
const inflight = new Map()

const exec = (bin, args, timeout = 30000) => new Promise((resolve, reject) => {
  execFile(bin, args, { timeout, env: childEnv({ PATH: ENV_PATH }) }, err => (err ? reject(err) : resolve()))
})

export const canThumb = name => IS_MAC && (RAW.test(name) || IMAGE.test(name) || VIDEO.test(name))

function pump() {
  while (running < LIMIT && queue.length) {
    const job = queue.shift()
    if (job.signal?.aborted && job.waiters === 1) {
      job.reject(new Error('aborted'))
      continue
    }
    running++
    job.run().then(job.resolve, job.reject).finally(() => {
      running--
      pump()
    })
  }
}

async function make(src, out, w) {
  const tmp = `${out}.${process.pid}.${Date.now()}`
  await fsp.mkdir(path.dirname(out), { recursive: true })
  try {
    if (VIDEO.test(src)) {
      await exec('ffmpeg', ['-loglevel', 'error', '-y', '-ss', '2', '-i', src, '-frames:v', '1', '-vf', `scale='min(${w},iw)':-2`, '-q:v', '5', '-f', 'mjpeg', tmp]).catch(async () => {
        await exec('ffmpeg', ['-loglevel', 'error', '-y', '-i', src, '-frames:v', '1', '-vf', `scale='min(${w},iw)':-2`, '-q:v', '5', '-f', 'mjpeg', tmp]).catch(() => quickLook(src, tmp, w))
      })
    } else if (RAW.test(src) && w <= 480) await quickLook(src, tmp, w)
    else await exec('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', w > 480 ? '80' : '70', '-Z', String(w), src, '--out', tmp], 60000)
    await fsp.rename(tmp, out)
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {})
    throw e
  }
}

async function quickLook(src, out, w) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hub-ql-'))
  try {
    await exec('qlmanage', ['-t', '-s', String(w), '-o', dir, src])
    const png = (await fsp.readdir(dir)).find(n => n.endsWith('.png'))
    if (!png) throw new Error('No preview')
    await exec('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '70', path.join(dir, png), '--out', out])
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
}

export async function thumbFor(full, w, signal) {
  const size = THUMB_SIZES.find(s => s >= Number(w)) || THUMB_SIZES.at(-1)
  const st = await fsp.stat(full)
  const key = crypto.createHash('sha1').update(`${full}|${st.mtimeMs}|${st.size}|${size}`).digest('hex')
  const out = path.join(THUMB_DIR, key.slice(0, 2), `${key}.jpg`)
  if (fs.existsSync(out)) return out
  let job = inflight.get(out)
  if (job) {
    job.waiters++
    if (!signal) job.signal = null
  } else {
    job = { waiters: 1, signal }
    job.promise = new Promise((resolve, reject) => Object.assign(job, { resolve, reject, run: () => make(full, out, size) }))
    job.promise.catch(() => {}).finally(() => inflight.delete(out))
    inflight.set(out, job)
    queue.push(job)
    pump()
  }
  await job.promise
  return out
}

export async function pruneThumbs() {
  const files = []
  for (const sub of await fsp.readdir(THUMB_DIR).catch(() => [])) {
    for (const name of await fsp.readdir(path.join(THUMB_DIR, sub)).catch(() => [])) {
      const full = path.join(THUMB_DIR, sub, name)
      const st = await fsp.stat(full).catch(() => null)
      if (st) files.push({ full, size: st.size, at: st.atimeMs })
    }
  }
  let total = files.reduce((n, f) => n + f.size, 0)
  for (const f of files.sort((a, b) => a.at - b.at)) {
    if (total <= CACHE_CAP * 0.8) break
    await fsp.rm(f.full, { force: true }).catch(() => {})
    total -= f.size
  }
}
