import fsp from 'node:fs/promises'
import { findBrowser } from '../../../core/browser.js'
import { exists, tilde } from '../../../core/files.js'
import { IS_MAC, which } from '../../../core/platform.js'
import { recordings } from '../../myvoice/server/store.js'
import { perform } from './acting.js'
import { DIR, ENGINES, placeOf, pythonOf, start } from './engines.js'
import { badFiles, bytesIn, dropBadFiles } from './files.js'

const GB = 1e9
const SPARE_BYTES = 3 * GB
const TOOLS_BYTES = { en: 0.6 * GB, bn: 1.1 * GB }
const CHECK_MS = 90 * 1000
const SPEAK_MS = 200 * 1000
const REPAIR_MS = 1700 * 1000
const DOWNLOAD = 'import json,sys\nfrom huggingface_hub import snapshot_download\nrepo,revision,folder,only=json.load(sys.stdin)\nsnapshot_download(repo,revision=revision,local_dir=folder,allow_patterns=only)'
const SAMPLES = { en: '[happy] The studio is ready.', bn: '[happy] স্টুডিও এখন তৈরি।', me: '[voice Me] [happy] স্টুডিও এখন তৈরি।' }
const soon = ms => Date.now() + ms
const sizeOf = files => Object.values(files).reduce((sum, [size]) => sum + size, 0)

async function works(name) {
  const bin = await which(name)
  if (!bin) return `${name} is not installed`
  return start(bin, [name === 'uv' ? '--version' : '-version'], { until: soon(CHECK_MS) }).then(() => null, () => `${name} does not start`)
}

async function brew(args) {
  const bin = await which('brew')
  if (!bin) throw new Error('Homebrew is missing. Install it from https://brew.sh, then try again')
  await start(bin, args, { until: soon(REPAIR_MS) })
}

async function needSpace(bytes) {
  await fsp.mkdir(DIR, { recursive: true })
  const { bavail, bsize } = await fsp.statfs(DIR)
  const missing = bytes + SPARE_BYTES - bavail * bsize
  if (missing > 0) throw new Error(`The disk is too full, free ${Math.ceil(missing / GB)} GB first`)
}

const program = (id, name, bins, args) => ({
  id, name, need: true,
  check: async () => (await Promise.all(bins.map(works))).find(Boolean),
  repair: async () => {
    const isThere = (await Promise.all(bins.map(bin => which(bin)))).every(Boolean)
    await brew([isThere ? 'reinstall' : 'install', ...args])
  }
})

function voiceParts(language) {
  const engine = ENGINES[language]
  const id = engine.id || engine.name.toLowerCase()
  const need = language === 'en'
  const models = Object.values(engine.models)
  const python = pythonOf(engine)
  const all = [
    {
      id: `${id}-tools`, name: `${engine.name} engine`, need,
      check: async ({ deep }) => {
        if (!exists(python)) return 'is not installed'
        return deep ? start(python, ['-I', '-c', engine.imports], { until: soon(CHECK_MS) }).then(() => null, error => `does not start: ${error.message.split('\n').at(-1).slice(0, 160)}`) : null
      },
      repair: async () => {
        const uv = await which('uv')
        if (!uv) throw new Error('uv is missing')
        await needSpace(TOOLS_BYTES[language])
        await start(uv, ['venv', '--quiet', '--clear', '--no-project', '--no-config', '--python', engine.python, placeOf(engine.env)], { until: soon(REPAIR_MS) })
        await start(uv, ['pip', 'install', '--quiet', '--no-config', '--python', python, ...engine.packages], { until: soon(REPAIR_MS) })
      },
      progress: async () => ({ bytes: await bytesIn(placeOf(engine.env)), total: TOOLS_BYTES[language] })
    },
    {
      id: `${id}-model`, name: language === 'me' ? engine.name : `${engine.name} voice`, need,
      check: async ({ deep }) => {
        const bad = (await Promise.all(models.map(({ folder, files }) => badFiles(placeOf(folder), files, { deep })))).flat()
        return bad.length ? `${bad.length} file${bad.length === 1 ? '' : 's'} missing or damaged` : null
      },
      repair: async () => {
        const until = soon(REPAIR_MS)
        for (const { folder, files } of models) await dropBadFiles(placeOf(folder), files)
        const there = await Promise.all(models.map(({ folder }) => bytesIn(placeOf(folder))))
        await needSpace(models.reduce((sum, { files }, i) => sum + Math.max(0, sizeOf(files) - there[i]), 0))
        for (const { folder, repo, revision, files } of models) {
          if (!(await badFiles(placeOf(folder), files)).length) continue
          await start(python, ['-I', '-c', DOWNLOAD], { until, input: JSON.stringify([repo, revision, placeOf(folder), Object.keys(files)]) }).catch(error => {
            if (/gated|401|403|restricted/i.test(error.message)) throw new Error(`Accept the terms on https://huggingface.co/${repo}, then run in a terminal: ${tilde(placeOf(`${engine.env}/bin/hf`))} auth login`)
            throw error
          })
        }
      },
      progress: async () => ({ bytes: (await Promise.all(models.map(({ folder }) => bytesIn(placeOf(folder))))).reduce((sum, bytes) => sum + bytes, 0), total: models.reduce((sum, { files }) => sum + sizeOf(files), 0) })
    },
    {
      id: `${id}-speech`, name: `${engine.name} speech test`, need, slow: true,
      check: async () => language === 'me' && !await recordings() ? null : perform({ script: SAMPLES[language], isFresh: true, wait: SPEAK_MS }).then(() => null, error => error.message.slice(-300)),
      repair: async () => {
        throw new Error('All files are fine, but it cannot speak')
      }
    }
  ]
  return language === 'me' ? all.slice(1) : all
}

const PARTS = [
  { id: 'mac', name: 'Apple chip', need: true, check: async () => IS_MAC && process.arch === 'arm64' ? null : 'needs a Mac with an Apple chip', repair: async () => { throw new Error('needs a Mac with an Apple chip') } },
  program('ffmpeg', 'ffmpeg', ['ffmpeg', 'ffprobe'], ['ffmpeg']),
  program('uv', 'uv', ['uv'], ['uv']),
  { id: 'browser', name: 'Page drawer', need: true, check: () => findBrowser().then(() => null, error => error.message), repair: async () => { await findBrowser() } },
  ...voiceParts('en'),
  ...voiceParts('bn'),
  ...voiceParts('me')
]

function partOf(id) {
  const part = PARTS.find(item => item.id === id)
  if (!part) throw new Error(`No part "${id}". Use ${PARTS.map(item => item.id).join(', ')}`)
  return part
}

export async function check({ part: id, deep = true }) {
  const { name, need, check: look } = partOf(id)
  const problem = await look({ deep })
  return { id, name, need, ok: !problem, ...(problem ? { problem } : {}) }
}

export const health = async ({ deep = false } = {}) => {
  const quick = await Promise.all(PARTS.filter(({ slow }) => !slow).map(({ id }) => check({ part: id, deep })))
  return { ok: quick.every(({ ok, need }) => ok || !need), parts: quick }
}

export async function repair({ part: id }) {
  await partOf(id).repair()
  return check({ part: id })
}

export const parts = () => PARTS.map(({ id, name, need }) => ({ id, name, need }))
export const progress = async ({ part: id }) => await partOf(id).progress?.() || {}
