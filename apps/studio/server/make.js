import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { openBrowser } from '../../../core/browser.js'
import { exists, expand, isSecret, tilde } from '../../../core/files.js'
import { which } from '../../../core/platform.js'
import { wordAt } from './captions.js'
import { sceneHtml } from './scene.js'
import { mix } from '../shared/world/math.js'
import { shotStarts } from '../shared/world/camera.js'
import { partsDir, rememberParts } from './clean.js'
import { withDesigns } from './designs.js'
import { flatPage, worldPage } from './world.js'

const KEEP_PARTS_MS = 7 * 24 * 3600 * 1000
export const FPS = 30
const TAIL = 0.5
const TABS = 3
const PIECE = 150
const STILL_AT = 0.6
const MOST_STILLS = 36
const TELL_MS = 1500
const PAGE_READY = 'await aion.ready; await document.fonts.ready.then(() => Promise.all([...document.images].filter(image => image.src).map(image => image.decode())))'
const notesOf = time => `return [...(aion.stage ? [...aion.stage.notesAt(${time}), ...aion.labelNotes()] : []), ...(aion.flatNotes ? aion.flatNotes() : [])]`
const LIMIT_MS = 250 * 1000
const MAX_SECONDS = 900
const MAX_HTML = 2 * 1024 * 1024
const MAX_PICTURE = 15 * 1024 * 1024
const DRAWN = ['title', 'text', 'points', 'picture', 'clip', 'html', 'world', 'layers', 'back']
const FIELDS = [...DRAWN, 'sound', 'cut', 'fx']
const NOT_TEXT = ['points', 'world', 'layers', 'fx']
const FILES = ['picture', 'clip', 'sound']
const SOUND = /\.(mp3|m4a|aac|wav|flac|ogg|opus)$/i
const MUSIC_LEVEL = -26
const SOUND_LEVEL = -20
const EFFECTS_LEVEL = -9
const MAX_GAIN = 14
const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' }
const CLIP = /\.(mp4|m4v|mov|webm|mkv)$/i
const typeOf = file => path.extname(file).slice(1).toLowerCase()

function checkScene(scene, i) {
  const wrong = text => new Error(`Scene ${i + 1}: ${text}`)
  if (!scene || typeof scene !== 'object' || Array.isArray(scene)) throw wrong('must be an object')
  const unknown = Object.keys(scene).find(key => !FIELDS.includes(key))
  if (unknown) throw wrong(`"${unknown}" is not known, use ${FIELDS.join(', ')}`)
  if (!scene.world && !DRAWN.some(key => scene[key]?.length)) throw wrong(`is empty, give one of ${DRAWN.join(', ')}`)
  for (const key of FIELDS) if (!NOT_TEXT.includes(key) && scene[key] !== undefined && typeof scene[key] !== 'string') throw wrong(`"${key}" must be text`)
  if (scene.points && !(Array.isArray(scene.points) && scene.points.length <= 8 && scene.points.every(point => typeof point === 'string'))) throw wrong('"points" is a list of up to 8 texts')
  if (scene.html?.length > MAX_HTML) throw wrong('"html" is too long')
  if (scene.picture && !TYPES[typeOf(scene.picture)]) throw wrong('"picture" must be png, jpg, webp, gif or svg')
  if (scene.clip && !CLIP.test(scene.clip)) throw wrong('"clip" must be mp4, mov, webm or mkv')
  if (scene.sound && !SOUND.test(scene.sound)) throw wrong('"sound" must be mp3, m4a, wav, flac or ogg')
  if (scene.world && (scene.clip || scene.picture)) throw wrong('"world" fills the picture, leave "clip" and "picture" out')
  for (const key of FILES) {
    if (!scene[key]) continue
    if (!path.isAbsolute(scene[key])) throw wrong(`"${key}" needs a full path`)
    if (isSecret(scene[key])) throw wrong(`"${key}" may not be read`)
  }
}

