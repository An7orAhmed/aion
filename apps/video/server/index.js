import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { exists, tilde } from '../../../core/files.js'
import { which } from '../../../core/platform.js'

const run = promisify(execFile)
const WAIT_MS = 270 * 1000
const MB = 1024 * 1024
const SAFE = ['-protocol_whitelist', 'file']
const READS = /\.(mp4|m4v|mov|webm|mkv|avi|mpg|mpeg|ts|3gp|gif|mp3|m4a|aac|wav|flac|ogg|opus)$/i
const SOUND_KBPS = 96
const LEAST_KBPS = 40
const MARGIN = 0.94
const MAX_SHEET = 36
const H264 = ['-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'medium']
const KINDS = {
  mp4: { video: [...H264, '-crf', '23'], sound: ['-c:a', 'aac', '-b:a', '128k'], more: ['-movflags', '+faststart'], sized: true },
  mov: { video: [...H264, '-crf', '23'], sound: ['-c:a', 'aac', '-b:a', '128k'], sized: true },
  webm: { video: ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p', '-crf', '33', '-b:v', '0', '-row-mt', '1', '-cpu-used', '4'], sound: ['-c:a', 'libopus', '-b:a', '96k'] },
  gif: { video: [], silent: true },
  mp3: { sound: ['-c:a', 'libmp3lame', '-q:a', '2'] },
  m4a: { sound: ['-c:a', 'aac', '-b:a', '192k'] },
  wav: { sound: ['-c:a', 'pcm_s16le'] }
}
const typeOf = file => path.extname(file).slice(1).toLowerCase()
const round = number => Math.round(number * 100) / 100

async function program(name, args) {
  const bin = await which(name)
  if (!bin) throw new Error(`${name} is missing. Ask the user to install it: brew install ffmpeg`)
  const { stdout } = await run(bin, args, { timeout: WAIT_MS, killSignal: 'SIGKILL', maxBuffer: 16 * MB }).catch(error => {
    throw new Error(error.killed ? 'This takes longer than 4 minutes, cut a shorter part with start and end' : `The file could not be read or made: ${(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200)}`)
  })
  return stdout
}
const ffmpeg = args => program('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args])

function secondsOf(text, name) {
  const parts = String(text).trim().split(':')
  if (parts.length > 3 || !parts.every(part => /^\d+(\.\d+)?$/.test(part))) throw new Error(`"${name}" is seconds or 1:30`)
  return parts.reduce((sum, part) => sum * 60 + Number(part), 0)
}

async function info({ file }) {
  if (!READS.test(file)) throw new Error('This type cannot be read, use a video or sound file')
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) throw new Error(`No file ${tilde(file)}`)
  const { format, streams } = JSON.parse(await program('ffprobe', ['-v', 'error', ...SAFE, '-show_format', '-show_streams', '-of', 'json', file]))
  const video = streams.find(item => item.codec_type === 'video' && !item.disposition?.attached_pic)
  const sound = streams.find(item => item.codec_type === 'audio')
  const [frames, per] = (video?.avg_frame_rate || '0/1').split('/').map(Number)
  const turned = Math.abs(video?.side_data_list?.find(item => item.rotation !== undefined)?.rotation || 0) % 180 === 90
  return {
    file: tilde(file), seconds: round(Number(format.duration) || 0), MB: round(stat.size / MB),
    ...(video ? { width: turned ? video.height : video.width, height: turned ? video.width : video.height, fps: per ? round(frames / per) : 0, video: video.codec_name } : {}),
    ...(sound ? { sound: `${sound.codec_name}, ${sound.channels} channels, ${sound.sample_rate} Hz` } : {})
  }
}

const isNew = out => {
  if (exists(out)) throw new Error('"out" is there already, give another name')
}

async function intoNew(out, work) {
  isNew(out)
  await fsp.mkdir(path.dirname(out), { recursive: true })
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'video-'))
  try {
    const ready = path.join(dir, `ready${path.extname(out).toLowerCase()}`)
    const result = await work(ready, dir)
    await fsp.copyFile(ready, out, fsp.constants.COPYFILE_EXCL)
    return result
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
}

async function change({ file, out, start, end, width, mb, mute }) {
  const kind = KINDS[typeOf(out)]
  if (!kind) throw new Error(`"out" must end in ${Object.keys(KINDS).join(', ')}`)
  isNew(out)
  const before = await info({ file })
  const from = start === undefined ? 0 : secondsOf(start, 'start')
  const to = Math.min(end === undefined ? Infinity : secondsOf(end, 'end'), before.seconds || Infinity)
  if (from >= to) throw new Error(`"end" must be after "start", the file is ${before.seconds} s long`)
  if (kind.video && !before.video) throw new Error('This file has no video')
  if (!kind.video && !before.sound) throw new Error('This file has no sound')
  if (width !== undefined && !(Number.isInteger(width) && width >= 16 && width <= 7680)) throw new Error('"width" is 16 to 7680')
  if (mb !== undefined && !kind.sized) throw new Error('"mb" works for mp4 and mov')
  const hasSound = Boolean(before.sound) && !mute && !kind.silent
  const source = [...SAFE, ...(from ? ['-ss', String(from)] : []), ...(Number.isFinite(to) ? ['-t', String(to - from)] : []), '-i', file]
  const size = width ? `scale=${typeOf(out) === 'gif' ? width : Math.round(width / 2) * 2}:-2:flags=lanczos` : 'scale=trunc(iw/2)*2:trunc(ih/2)*2'
  const filter = typeOf(out) === 'gif' ? `fps=12,${size},split[a][b];[a]palettegen[p];[b][p]paletteuse` : size
  const picture = kind.video ? ['-map', '0:v:0', '-vf', filter] : ['-vn']
  const sound = hasSound ? ['-map', '0:a:0', ...kind.sound] : ['-an']
  await intoNew(out, async (ready, dir) => {
    if (!mb) return ffmpeg([...source, ...picture, ...(kind.video || []), ...sound, ...(kind.more || []), ready])
    const rate = Math.floor(mb * MB * 8 * MARGIN / (to - from) / 1000 - (hasSound ? SOUND_KBPS : 0))
    if (!(rate >= LEAST_KBPS)) throw new Error('"mb" is too small for this length. Cut it shorter, or mute it')
    const pass = number => [...source, ...picture, ...H264, '-b:v', `${rate}k`, '-maxrate', `${Math.round(rate * 1.5)}k`, '-bufsize', `${rate * 2}k`, '-pass', String(number), '-passlogfile', path.join(dir, 'pass')]
    await ffmpeg([...pass(1), '-an', '-f', 'null', '/dev/null'])
    await ffmpeg([...pass(2), ...(hasSound ? ['-map', '0:a:0', '-c:a', 'aac', '-b:a', `${SOUND_KBPS}k`] : ['-an']), ...(kind.more || []), ready])
    if ((await fsp.stat(ready)).size > mb * MB) throw new Error('It did not fit in this size. Use a smaller "width" or cut it shorter')
  })
  return { ...await info({ file: out }), was: `${before.MB} MB, ${before.seconds} s` }
}

async function pictures({ file, out, at, count, width }) {
  if (!['png', 'jpg'].includes(typeOf(out))) throw new Error('"out" must end in .png or .jpg')
  if (!(Number.isInteger(width) && width >= 16 && width <= 3840)) throw new Error('"width" is 16 to 3840')
  const { seconds, video } = await info({ file })
  if (!video) throw new Error('This file has no video')
  const many = at === undefined ? count : 1
  if (!(Number.isInteger(many) && many >= 1 && many <= MAX_SHEET)) throw new Error(`"count" is 1 to ${MAX_SHEET}`)
  const times = at === undefined ? Array.from({ length: many }, (_, i) => round((i + 0.5) * seconds / many)) : [secondsOf(at, 'at')]
  if (times.at(-1) >= seconds && seconds) throw new Error(`The video is ${seconds} s long`)
  const columns = Math.ceil(Math.sqrt(many))
  await intoNew(out, async (ready, dir) => {
    for (const [i, time] of times.entries()) await ffmpeg([...SAFE, '-ss', String(time), '-i', file, '-frames:v', '1', '-vf', `scale=${width}:-2`, path.join(dir, `${String(i).padStart(3, '0')}.png`)])
    await ffmpeg(['-i', path.join(dir, '%03d.png'), '-frames:v', '1', '-vf', `tile=${columns}x${Math.ceil(many / columns)}:padding=4`, ready])
  })
  return { file: tilde(out), pictures: many, 'at seconds': times, order: 'Left to right, then down' }
}

export const tools = { info, change, pictures }
