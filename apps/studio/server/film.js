import crypto from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { atomicWrite, DATA_DIR, expand } from '../../../core/files.js'
import { clamp, seedOf } from '../shared/world/math.js'
import { timeOf } from '../shared/world/spec.js'
import { shotStarts } from '../shared/world/camera.js'
import { BACKS, CUTS, ENTERS, FONTS, LAYERS, LOOKS_FX, PLACES } from '../shared/flat/spec.js'
import { partsDir } from './clean.js'
import { FPS, readTimes } from './make.js'
import { compose, HITS, STYLES } from './music.js'
import { paletteOf } from './scene.js'

const HISTORY = path.join(DATA_DIR, 'var', 'film-looks.json')
const KEPT = 20
const ALIKE = 4
const MAX_SECONDS = 300
const LONG_SHOT = 3.2
const FILM = ['scenes', 'colors', 'font', 'beat', 'music', 'voice', 'captions']
const OWN = ['beats', 'seconds', 'energy', 'hits']
const HEX = /^#([\da-f]{3}|[\da-f]{6})$/i
const CUT_SOUND = { whip: 'whoosh', 'whip up': 'whoosh', zoom: 'whoosh', spin: 'whoosh', wipe: 'whoosh', slices: 'whoosh', iris: 'whoosh', flash: 'boom', glitch: 'zap' }
const EFFECT_SOUND = { burst: 'boom', shockwave: 'boom', lightning: 'zap', beam: 'zap', portal: 'whoosh' }
const list = value => value === undefined || value === null || value === false ? [] : Array.isArray(value) ? value : [value]

function checkFilm(film) {
  const problems = []
  if (!film || typeof film !== 'object') throw new Error('"film" must be an object, see studio.guide')
  for (const key of Object.keys(film)) if (!FILM.includes(key)) problems.push(`"${key}" is not known. Use ${FILM.join(', ')}`)
  const { scenes, colors, font, beat, music, voice } = film
  if (!Array.isArray(scenes) || !scenes.length || scenes.length > 60 || scenes.some(scene => !scene || typeof scene !== 'object')) problems.push('"scenes" is a list of 1 to 60 objects')
  if (!colors || !HEX.test(colors.bg) || !HEX.test(colors.accent) || Object.entries(colors).some(([key, value]) => !['bg', 'accent', 'text', 'panel'].includes(key) || !HEX.test(value))) problems.push('"colors" needs bg and accent like #101820, text and panel are optional')
  if (font !== undefined && !FONTS.includes(font)) problems.push(`"font" must be one of ${FONTS.join(', ')}`)
  if (beat !== undefined && !(beat >= 50 && beat <= 200)) problems.push('"beat" must be 50 to 200 beats a minute')
  if (typeof music === 'string' && !STYLES[music] && !/[/~]/.test(music)) problems.push(`"music" must be ${Object.keys(STYLES).join(', ')}, a full path or false`)
  for (const [i, scene] of (Array.isArray(scenes) ? scenes : []).entries()) {
    if (!voice && !(scene?.beats > 0) && !(scene?.seconds > 0)) problems.push(`scene ${i + 1}: needs "beats" or "seconds"`)
    if (scene?.energy !== undefined && !(scene.energy >= 0 && scene.energy <= 1)) problems.push(`scene ${i + 1}: "energy" must be 0 to 1`)
    for (const hit of list(scene?.hits)) if (!HITS.includes(hit?.do)) problems.push(`scene ${i + 1}: "hits" needs do, one of ${HITS.join(', ')}, and time`)
  }
  if (problems.length) throw new Error(problems.slice(0, 12).join('; '))
}

const arcOf = (i, count) => count < 3 ? 0.8 : i === 0 ? 0.35 : i === count - 1 ? 0.45 : clamp(0.6 + 0.4 * Math.sin(i / (count - 1) * Math.PI))

