import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { exists, tilde } from '../../../core/files.js'
import { IS_MAC } from '../../../core/platform.js'
import { ANY_LANGUAGE, banglaModel, fetchModel, hasModel, speechFile } from './models.js'
import { WAIT_MS, inTemp, runProgram } from './programs.js'
import { hear } from './speech.js'

const run = promisify(execFile)
const READS = /\.(mp4|m4v|mov|webm|mkv|avi|mp3|m4a|aac|aiff|wav|flac|ogg|opus)$/i
const MAX_TEXT = 100000
const typeOf = file => path.extname(file).slice(1).toLowerCase()

const program = async (name, args) => (await runProgram(name, args)).stdout
const ffmpeg = args => program('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-protocol_whitelist', 'file', ...args])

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

function modelFile(wanted) {
  const name = (wanted === 'any' ? ANY_LANGUAGE : [wanted]).find(hasModel)
  if (!name) throw new Error(`No speech model${wanted === 'any' ? '' : ` "${wanted}"`} yet. Get one with voice.model, it asks the user`)
  return speechFile(name)
}

const clock = seconds => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23).replace('.', ',')
const srtOf = parts => parts.map(({ from, to, text }, i) => `${i + 1}\n${clock(from)} --> ${clock(to)}\n${text}\n`).join('\n')

async function writeBangla(sound, out) {
  const { parts } = await hear(await fsp.readFile(sound), { language: 'bn' })
  const text = parts.map(part => part.text).join('\n')
  if (out) {
    await fsp.mkdir(path.dirname(out), { recursive: true })
    await fsp.writeFile(out, typeOf(out) === 'srt' ? srtOf(parts) : `${text}\n`, { flag: 'wx' })
  }
  return text
}

async function write({ file, language = 'auto', english = false, model: wanted = 'any', out }) {
  await needFile(file)
  if (!/^(auto|[a-z]{2,3})$/.test(language)) throw new Error('"language" is auto or two letters like en')
  if (out) isNew(out, ['srt', 'txt'])
  const isBangla = language === 'bn' && !english && ['any', 'bangla'].includes(wanted) && Boolean(banglaModel())
  if (wanted === 'bangla' && !isBangla) throw new Error(banglaModel() ? 'The model bangla needs language=bn and no translation' : 'No speech model "bangla" yet. Get it with voice.model, it asks the user')
  const model = isBangla ? speechFile(banglaModel()) : modelFile(wanted)
  return inTemp(async dir => {
    const [sound, result] = [path.join(dir, 'sound.wav'), path.join(dir, 'result')]
    await ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', sound])
    const answer = async text => ({ ...(out ? { file: tilde(out) } : {}), minutes: Math.round(await secondsOf(sound) / 6) / 10, model: path.basename(model), text, note: 'Written by a machine, check names and numbers' })
    if (isBangla) return answer(await writeBangla(sound, out))
    await program('whisper-cli', ['-m', model, '-f', sound, '-l', language, ...(english ? ['-tr'] : []), '-np', '-osrt', '-otxt', '-of', result])
    if (out) await keep(`${result}.${typeOf(out)}`, out)
    const text = (await fsp.readFile(`${result}.txt`, 'utf8')).split('\n').map(line => line.trim()).filter(Boolean).join('\n')
    return answer(text)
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

async function model({ size }) {
  const file = speechFile(size)
  if (hasModel(size)) return { file: tilde(file), note: 'It is there already' }
  await fetchModel(size)
  return { file: tilde(file), MB: Math.round((await fsp.stat(file)).size / 1048576) }
}

export const tools = { write, speak, voices, subtitle, model }