export async function readTimes(voice) {
  if (!(await fsp.stat(voice).catch(() => null))?.isFile()) throw new Error(`No file ${tilde(voice)}`)
  const file = voice.replace(/\.\w+$/, '.json')
  const plan = await fsp.readFile(file, 'utf8').then(JSON.parse).catch(() => null)
  const lines = plan?.lines
  const isGood = Array.isArray(lines) && lines.length && plan.seconds > 0 && lines.every(({ text, scene, start, end }, i) => typeof text === 'string' && Number.isInteger(scene) && scene >= 0 && start >= (lines[i - 1]?.end ?? 0) && end > start && scene - (lines[i - 1]?.scene ?? 0) <= 1 && scene >= (lines[i - 1]?.scene ?? 0))
  if (!isGood) throw new Error(`${tilde(file)} has no line times. Make the voice with studio.voice, it writes them`)
  if (plan.seconds > MAX_SECONDS) throw new Error(`A video has up to ${MAX_SECONDS / 60} minutes, split it`)
  return plan
}

async function dataOf(file) {
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) throw new Error(`No file ${tilde(file)}`)
  if (stat.size > MAX_PICTURE) throw new Error(`${tilde(file)} is larger than 15 MB`)
  return `data:${TYPES[typeOf(file)]};base64,${(await fsp.readFile(file)).toString('base64')}`
}

async function planScenes({ scenes, plan, palette, font, beat, seed = 1, look, captions, words, width, height }) {
  const firsts = scenes.map((_, i) => plan.lines.find(({ scene }) => scene === i))
  const last = Math.ceil((plan.seconds + (plan.isSilent ? 0 : TAIL)) * FPS)
  const kept = new Map()
  const starts = [...firsts.map(({ start }, i) => i ? Math.round(start * FPS) : 0), last]
  return Promise.all(scenes.map(async (scene, i) => {
    const from = starts[i] / FPS
    const frames = starts[i + 1] - starts[i]
    const lines = plan.lines.filter(line => line.scene === i).map(({ text, start, end }) => ({ text, start: start - from, end: end - from }))
    const cues = plan.isSilent ? [] : lines.map(({ start }) => Math.max(0, start))
    const seconds = frames / FPS
    const hasWords = Boolean(scene.title || scene.text || scene.points?.length)
    const world = scene.world && await worldPage(scene.world, { seconds, cues, hasWords, where: `Scene ${i + 1}`, pictureOf: dataOf, kept })
    const flat = await flatPage(scene, { seconds, cues, cutOut: scenes[i + 1]?.cut, beat, seed: seed + i, font, where: `Scene ${i + 1}`, pictureOf: dataOf })
    const html = sceneHtml({ scene, look, palette, font, flat, width, height, world, seconds, cues, captions, words, picture: scene.picture && await dataOf(scene.picture) })
    const clip = scene.clip && await fsp.stat(scene.clip).catch(() => null)
    if (scene.clip && !clip?.isFile()) throw new Error(`No file ${tilde(scene.clip)}`)
    const key = crypto.createHash('sha256').update(JSON.stringify([html, frames, width, height, lines, scene.clip, clip?.size, clip?.mtimeMs])).digest('hex').slice(0, 32)
    return { number: i + 1, isWorld: Boolean(world || flat), shots: scene.world ? shotStarts(scene.world.camera, { seconds, cues }) : [], words, from, html, frames, lines, clip: scene.clip, part: path.join(partsDir(), `${key}.mp4`) }
  }))
}

async function clipFrames({ clip, frames }, { dir, width, height, ffmpeg }) {
  await fsp.mkdir(dir, { recursive: true })
  await ffmpeg(['-protocol_whitelist', 'file', '-i', clip, '-an', '-vf', `fps=${FPS},scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2`, '-frames:v', String(frames), '-q:v', '3', path.join(dir, '%06d.jpg')])
  const files = (await fsp.readdir(dir)).sort()
  if (!files.length) throw new Error(`${tilde(clip)} has no pictures`)
  return i => fsp.readFile(path.join(dir, files[Math.min(i, files.length - 1)])).then(data => `data:image/jpeg;base64,${data.toString('base64')}`).then(data => ({ data, isLast: i >= files.length - 1 }))
}