function hitsOf(scenes, starts, seconds) {
  const hits = []
  scenes.forEach((scene, i) => {
    const from = starts[i]
    const clock = { seconds: (starts[i + 1] ?? seconds) - from }
    const add = (kind, time, gain) => hits.push({ kind, at: from + timeOf(time ?? 0, clock), gain })
    if (i && CUT_SOUND[scene.cut]) add(CUT_SOUND[scene.cut], 0, 0.9)
    const rise = (scene.energy ?? arcOf(i, scenes.length)) - (i ? scenes[i - 1].energy ?? arcOf(i - 1, scenes.length) : 1)
    if (i && rise > 0.22) {
      add('riser', 0)
      add('boom', 0, 0.9)
    }
    for (const { show, time, in: how, items } of scene.layers || []) {
      if (how === 'slam') add('boom', time, 0.6)
      if (how === 'pop' || show === 'mark') add('tick', time)
      if (['chips', 'list', 'steps', 'bars'].includes(show)) items.forEach((_, k) => hits.push({ kind: 'tick', at: from + timeOf(time ?? 0, clock) + k * (show === 'steps' ? 0.45 : 0.16) }))
      if (show === 'count' || show === 'ring') for (let k = 0; k < 12; k++) hits.push({ kind: 'tick', at: from + timeOf(time ?? 0, clock) + 1.3 * (1 - (1 - k / 12) ** 0.4), gain: 0.55 })
    }
    for (const effect of list(scene.world?.effects)) if (EFFECT_SOUND[effect.do]) add(EFFECT_SOUND[effect.do], effect.time, 0.9)
    for (const { do: kind, time } of list(scene.hits)) add(kind, time)
  })
  return hits.filter(({ at }) => at < seconds - 0.05)
}

const lightName = light => typeof light === 'string' ? light : light?.preset || 'studio'
const looksOf = ({ colors, font = 'bold', music, scenes }) => ({
  colors: `${colors.bg}${colors.accent}`.toLowerCase(), font, music: music ?? 'pulse',
  lights: [...new Set(scenes.filter(({ world }) => world).map(({ world }) => lightName(list(world.light)[0])))].sort().join(),
  cuts: scenes.map(({ cut = 'cut' }) => cut).join(),
  shots: scenes.map(({ world, back = '', layers = [] }) => `${world ? list(world.camera ?? 'orbit').map(shot => shot.shot || shot).join('+') : back}:${layers.map(({ show }) => show).join('+')}`).join()
})

const isDesign = ({ shape, parts }) => shape === 'design' || list(parts).some(isDesign)
const hasDesign = ({ world }) => list(world?.things).some(isDesign)
const isWide = ({ shot, on }) => shot !== 'macro' && !list(on).some(name => String(name).includes('/'))

function productNotes(scenes, lengths) {
  const shots = scenes.flatMap((scene, i) => {
    if (!hasDesign(scene)) return []
    const cameras = list(scene.world.camera ?? 'orbit').map(shot => typeof shot === 'string' ? { shot } : shot)
    const starts = shotStarts(cameras, { seconds: lengths[i], cues: [] })
    return cameras.map((camera, k) => ({ ...camera, scene: i + 1, length: (starts[k + 1] ?? lengths[i]) - starts[k] }))
  })
  if (!shots.length) return []
  const notes = []
  const slow = shots.filter(({ length }) => length > LONG_SHOT)
  const wide = shots.filter(isWide)
  const words = scenes.flatMap((scene, i) => scene.world || scene.clip || scene.picture || scene.html ? [] : [i + 1])
  if (slow.length) notes.push(`Shots longer than ${LONG_SHOT} s in scene ${[...new Set(slow.map(({ scene }) => scene))].join(', ')}. A reel needs a new picture every 1 to 3 s, add shots of single parts`)
  if (wide.length > 2 && wide.length > shots.length / 3) notes.push(`${wide.length} of ${shots.length} shots show the whole product. Keep that for the start, the explode and the end, aim the others at a part like "pcb/board/U1"`)
  if (words.length) notes.push(`Scene ${words.join(', ')} has only words. Say each fact over a shot of the part it is about`)
  return notes
}

