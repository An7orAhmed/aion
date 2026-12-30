import fsp from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { LIBRARY_DIR } from '../../../core/data.js'
import { DATA_DIR, atomicWrite, exists, httpError, readJson } from '../../../core/files.js'
import { ENV_PATH, childEnv, which } from '../../../core/platform.js'
import { readWav } from '../../../core/wav.js'
import { download } from '../../voice/server/models.js'
import { inTemp } from '../../voice/server/programs.js'
import { hasSpeech } from '../../voice/server/speech.js'
import { isSameVoice, learnVoice } from '../shared/likeness.js'

const run = promisify(execFile)
const FILE = path.join(DATA_DIR, 'voiceprint.json')
const ENV_DIR = path.join(LIBRARY_DIR, 'speech', 'owner')
const PYTHON = path.join(ENV_DIR, 'bin', 'python')
const PACKAGES = ['sherpa-onnx==2.0.4', 'numpy==2.6.0']
const MODEL = path.join(LIBRARY_DIR, 'speech', 'speaker-eres2net.onnx')
const MODEL_URL = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/speaker-recongition-models/3dspeaker_speech_eres2net_sv_en_voxceleb_16k.onnx'
const MODEL_HASH = 'c4947caf150b8502fdd75bbe4089b971ab1ec42e90ee3ba547faca2cde44d9ee'
const ENGINE = fileURLToPath(new URL('../engine/voice.py', import.meta.url))
const INSTALL_MS = 240 * 1000
const LOOK_MS = 20 * 1000
export const LINES = 5
const taught = new Map()

const exec = (bin, args, timeout) => run(bin, args, { timeout, killSignal: 'SIGKILL', env: childEnv({ PATH: ENV_PATH }) }).then(({ stdout }) => stdout, error => {
  throw new Error(error.killed ? 'The voice check took too long' : (error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200))
})

async function install() {
  if (!exists(MODEL)) await download(MODEL_URL, MODEL, MODEL_HASH)
  if (exists(PYTHON) && await exec(PYTHON, ['-c', 'import sherpa_onnx, numpy'], LOOK_MS).then(() => true, () => false)) return
  const uv = await which('uv')
  if (!uv) throw httpError(503, 'uv is missing. Install it with: brew install uv')
  await exec(uv, ['venv', '--quiet', '--clear', '--no-project', '--no-config', '--python', '3.12', ENV_DIR], INSTALL_MS)
  await exec(uv, ['pip', 'install', '--quiet', '--no-config', '--only-binary', ':all:', '--python', PYTHON, ...PACKAGES], INSTALL_MS)
}

let installing = null
export async function prepare() {
  await (installing ||= install().finally(() => (installing = null)))
  taught.clear()
  return { lines: LINES }
}

const voiceOf = sound => inTemp(async dir => {
  const file = path.join(dir, 'voice.wav')
  await fsp.writeFile(file, sound)
  return JSON.parse(await exec(PYTHON, [ENGINE, MODEL, file], LOOK_MS))[0]
})

export const ownerSaved = async () => Boolean((await readJson(FILE, null))?.voice)

export async function teach(line, sound) {
  if (!Number.isInteger(line) || line < 0 || line >= LINES) throw httpError(400, 'No such line')
  const { samples, rate } = readWav(sound)
  if (!hasSpeech(samples, rate)) throw httpError(400, 'Heard nothing. Say it again')
  taught.set(line, await voiceOf(sound))
  if (taught.size < LINES) return { isDone: false }
  try {
    await atomicWrite(FILE, JSON.stringify(learnVoice([...taught.values()])), { mode: 0o600 })
  } catch (error) {
    throw httpError(409, error.message)
  } finally {
    taught.clear()
  }
  return { isDone: true }
}

export async function isOwner(sound) {
  const known = await readJson(FILE, null)
  return Boolean(known?.voice) && isSameVoice(known, await voiceOf(sound))
}

export const forgetOwner = () => fsp.rm(FILE, { force: true })