async function drawScene(scene, { browser, dir, width, height, ffmpeg, bin, isLate, onFrame }) {
  const page = await browser.openPage({ width, height })
  const first = scene.first || 0
  const ready = path.join(dir, `${scene.number}-${first}.mp4`)
  const film = scene.clip && await clipFrames(scene, { dir: path.join(dir, `clip${scene.number}`), width, height, ffmpeg })
  const child = spawn(bin, ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-r', String(FPS), '-video_track_timescale', '15360', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', ready], { stdio: ['pipe', 'ignore', 'pipe'] })
  let problem = ''
  child.stderr.setEncoding('utf8').on('data', chunk => (problem = (problem + chunk).slice(-500)))
  child.stdin.on('error', () => {})
  const ended = new Promise(resolve => {
    child.once('error', error => resolve(error.message))
    child.once('close', code => resolve(code ? problem || `ffmpeg ended with ${code}` : null))
  })
  try {
    await page.write(await withDesigns(scene.html))
    await page.run(PAGE_READY)
    let picture
    let shown
    let lit
    for (let i = 0; i < scene.frames; i++) {
      if (isLate()) throw new Error('This takes too long for one call. Run the same call again, it goes on where it stopped')
      const time = (first + i) / FPS
      const line = scene.lines.find(({ start, end }) => time >= start - 0.02 && time < end + 0.15)
      const caption = line?.text || ''
      const word = line && scene.words ? wordAt(line, time) : -1
      const isMoving = !picture || caption !== shown || word !== lit || film && !film.done || await page.run(`return aion.moving(${Math.max(0, time - 1 / FPS)})`)
      if (isMoving) {
        const frame = film && await film(i)
        if (frame?.isLast) film.done = true
        await page.run(`await aion.show(${JSON.stringify({ time, caption, word, frame: frame?.data })})`)
        picture = await page.shot()
        shown = caption
        lit = word
        onFrame(scene, i, picture)
      }
      if (child.exitCode !== null) break
      if (!child.stdin.write(picture)) await Promise.race([once(child.stdin, 'drain'), ended])
    }
    child.stdin.end()
    const failed = await ended
    if (failed) throw new Error(failed.trim())
    await fsp.rename(ready, scene.part)
    onFrame(scene, scene.frames, picture)
  } catch (error) {
    child.kill('SIGKILL')
    await ended
    throw new Error(`Scene ${scene.number}: ${error.message}`)
  } finally {
    await page.close().catch(() => {})
  }
}

function piecesOf(scene, onFrame) {
  if (!scene.isWorld || scene.clip || scene.frames <= PIECE) return [{ ...scene, onFrame: (_, frame, picture) => onFrame(scene, frame, picture) }]
  const drawn = new Map()
  const pieces = Array.from({ length: Math.ceil(scene.frames / PIECE) }, (_, i) => {
    const first = i * PIECE
    const frames = Math.min(PIECE, scene.frames - first)
    const part = scene.part.replace(/\.mp4$/, `-${i}.mp4`)
    drawn.set(first, exists(part) ? frames : 0)
    return { ...scene, first, frames, part, onFrame: (_, frame, picture) => {
      drawn.set(first, frame)
      onFrame(scene, Math.min(scene.frames - 1, [...drawn.values()].reduce((sum, count) => sum + count, 0)), picture)
    } }
  })
  return pieces
}

async function joinPieces(scene, pieces, { dir, ffmpeg, onFrame }) {
  if (pieces.length === 1) return
  const [list, ready] = [path.join(dir, `pieces${scene.number}.txt`), path.join(dir, `joined${scene.number}.mp4`)]
  await fsp.writeFile(list, pieces.map(({ part }) => `file '${part.replaceAll("'", "'\\''")}'\n`).join(''))
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-video_track_timescale', '15360', ready])
  await fsp.copyFile(ready, `${scene.part}.new`)
  await fsp.rename(`${scene.part}.new`, scene.part)
  await Promise.all(pieces.map(({ part }) => fsp.rm(part, { force: true })))
  onFrame(scene, scene.frames)
}