async function advice(film, name, seconds, lengths) {
  const notes = []
  const { scenes, voice } = film
  if (!voice) notes.push(...productNotes(scenes, lengths))
  const flat = scenes.filter(({ world, clip, html, picture }) => !world && !clip && !html && !picture)
  if (scenes.length > 2 && flat.length / scenes.length > 0.7) notes.push('Mostly words on a background. YouTube can see that as a slideshow, show the thing itself with world, clip or picture')
  if (!voice && seconds > 90) notes.push('Longer than 90 s without a voice. YouTube wants an own explanation, use a voice')
  const flashes = scenes.map(({ cut }, i) => ({ cut, i })).filter(({ cut }) => cut === 'flash' || cut === 'glitch')
  if (flashes.some(({ i }, k) => flashes[k + 3]?.i - i === 3 && scenes.slice(i, i + 3).reduce((sum, scene) => sum + (scene.seconds || (scene.beats || 4) * 60 / (film.beat || 120)), 0) < 1.2)) notes.push('More than 3 flashes in a second can harm people with epilepsy, use another cut')
  const past = await fsp.readFile(HISTORY, 'utf8').then(JSON.parse).catch(() => [])
  const now = looksOf(film)
  const twin = past.filter(item => item.name !== name).find(item => Object.keys(now).filter(key => now[key] && item[key] === now[key]).length >= ALIKE)
  if (twin) notes.push(`Looks nearly the same as "${twin.name}". YouTube does not pay for videos from one template, change colors, light, shots and music`)
  return notes
}

export async function rememberLook(film, name) {
  const past = await fsp.readFile(HISTORY, 'utf8').then(JSON.parse).catch(() => [])
  await fsp.mkdir(path.dirname(HISTORY), { recursive: true })
  await atomicWrite(HISTORY, JSON.stringify([{ name, ...looksOf(film) }, ...past.filter(item => item.name !== name)].slice(0, KEPT)))
}

export async function planFilm(film, { name, size, isDraft = false }) {
  checkFilm(film)
  const { colors, font, beat: pace = 120, music = 'pulse', captions = Boolean(film.voice) } = film
  const beatFrames = Math.round(FPS * 60 / pace)
  const beat = beatFrames / FPS
  const voice = film.voice && expand(film.voice)
  const spoken = voice && await readTimes(voice)
  const frames = film.scenes.map(({ beats, seconds }) => Math.max(4, beats ? Math.round(beats * beatFrames) : Math.round(seconds / beat * 2) * beatFrames / 2)).map(Math.round)
  const starts = spoken ? film.scenes.map((_, i) => i ? spoken.lines.find(({ scene }) => scene === i)?.start ?? 0 : 0) : frames.map((_, i) => frames.slice(0, i).reduce((sum, count) => sum + count, 0) / FPS)
  const seconds = spoken ? spoken.seconds : frames.reduce((sum, count) => sum + count, 0) / FPS
  if (seconds > MAX_SECONDS && !spoken) throw new Error(`A film without a voice has up to ${MAX_SECONDS / 60} minutes`)
  const plan = spoken || { seconds, isSilent: true, lines: film.scenes.map((_, i) => ({ text: '', scene: i, start: starts[i], end: starts[i] + frames[i] / FPS })) }
  const energies = time => {
    const i = Math.max(0, starts.findLastIndex(start => time >= start - 1e-6))
    return film.scenes[i].energy ?? arcOf(i, film.scenes.length)
  }
  const style = STYLES[music] ? music : null
  const hits = hitsOf(film.scenes, starts, seconds)
  const keepTrack = async (kind, facts) => {
    const key = crypto.createHash('sha256').update(JSON.stringify([kind, facts, film.scenes.map(({ energy }) => energy), 4])).digest('hex').slice(0, 24)
    const track = path.join(partsDir(), `${key}.wav`)
    await fsp.mkdir(partsDir(), { recursive: true })
    await fsp.writeFile(`${track}.new`, compose({ ...facts, energies }))
    await fsp.rename(`${track}.new`, track)
    return track
  }
  const [track, effects] = isDraft ? [] : spoken
    ? await Promise.all([style && keepTrack('music', { style, beat, seconds: seconds + 0.5, name, isQuiet: true }), hits.length && keepTrack('effects', { style: null, beat, seconds: seconds + 0.5, name, hits })])
    : [await keepTrack('all', { style, beat, seconds, name, hits })]
  const ownMusic = typeof music === 'string' && !style ? expand(music) : null
  const scenes = film.scenes.map(scene => Object.fromEntries(Object.entries({ back: scene.world || scene.clip || scene.picture || scene.html ? undefined : 'gradient', ...scene }).filter(([key, value]) => !OWN.includes(key) && value !== undefined)))
  return { film: { voice: voice || track, plan, scenes, size, look: 'dark', palette: paletteOf(colors), font, beat, seed: seedOf(name) % 9973, captions, words: captions, music: ownMusic || (spoken && track) || null, effects: effects || null, musicLevel: spoken ? -22 : -15, loudness: -14 }, seconds, notes: await advice(film, name, seconds, frames.map(count => count / FPS)) }
}

