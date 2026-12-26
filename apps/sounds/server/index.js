import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { DATA_DIR, atomicWrite, exists, tilde } from '../../../core/files.js'
import { which } from '../../../core/platform.js'
import { writeWav } from '../../../core/wav.js'
import { AGENT, fetchJson, withQuery } from '../../../core/web.js'
import { EFFECT_NAMES, makeEffect } from './effects.js'
import { readLicense } from './license.js'

const run = promisify(execFile)
const CACHE_DIR = path.join(DATA_DIR, 'cache', 'sounds')
const KEEP_MS = 14 * 24 * 3600 * 1000
const MB = 1024 * 1024
const MAX_BYTES = 80 * MB
const MAX_SECONDS = { music: 900, effect: 30 }
const WAIT_MS = 200 * 1000
const COMMONS = 'https://commons.wikimedia.org/w/api.php'
const OPENVERSE = 'https://api.openverse.org/v1/audio/'
const HOSTS = new Set(['upload.wikimedia.org', 'cdn.freesound.org'])
const BUSY_TRIES = 4
const rest = ms => new Promise(resolve => setTimeout(resolve, ms))
const plain = html => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#0?39;|&quot;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)
const typeOf = file => path.extname(file).slice(1).toLowerCase()

async function commons(query) {
  const url = withQuery(COMMONS, { action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|size|mime|extmetadata', ...query })
  for (let turn = 1; ; turn++) {
    const answer = await fetchJson(url)
    if (!answer.error) return Object.values(answer.query?.pages || {}).sort((a, b) => a.index - b.index).map(fromCommons).filter(Boolean)
    if (!/busy|maxlag|ratelimited/.test(answer.error.code) || turn === BUSY_TRIES) throw new Error(`Wikimedia Commons: ${answer.error.info}`)
    await rest(turn * 1500)
  }
}

function fromCommons({ pageid, title, imageinfo }) {
  const [info] = imageinfo || []
  if (!info) return null
  const about = key => plain(info.extmetadata?.[key]?.value)
  const license = readLicense(about('LicenseShortName')) || readLicense(about('License'))
  if (!license || about('Restrictions').includes('trademark')) return null
  return { id: `commons:${pageid}`, title: title.replace(/^File:|\.\w+$/g, ''), by: about('Artist') || 'unknown', license, seconds: info.duration, bytes: info.size, page: info.descriptionurl, url: info.url }
}

function fromOpenverse({ id, title, creator, license, license_version: version, duration, filesize, foreign_landing_url: page, url, mature }) {
  const known = readLicense(license === 'by' ? `by-${version}` : license)
  return known && !mature ? { id: `openverse:${id}`, title: plain(title), by: plain(creator) || 'unknown', license: known, seconds: duration / 1000, bytes: filesize || 0, page, url } : null
}

async function openverse(words) {
  const file = path.join(CACHE_DIR, `${crypto.createHash('sha256').update(words).digest('hex').slice(0, 24)}.json`)
  const stat = await fsp.stat(file).catch(() => null)
  if (stat && Date.now() - stat.mtimeMs < KEEP_MS) return JSON.parse(await fsp.readFile(file, 'utf8'))
  const { results } = await fetchJson(withQuery(OPENVERSE, { q: words, license: 'cc0,pdm,by', source: 'freesound', page_size: 20 }))
  const found = results.map(fromOpenverse).filter(Boolean)
  await atomicWrite(file, JSON.stringify(found))
  return found
}

async function find({ words, kind = 'music', count = 8 }) {
  if (!words.trim() || words.length > 100) throw new Error('"words" is 1 to 100 characters')
  if (!(Number.isInteger(count) && count >= 1 && count <= 20)) throw new Error('"count" is 1 to 20')
  const query = words.trim().toLowerCase()
  const sources = [() => commons({ generator: 'search', gsrnamespace: 6, gsrlimit: 40, gsrsearch: `${query} filetype:audio` }), () => openverse(query)]
  if (kind === 'effect') sources.reverse()
  const found = []
  const problems = []
  for (const source of sources) {
    if (found.length >= count) break
    const items = await source().catch(error => void problems.push(error.message))
    found.push(...(items || []).filter(({ seconds, bytes, url }) => seconds > 0 && seconds <= MAX_SECONDS[kind] && bytes <= MAX_BYTES && isAllowed(url)))
  }
  if (!found.length && problems.length) throw new Error(problems.join('. '))
  const results = found.sort((a, b) => a.license.credit - b.license.credit).slice(0, count).map(({ id, title, by, license, seconds, bytes, page }) => ({ id, title, by, license: license.name, credit: license.credit ? 'needed' : 'not needed', seconds: Math.round(seconds * 10) / 10, MB: Math.round(bytes / MB * 10) / 10, page }))
  return { results, ...(results.length ? {} : { hint: 'Nothing free found, try fewer or other English words' }), ...(problems.length ? { problems } : {}) }
}

function isAllowed(address) {
  const url = URL.parse(address)
  return url?.protocol === 'https:' && HOSTS.has(url.hostname)
}

async function lookUp(id) {
  const [, source, key] = /^(commons|openverse):([\w-]{1,40})$/.exec(id) || []
  if (source === 'commons' && /^\d+$/.test(key)) return (await commons({ pageids: key }))[0]
  if (source === 'openverse') return fromOpenverse(await fetchJson(`${OPENVERSE}${key}/`))
  throw new Error('"id" comes from sounds.find')
}

async function download(url, file) {
  if (!isAllowed(url)) throw new Error('This sound lies on an unknown server')
  const res = await fetch(url, { headers: { 'user-agent': AGENT }, redirect: 'error', signal: AbortSignal.timeout(WAIT_MS) })
  if (!res.ok) throw new Error(`The download answered ${res.status}`)
  let size = 0
  const limit = new Transform({
    transform(chunk, _, next) {
      size += chunk.length
      next(size > MAX_BYTES ? new Error('This sound is larger than 80 MB') : null, chunk)
    }
  })
  await pipeline(Readable.fromWeb(res.body), limit, fs.createWriteStream(file))
}

function isNew(out, types) {
  if (!types.includes(typeOf(out))) throw new Error(`"out" must end in ${types.map(type => `.${type}`).join(' or ')}`)
  if (exists(out)) throw new Error('"out" is there already, give another name')
}

async function get({ id, out }) {
  isNew(out, ['m4a', 'mp3', 'wav'])
  const item = await lookUp(id)
  if (!item) throw new Error('This sound is gone, or its license is not free enough')
  const [ffmpeg, ffprobe] = await Promise.all(['ffmpeg', 'ffprobe'].map(name => which(name)))
  if (!ffmpeg || !ffprobe) throw new Error('ffmpeg is missing. Ask the user to install it: brew install ffmpeg')
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'sounds-'))
  try {
    const [raw, ready] = [path.join(dir, 'raw'), path.join(dir, `ready.${typeOf(out)}`)]
    await download(item.url, raw)
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-protocol_whitelist', 'file', '-i', raw, '-map', '0:a:0', '-map_metadata', '-1', '-ar', '48000', ...(typeOf(out) === 'wav' ? [] : ['-b:a', '192k']), ready], { timeout: WAIT_MS }).catch(() => {
      throw new Error('The sound could not be read')
    })
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', ready])
    const { title, by, license, page } = item
    const credit = license.credit ? `"${title}" by ${by}, ${license.name}, ${page}` : null
    await fsp.mkdir(path.dirname(out), { recursive: true })
    await fsp.copyFile(ready, out, fsp.constants.COPYFILE_EXCL)
    await fsp.writeFile(`${out}.credit.json`, JSON.stringify({ title, by, license: license.name, page, credit }, null, 2))
    return { file: tilde(out), seconds: Math.round(Number(stdout) * 10) / 10, license: license.name, ...(credit ? { 'must be credited': credit } : {}) }
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

const effects = () => ({ names: EFFECT_NAMES })

async function effect({ name, out }) {
  isNew(out, ['wav'])
  const { samples, rate } = makeEffect(name)
  await fsp.mkdir(path.dirname(out), { recursive: true })
  await fsp.writeFile(out, writeWav(samples, rate), { flag: 'wx' })
  return { file: tilde(out), seconds: Math.round(samples.length / rate * 100) / 100, license: 'none needed, made by AION' }
}

export const tools = { find, get, effects, effect }