async function drawAll(scenes, options) {
  const missing = [...new Map(scenes.filter(({ part }) => !exists(part)).map(scene => [scene.part, scene])).values()]
  if (!missing.length) return
  const plans = missing.map(scene => ({ scene, pieces: piecesOf(scene, options.onFrame) }))
  const left = plans.flatMap(({ pieces }) => pieces).filter(({ part }) => !exists(part))
  const browser = await openBrowser()
  const late = Date.now() + LIMIT_MS
  let failed
  const worker = async () => {
    while (left.length && !failed) {
      const piece = left.shift()
      await drawScene(piece, { ...options, onFrame: piece.onFrame, browser, isLate: () => Date.now() > late || Boolean(failed) }).catch(error => (failed ||= error))
    }
  }
  try {
    await Promise.all(Array.from({ length: TABS }, worker))
  } finally {
    await browser.stop()
  }
  if (failed) throw failed
  for (const { scene, pieces } of plans) await joinPieces(scene, pieces, options)
}

async function stillOf(scene, { browser, dir, width, height, ffmpeg }) {
  const page = await browser.openPage({ width, height })
  try {
    const frame = Math.floor(scene.frames * STILL_AT)
    const film = scene.clip && await clipFrames(scene, { dir: path.join(dir, `still${scene.number}`), width, height, ffmpeg })
    await page.write(await withDesigns(scene.html))
    await page.run(PAGE_READY)
    const time = frame / FPS
    await page.run(`await aion.show(${JSON.stringify({ time, caption: scene.lines.find(({ start, end }) => time >= start && time < end)?.text || '', word: -1, frame: film && (await film(frame)).data })})`)
    return await page.shot()
  } catch (error) {
    throw new Error(`Scene ${scene.number}: ${error.message}`)
  } finally {
    await page.close().catch(() => {})
  }
}

const sheetWidth = (count, aspect) => count < 3 ? count : [2, 3, 4, 5, 6].filter(across => across <= count).map(across => ({ across, cost: (across * Math.ceil(count / across) - count) * 0.3 + Math.abs(Math.log(across * aspect / Math.ceil(count / across) / 1.6)) })).sort((a, b) => a.cost - b.cost)[0].across

export async function drawWorld({ world, seconds, times, out, size }, { dir, ffmpeg }) {
  const [width, height] = size.split('x').map(Number)
  const input = await worldPage(world, { seconds, pictureOf: dataOf })
  const html = sceneHtml({ scene: {}, look: 'dark', width, height, world: input, seconds, cues: [], captions: false })
  if (!times) {
    await fsp.mkdir(partsDir(), { recursive: true })
    const key = crypto.createHash('sha256').update(JSON.stringify([html, width, height])).digest('hex').slice(0, 32)
    const scene = { number: 1, isWorld: true, html, frames: Math.round(seconds * FPS), lines: [], part: path.join(partsDir(), `${key}.mp4`) }
    await drawAll([scene], { dir, width, height, ffmpeg, bin: await which('ffmpeg'), onFrame: () => {} })
    await fsp.copyFile(scene.part, out)
    return { seconds }
  }
  const browser = await openBrowser()
  try {
    const page = await browser.openPage({ width, height })
    await page.write(await withDesigns(html))
    await page.run(PAGE_READY)
    const notes = []
    for (const [i, time] of times.entries()) {
      await page.run(`await aion.show(${JSON.stringify({ time, caption: '', word: -1 })})`)
      await fsp.writeFile(path.join(dir, `${String(i).padStart(2, '0')}.jpg`), await page.shot())
      for (const note of await page.run(notesOf(time))) notes.push({ time, note })
    }
    const across = sheetWidth(times.length, width / height)
    await ffmpeg(['-framerate', '1', '-i', path.join(dir, '%02d.jpg'), '-vf', `tile=${across}x${Math.ceil(times.length / across)}:padding=4`, '-frames:v', '1', '-q:v', '3', out])
    const warnings = [...new Set(notes.map(({ note }) => note))].map(note => `${note} (at ${notes.filter(item => item.note === note).map(({ time }) => time).join(', ')} s)`)
    const names = await page.run('return aion.stage.names')
    return { times, warnings, ...(Object.keys(names).length ? { names } : {}) }
  } finally {
    await browser.stop()
  }
}

