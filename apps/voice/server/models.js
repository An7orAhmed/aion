import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { LIBRARY_DIR } from '../../../core/data.js'
import { exists } from '../../../core/files.js'

const QUIET_MS = 60 * 1000
const MODELS_DIR = path.join(LIBRARY_DIR, 'speech')
const WHISPER = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'
export const MODELS = {
  tiny: { file: 'ggml-tiny.bin', hash: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21' },
  base: { file: 'ggml-base.bin', hash: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe', size: 147951465 },
  small: { file: 'ggml-small.bin', hash: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b' },
  best: { file: 'ggml-large-v3-turbo-q5_0.bin', hash: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2', size: 574041195 },
  bangla: { file: 'ggml-bengaliai-whisper-medium-q5_0.bin', hash: '2c64c7f1e2c8f2417ed1fe5b78c7238933c00a2cdc2ef33e7087a95475256605', size: 539257671, from: 'https://huggingface.co/winshades/bengaliai-whisper-medium-ggml/resolve/main/' }
}
export const ANY_LANGUAGE = ['best', 'small', 'base', 'tiny']

export const speechFile = name => path.join(MODELS_DIR, MODELS[name].file)
export const hasModel = name => exists(speechFile(name))

const partOf = file => `${file}.${process.pid}.part`
export const arrivedBytes = async name => (await fsp.stat(partOf(speechFile(name))).catch(() => ({ size: 0 }))).size

export async function download(url, file, wanted, quietMs = QUIET_MS) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const part = partOf(file)
  const hash = crypto.createHash('sha256')
  const stop = new AbortController()
  const quiet = setTimeout(() => stop.abort(new Error('The download stopped moving. Check the internet and try again')), quietMs)
  const watch = new Transform({
    transform(chunk, _, next) {
      quiet.refresh()
      hash.update(chunk)
      next(null, chunk)
    }
  })
  try {
    const res = await fetch(url, { signal: stop.signal })
    if (!res.ok) throw new Error(`The download answered ${res.status}`)
    await pipeline(Readable.fromWeb(res.body), watch, fs.createWriteStream(part))
    if (hash.digest('hex') !== wanted) throw new Error('The download is not the known file, it was removed')
    await fsp.rename(part, file)
  } catch (error) {
    throw stop.signal.aborted ? stop.signal.reason : error
  } finally {
    clearTimeout(quiet)
    await fsp.rm(part, { force: true })
  }
}

export async function fetchModel(name) {
  const { file, hash, from = WHISPER } = MODELS[name]
  await download(from + file, speechFile(name), hash)
}
