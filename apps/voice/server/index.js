import crypto from 'node:crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { LIBRARY_DIR } from '../../../core/data.js'
import { exists, tilde } from '../../../core/files.js'
import { IS_MAC, which } from '../../../core/platform.js'

const run = promisify(execFile)
const WAIT_MS = 270 * 1000
const QUIET_MS = 60 * 1000
const MODELS_DIR = path.join(LIBRARY_DIR, 'speech')
const SOURCE = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/'
const MODELS = {
  tiny: ['ggml-tiny.bin', 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21'],
  base: ['ggml-base.bin', '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe'],
  small: ['ggml-small.bin', '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b'],
  best: ['ggml-large-v3-turbo-q5_0.bin', '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2']
}
const HINTS = { ffmpeg: 'brew install ffmpeg', 'whisper-cli': 'brew install whisper-cpp', ffprobe: 'brew install ffmpeg' }
const READS = /\.(mp4|m4v|mov|webm|mkv|avi|mp3|m4a|aac|aiff|wav|flac|ogg|opus)$/i
const MAX_TEXT = 100000
const typeOf = file => path.extname(file).slice(1).toLowerCase()

async function program(name, args) {
  const bin = await which(name)
  if (!bin) throw new Error(`${name} is missing. Ask the user to install it: ${HINTS[name]}`)
  const { stdout } = await run(bin, args, { timeout: WAIT_MS, killSignal: 'SIGKILL', maxBuffer: 64 * 1024 * 1024 }).catch(error => {
    throw new Error(error.killed ? 'This takes longer than 4 minutes. Cut the file into parts with video.change' : `${name} failed: ${(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200)}`)
  })
  return stdout
}
const ffmpeg = args => program('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', ...args])

async function inTemp(work) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'voice-'))
  try {
    return await work(dir)
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

function isNew(out, types) {
  if (!types.includes(typeOf(out))) throw new Error(`"out" must end in ${types.map(type => `.${type}`).join(' or ')}`)
  if (exists(out)) throw new Error('"out" is there already, give another name')
}
async function keep(file, out) {
  await fsp.mkdir(path.dirname(out), { recursive: true })
  await fsp.copyFile(file, out, fsp.constants.COPYFILE_EXCL)
}
async function needFile(file, types = READS) {
  if (!types.test(file)) throw new Error(`${tilde(file)} has the wrong type`)
  if (!(await fsp.stat(file).catch(() => null))?.isFile()) throw new Error(`No file ${tilde(file)}`)
}
const secondsOf = async file => Math.round(Number(await program('ffprobe', ['-v', 'error', '-protocol_whitelist', 'file', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])) * 10) / 10

export const speechFile = name => path.join(MODELS_DIR, MODELS[name][0])

function modelFile(wanted) {
  const names = wanted === 'any' ? Object.keys(MODELS).reverse() : [wanted]
  const file = names.map(speechFile).find(exists)
  if (!file) throw new Error(`No speech model${wanted === 'any' ? '' : ` "${wanted}"`} yet. Get one with voice.model, it asks the user`)
  return file
}

async function write({ file, language = 'auto', english = false, model: wanted = 'any', out }) {
  await needFile(file)
  if (!/^(auto|[a-z]{2,3})$/.test(language)) throw new Error('"language" is auto or two letters like en')
  if (out) isNew(out, ['srt', 'txt'])
  const model = modelFile(wanted)
  return inTemp(async dir => {
    const [sound, result] = [path.join(dir, 'sound.wav'), path.join(dir, 'result')]
    await ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', sound])
    await program('whisper-cli', ['-m', model, '-f', sound, '-l', language, ...(english ? ['-tr'] : []), '-np', '-osrt', '-otxt', '-of', result])
    if (out) await keep(`${result}.${typeOf(out)}`, out)
    const text = (await fsp.readFile(`${result}.txt`, 'utf8')).split('\n').map(line => line.trim()).filter(Boolean).join('\n')
    return { ...(out ? { file: tilde(out) } : {}), minutes: Math.round(await secondsOf(sound) / 6) / 10, model: path.basename(model), text, note: 'Written by a machine, check names and numbers' }
  })
}

async function voices({ language = '' } = {}) {
  if (!IS_MAC) throw new Error('The voices work on macOS only for now')
  const { stdout } = await run('/usr/bin/say', ['-v', '?'])
  return stdout.split('\n').map(line => /^(.+?)\s+([a-z]{2,3}[_-]\w+)\s+#/.exec(line)).filter(found => found && found[2].toLowerCase().startsWith(language.toLowerCase())).map(([, name, lang]) => ({ name, language: lang }))
}

async function speak({ text, out, voice, speed = 175 }) {
  isNew(out, ['m4a', 'mp3', 'wav'])
  if (!text.trim() || text.length > MAX_TEXT) throw new Error(`"text" is 1 to ${MAX_TEXT} characters`)
  if (!(speed >= 80 && speed <= 400)) throw new Error('"speed" is 80 to 400')
  const known = await voices()
  if (voice && !known.some(({ name }) => name === voice)) throw new Error(`No voice ${voice}, see voice.voices`)
  return inTemp(async dir => {
    const [words, raw, ready] = [path.join(dir, 'text.txt'), path.join(dir, 'raw.aiff'), path.join(dir, `ready.${typeOf(out)}`)]
    await fsp.writeFile(words, text.replaceAll('[[', '[ ['))
    await run('/usr/bin/say', [...(voice ? ['-v', voice] : []), '-r', String(Math.round(speed)), '-f', words, '-o', raw], { timeout: WAIT_MS })
    await ffmpeg(['-i', raw, '-af', 'loudnorm=I=-16:TP=-1.5', '-ar', '48000', ready])
    await keep(ready, out)
    return { file: tilde(out), seconds: await secondsOf(out), voice: voice || 'system voice' }
  })
}

async function subtitle({ file, srt, out, language }) {
  isNew(out, ['mp4'])
  if (!/^[a-z]{3}$/.test(language)) throw new Error('"language" is three letters like eng')
  await Promise.all([needFile(file), needFile(srt, /\.srt$/i)])
  return inTemp(async dir => {
    const ready = path.join(dir, 'ready.mp4')
    await ffmpeg(['-i', file, '-protocol_whitelist', 'file', '-i', srt, '-map', '0:v:0', '-map', '0:a?', '-map', '1:0', '-c:v', 'copy', '-c:a', 'aac', '-c:s', 'mov_text', '-metadata:s:s:0', `language=${language}`, '-disposition:s:0', 'default', ready])
    await keep(ready, out)
    return { file: tilde(out), seconds: await secondsOf(out) }
  })
}

export async function download(url, file, wanted, quietMs = QUIET_MS) {
  await fsp.mkdir(path.dirname(file), { recursive: true })
  const part = `${file}.${process.pid}.part`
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

async function model({ size }) {
  const [name, wanted] = MODELS[size]
  const file = path.join(MODELS_DIR, name)
  if (exists(file)) return { file: tilde(file), note: 'It is there already' }
  await download(SOURCE + name, file, wanted)
  return { file: tilde(file), MB: Math.round((await fsp.stat(file)).size / 1048576) }
}

export const tools = { write, speak, voices, subtitle, model }