async function drawStills(scenes, options, onStill) {
  const browser = await openBrowser()
  const left = [...scenes]
  const worker = async () => {
    while (left.length) {
      const scene = left.shift()
      await onStill(scene.number, await stillOf(scene, { ...options, browser }))
    }
  }
  try {
    await Promise.all(Array.from({ length: TABS }, worker))
  } finally {
    await browser.stop()
  }
}

function momentsOf({ shots, frames }, count) {
  const seconds = frames / FPS
  const parts = count > 12 ? [0.6] : [0.35, 0.8]
  const moments = shots.length > 1 && count * shots.length <= MOST_STILLS ? shots.map((from, i) => mix(from, shots[i + 1] ?? seconds, 0.6)) : parts.map(part => seconds * part)
  return moments.map(time => Math.floor(time * FPS) / FPS)
}

export async function sheetFilm(film, { dir, ffmpeg, out }) {
  const { planned, width, height } = await prepare(film)
  const [wide, tall] = width > height ? [640, Math.round(640 * height / width / 2) * 2] : [Math.round(640 * width / height / 2) * 2, 640]
  const small = (await prepare({ ...film, size: `${wide}x${tall}` })).planned
  const browser = await openBrowser()
  const marks = small.flatMap((scene, i) => momentsOf(scene, small.length).map(time => ({ scene, i, time })))
  const warnings = []
  const left = marks.map((mark, k) => ({ ...mark, k }))
  const worker = async () => {
    while (left.length) {
      const { scene, i, k } = left[0]
      const own = left.filter(mark => mark.i === i)
      left.splice(0, own.length)
      const page = await browser.openPage({ width: wide, height: tall })
      const film = scene.clip && await clipFrames(scene, { dir: path.join(dir, `sheet${i}`), width: wide, height: tall, ffmpeg })
      try {
        await page.write(await withDesigns(scene.html))
        await page.run(PAGE_READY)
        for (const [n, { time }] of own.entries()) {
          const caption = scene.lines.find(({ start, end }) => time >= start && time < end)?.text || ''
          await page.run(`await aion.show(${JSON.stringify({ time, caption, word: -1, frame: film && (await film(Math.round(time * FPS))).data })})`)
          await fsp.writeFile(path.join(dir, `sheet${String(k + n).padStart(3, '0')}.jpg`), await page.shot())
          for (const note of await page.run(notesOf(time))) warnings.push(`scene ${i + 1} at ${time.toFixed(1)} s: ${note}`)
        }
      } catch (error) {
        throw new Error(`Scene ${i + 1}: ${error.message}`)
      } finally {
        await page.close().catch(() => {})
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: TABS }, worker))
  } finally {
    await browser.stop()
  }
  const across = sheetWidth(marks.length, wide / tall)
  await ffmpeg(['-framerate', '1', '-i', path.join(dir, 'sheet%03d.jpg'), '-vf', `scale=${width > height ? 480 : 270}:-2,tile=${across}x${Math.ceil(marks.length / across)}:padding=4`, '-frames:v', '1', '-q:v', '3', out])
  return { scenes: planned.length, warnings: [...new Set(warnings)] }
}

async function dropOldParts() {
  for (const name of await fsp.readdir(partsDir())) {
    const file = path.join(partsDir(), name)
    const stat = await fsp.stat(file)
    if (Date.now() - stat.mtimeMs > KEEP_PARTS_MS) await fsp.rm(file, { force: true })
  }
}

const creditOf = file => fsp.readFile(`${file}.credit.json`, 'utf8').then(JSON.parse).then(({ credit }) => typeof credit === 'string' ? credit : null).catch(() => null)