const EXAMPLE = {
  colors: { bg: '#0f1b2d', accent: '#ffb000' }, font: 'narrow', beat: 120, music: 'tech',
  scenes: [
    { beats: 4, world: { light: 'dramatic', things: [{ shape: 'design', file: '/full/path/Watch.ahcase', name: 'watch', enter: 'scan' }], camera: { shot: 'macro', height: 35 } }, layers: [{ show: 'title', text: 'MEET *WATCH*', at: 'bottom', in: 'slam', time: 0.5 }] },
    { beats: 8, cut: 'whip', world: { light: 'product', things: [{ shape: 'design', file: '/full/path/Watch.ahcase', name: 'watch', move: { time: 0.5, explode: 1 } }], camera: '360', labels: [{ on: 'watch/battery', text: '300 mAh', time: 2 }] } },
    { beats: 4, cut: 'slices', back: 'aurora', layers: [{ show: 'count', to: 14, unit: ' h', text: 'measured battery life' }] }
  ]
}
export const filmGuide = () => `A film is one JSON object for studio.film: 3D, 2D, transitions, effects, music and sound effects in one call. The same scene fields also work in studio.video.
film: colors {bg, accent, text, panel}; font (${FONTS.join(' ')}); beat (beats a minute, every cut lands on it); music (${Object.keys(STYLES).join(' ')}, own path or false), written new by code for each film name, no license needed; voice (path from studio.voice, then scenes follow its [scene] tags and need no beats; captions light up); scenes
scene: beats or seconds; one picture of world (3D, see studio.guide about=3d), back (${BACKS.join(' ')} or #hex), clip, picture or html; layers; cut, how it comes in (${CUTS.join(' ')}); fx [${LOOKS_FX.join(' ')}]; energy 0..1 for the music, a jump up makes a drop; hits [{do ${HITS.join(' ')}, time}]. Cuts, counts, slams and 3D effects make their sound by themselves
layers: 2D things over the picture, {show, at, time, until, in, size, color, font}. Things at the same place stack and never overlap
${Object.entries(LAYERS).map(([name, text]) => `  ${name}: ${text}`).join('\n')}
  at: ${PLACES.join(', ')} or [x, y] percent. in: ${ENTERS.join(' ')}. size: height of the letters, percent of the short side. Times like in 3D: 1.5, "line2", "50%", "end-1"
Size 1080x1920 is for reels. Then keep words out of the lowest 15 percent.

Good films: hook in the first 2 seconds, one idea per scene, 2 to 6 words at once, 1 to 4 seconds per shot, big and close shots next to wide ones, calm before the drop, end on the product or the answer.
Product reel without a voice: 20 to 30 s, 10 to 14 shots of 1 to 3 s. Whole product at most 3 times: start, explode, end. Every other shot aims at one named part ("on": "pcb/board/K1", draw3d lists the names) and its fact appears there. In a tall picture turn the long side of the product up (side 60 to 90, height 40 to 60). No scene with only words. Clear every warning and note of the draft, or say why it stays.
For YouTube: a new idea, story, colors, light, shots and music each time, never one template refilled. Show the real thing, explain with an own voice when it is longer than 90 s. Facts and numbers must be true and measured or have a source. Answers carry "notes" when something is a risk, fix them.
Work order: studio.film draft=yes gives a sheet of pictures and warnings in seconds, fix, then the full film. Unchanged scenes are kept.
Example: ${JSON.stringify(EXAMPLE)}`