function mixSounds({ music, sounds, seconds, musicLevel = MUSIC_LEVEL }) {
  const inputs = [...(music ? ['-stream_loop', '-1', '-protocol_whitelist', 'file', '-i', music] : []), ...sounds.flatMap(({ file }) => ['-protocol_whitelist', 'file', '-i', file])]
  const first = music ? 3 : 2
  const fit = `aresample=48000,aformat=channel_layouts=stereo`
  const steps = [`[1:a]${fit},apad,atrim=0:${seconds}${music ? ',asplit=2[voice][key]' : '[voice]'}`]
  if (music) steps.push(`[2:a]${fit},atrim=0:${seconds},loudnorm=I=${musicLevel}:TP=-6,aresample=48000,afade=t=in:d=0.8,afade=t=out:st=${Math.max(0, seconds - 1.5)}:d=1.5[bed]`, '[bed][key]sidechaincompress=threshold=0.015:ratio=5:attack=60:release=500[music]')
  sounds.forEach(({ at, level = SOUND_LEVEL + 12 }, i) => steps.push(`[${first + i}:a]${fit},atrim=0:${seconds},volume=${level}dB,adelay=${Math.round(at * 1000)}:all=1[sound${i}]`))
  const all = ['[voice]', ...(music ? ['[music]'] : []), ...sounds.map((_, i) => `[sound${i}]`)]
  steps.push(`${all.join('')}amix=inputs=${all.length}:normalize=0:duration=longest,atrim=0:${seconds},alimiter=limit=0.9:level=0[out]`)
  return { inputs, filter: steps.join(';') }
}

const withFullPaths = scene => scene && typeof scene === 'object' ? { ...scene, ...Object.fromEntries(FILES.filter(key => typeof scene[key] === 'string').map(key => [key, expand(scene[key])])) } : scene

async function prepare({ voice, plan: ready, palette, font, beat, seed, scenes: given, size, look, captions, words = false, music }) {
  const [width, height] = size.split('x').map(Number)
  const scenes = given.map(withFullPaths)
  scenes.forEach(checkScene)
  if (music && !SOUND.test(music)) throw new Error('"music" must be mp3, m4a, wav, flac or ogg')
  const heard = [...new Set([music, ...scenes.map(({ sound }) => sound)].filter(Boolean))]
  for (const file of heard) if (!(await fsp.stat(file).catch(() => null))?.isFile()) throw new Error(`No file ${tilde(file)}`)
  const plan = ready || await readTimes(voice)
  const wanted = plan.lines.at(-1).scene + 1
  if (scenes.length !== wanted) throw new Error(`The voice has ${wanted} scenes, "scenes" has ${scenes.length}. Put [scene] into the voice script where the picture changes`)
  await fsp.mkdir(partsDir(), { recursive: true })
  const planned = await planScenes({ scenes, plan, palette, font, beat, seed, look, captions, words: captions && words, width, height })
  return { scenes, plan, planned, heard, width, height }
}

const facesOf = (scenes, planned) => scenes.map(({ title }, i) => exists(planned[i].part) ? { title, state: 'ready', percent: 100 } : { title, state: 'waiting', percent: 0 })
const oldMedia = planned => ['film', ...planned.filter(({ part }) => !exists(part)).map(({ number }) => `clip${number}`)]
const readyClips = planned => Object.fromEntries(planned.filter(({ part }) => exists(part)).map(({ number, part }) => [`clip${number}`, part]))

export async function previewFilm(film, { dir, ffmpeg, board }) {
  const { scenes, plan, planned, width, height } = await prepare(film)
  const faces = facesOf(scenes, planned)
  const start = { step: 'scenes', done: false, ask: false, text: 'Drawing the scenes', lines: plan.lines, scenes: faces, percent: 0, width, height }
  board.tell(start, { voice: film.voice, ...readyClips(planned) }, oldMedia(planned))
  let ready = 0
  await drawStills(planned, { dir, width, height, ffmpeg }, async (number, picture) => {
    await board.picture(`scene${number}`, picture)
    board.tell({ percent: Math.round(++ready / planned.length * 100), at: number })
  })
  board.tell({ text: 'How do they look?', percent: -1, ask: true, at: 1 })
  return { scenes: scenes.length, seconds: Math.round(plan.seconds * 10) / 10 }
}

function followDrawing(board, planned, faces) {
  const told = new Map()
  const all = planned.reduce((sum, { frames }) => sum + frames, 0)
  const drawn = new Map(planned.map(({ number, part, frames }) => [number, exists(part) ? frames : 0]))
  return ({ number, frames, part }, frame, picture) => {
    const isReady = frame >= frames
    if (!isReady && Date.now() - (told.get(number) || 0) < TELL_MS) return
    told.set(number, Date.now())
    drawn.set(number, frame)
    Object.assign(faces[number - 1], { state: isReady ? 'ready' : 'drawing', percent: Math.round(frame / frames * 100) })
    const drawing = faces.findIndex(({ state }) => state === 'drawing') + 1
    board.tell({ scenes: faces, at: drawing || number, percent: Math.round([...drawn.values()].reduce((sum, count) => sum + count, 0) / all * 100) }, isReady ? { [`clip${number}`]: part } : {})
    if (!isReady) board.picture(`scene${number}`, picture).catch(() => {})
  }
}

async function gainTo(target, file, ffmpeg) {
  const report = `${file}.txt`
  await ffmpeg(['-i', file, '-af', `ebur128=metadata=1,ametadata=print:key=lavfi.r128.I:file=${report}`, '-f', 'null', '-'])
  const heard = Number((await fsp.readFile(report, 'utf8')).trim().split('=').at(-1))
  return heard > -60 ? Math.max(-MAX_GAIN, Math.min(MAX_GAIN, target - heard)) : 0
}

export async function makeFilm(film, { name, ready, dir, ffmpeg, board }) {
  const { voice, music } = film
  const { scenes, plan, planned, heard, width, height } = await prepare(film)
  await rememberParts(name, [voice, music, film.effects, ...planned.map(({ part }) => part)])
  const faces = facesOf(scenes, planned)
  board.tell({ step: 'scenes', done: false, ask: false, text: 'Drawing the scenes', lines: plan.lines, scenes: faces, width, height }, { voice, ...readyClips(planned) }, oldMedia(planned))
  await drawAll(planned, { dir, width, height, ffmpeg, bin: await which('ffmpeg'), onFrame: followDrawing(board, planned, faces) })
  board.tell({ step: 'film', text: 'Joining picture and sound', percent: -1 })
  const list = path.join(dir, 'parts.txt')
  await fsp.writeFile(list, planned.map(({ part }) => `file '${part.replaceAll("'", "'\\''")}'\n`).join(''))
  const sounds = scenes.flatMap(({ sound }, i) => sound ? [{ file: sound, at: planned[i].from }] : [])
  const seconds = planned.reduce((sum, { frames }) => sum + frames, 0) / FPS
  if (film.effects) sounds.push({ file: film.effects, at: 0, level: EFFECTS_LEVEL })
  const { inputs, filter } = mixSounds({ music, sounds, seconds, musicLevel: film.musicLevel })
  const mixed = path.join(dir, 'mixed.wav')
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-protocol_whitelist', 'file', '-i', voice, ...inputs, '-filter_complex', filter, '-map', '[out]', '-c:a', 'pcm_f32le', mixed])
  const gain = film.loudness ? await gainTo(film.loudness, mixed, ffmpeg) : 0
  await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-i', mixed, '-map', '0:v:0', '-map', '1:a:0', '-af', `volume=${gain.toFixed(1)}dB,alimiter=limit=${gain ? 0.8 : 0.95}:level=0`, '-c:v', 'copy', '-c:a', 'aac', '-ar', '48000', '-b:a', '192k', '-movflags', '+faststart', ready])
  await dropOldParts().catch(() => {})
  const credits = (await Promise.all(heard.map(creditOf))).filter(Boolean)
  return { scenes: scenes.length, ...(credits.length ? { 'must be credited': credits } : {}) }
}
