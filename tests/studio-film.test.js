import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER } from './browser.js'
import { compose, STYLES } from '../apps/studio/server/music.js'
import { planFilm } from '../apps/studio/server/film.js'
import { CUTS, LAYERS } from '../apps/studio/shared/flat/spec.js'
const { tools } = await import('../apps/studio/server/index.js')
const { tools: video } = await import('../apps/video/server/index.js')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const options = { skip, timeout: 120000 }

const colors = { bg: '#101820', accent: '#ffb000' }
const words = (text, more) => ({ beats: 2, layers: [{ show: 'title', text }], ...more })
const loudness = file => Number(spawnSync('ffmpeg', ['-hide_banner', '-i', file, '-af', 'loudnorm=print_format=summary', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.match(/Input Integrated:\s+(-?[\d.]+)/)[1])
const levels = wav => Array.from({ length: (wav.length - 44) / 2 }, (_, i) => wav.readInt16LE(44 + i * 2) / 32768)
const track = (more = {}) => compose({ style: 'tech', beat: 0.5, seconds: 4, energies: () => 0.8, name: 'one', ...more })

test('music has the right length, is new for each name and the same for the same name', () => {
  const first = track()
  near((first.length - 44) / 4 / 48000, 4.02)
  assert.ok(first.equals(track()))
  assert.ok(!first.equals(track({ name: 'two' })))
  for (const style of Object.keys(STYLES)) {
    const loudest = levels(track({ style, seconds: 2 })).reduce((most, value) => Math.max(most, Math.abs(value)), 0)
    assert.ok(loudest > 0.5 && loudest < 0.95, `${style} ${loudest}`)
  }
})

test('sound effects come at their time without music', () => {
  const heard = levels(track({ style: null, hits: [{ kind: 'boom', at: 2 }] }))
  const power = (from, to) => heard.slice(from * 96000, to * 96000).reduce((sum, value) => sum + value * value, 0)
  assert.ok(power(0, 1.9) < power(2, 3) / 1000)
})

test('mistakes are named', async () => {
  const plan = film => planFilm({ colors, ...film }, { name: 'bad', size: '640x360', isDraft: true })
  await assert.rejects(plan({ scenes: [words('A', { beats: undefined })] }), /scene 1: needs "beats"/)
  await assert.rejects(plan({ scenes: [words('A')], music: 'jazzz' }), /"music" must be/)
  await assert.rejects(plan({ scenes: [words('A')], colors: { bg: 'red' } }), /"colors"/)
  await assert.rejects(plan({ scenes: [words('A')], colour: 1 }), /"colour" is not known/)
  await assert.rejects(tools.film({ film: { colors, scenes: [words('A', { cut: 'whipp' })] }, out: inHome('bad.mp4'), size: '640x360', draft: true }), skip ? /./ : /whip/)
})

test('a slideshow and a refilled template are named as a risk', async () => {
  const flat = { colors, music: 'lofi', scenes: [words('A'), words('B'), words('C')] }
  const { notes } = await planFilm(flat, { name: 'flat', size: '640x360', isDraft: true })
  assert.match(notes.join(), /slideshow/)
  const { rememberLook } = await import('../apps/studio/server/film.js')
  await rememberLook(flat, 'flat')
  assert.match((await planFilm({ ...flat, scenes: [words('D'), words('E'), words('F')] }, { name: 'again', size: '640x360', isDraft: true })).notes.join(), /nearly the same as "flat"/)
  const fresh = { colors: { bg: '#fff4e0', accent: '#1c6e4a' }, font: 'serif', music: 'calm', scenes: [{ beats: 4, world: { light: 'sunset', things: [{ kit: 'house' }] } }, words('D', { cut: 'iris' })] }
  assert.deepEqual((await planFilm(fresh, { name: 'fresh', size: '640x360', isDraft: true })).notes, [])
})

test('a product reel with long far shots and a text slide is named as weak', async () => {
  const things = [{ shape: 'design', file: '/tmp/demo.ahpcb', name: 'pcb' }]
  const notesOf = async (name, scenes) => (await planFilm({ colors, scenes }, { name, size: '1080x1920', isDraft: true })).notes.join('; ')
  const weak = await notesOf('weak', [{ beats: 8, world: { things, camera: 'orbit' } }, { beats: 8, world: { things, camera: [{ shot: 'arc', on: 'pcb' }, 'hero'] } }, words('FACTS')])
  for (const wanted of [/Shots longer than 3.2 s in scene 1/, /3 of 3 shots show the whole product/, /Scene 3 has only words/]) assert.match(weak, wanted)
  const close = part => ({ shot: 'push', on: `pcb/board/${part}` })
  assert.equal(await notesOf('good', [{ beats: 4, world: { things, camera: 'arc' } }, { beats: 8, world: { things, camera: [close('U1'), close('K1')] } }]), '')
})

test('every layer and every cut draws', options, async () => {
  const facts = { text: 'Text', items: ['One', 'Two'], to: 50, by: 'me', path: 'M0 0 L50 50', size: 40 }
  const more = { bars: { items: [{ name: 'a', value: 3 }, { name: 'b', value: 5 }] }, line: { items: [1, 4, 2] } }
  const picture = inHome('red.png')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=200x200', '-frames:v', '1', picture])
  const wanted = { title: ['text'], note: ['text'], count: ['to', 'text'], chips: ['items'], list: ['items'], line: [], bars: [], ring: ['to'], steps: ['items'], versus: ['items'], code: ['text'], quote: ['text', 'by'], lower: ['text', 'by'], draw: ['path', 'size'], mark: ['text'], picture: [] }
  assert.deepEqual(Object.keys(wanted).sort(), Object.keys(LAYERS).sort())
  const shows = Object.keys(LAYERS)
  const scenes = shows.map((show, i) => ({ beats: 2, cut: CUTS[i % CUTS.length], layers: [{ show, ...Object.fromEntries(wanted[show].map(key => [key, facts[key]])), ...more[show], ...(show === 'picture' ? { file: picture } : {}) }] }))
  const made = await tools.film({ film: { colors, scenes }, out: inHome('all.mp4'), size: '640x360', draft: true })
  assert.equal(made.scenes, shows.length)
  assert.deepEqual(made.warnings, [])
})

test('a title keeps the low parts of Bangla letters', options, async () => {
  const lowestRow = async how => {
    const out = inHome(`low-${how}.mp4`)
    await tools.film({ film: { font: 'clean', colors, music: false, scenes: [{ seconds: 3, back: '#000000', layers: [{ show: 'title', text: 'দীর্ঘ আয়ু', in: how, at: 'center', size: 20 }] }] }, out, size: '640x360' })
    const picture = spawnSync('ffmpeg', ['-v', 'error', '-ss', '2', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']).stdout
    return Math.floor(picture.findLastIndex(light => light > 90) / 640)
  }
  const whole = await lowestRow('fade')
  assert.ok(whole > 180)
  for (const how of ['words', 'letters', 'rise']) assert.equal(await lowestRow(how), whole, how)
})

test('a film has every scene on the beat, music and YouTube loudness', options, async () => {
  const out = inHome('film.mp4')
  const film = { colors, beat: 120, music: 'pulse', scenes: [{ beats: 4, world: { light: 'product', things: [{ kit: 'robot' }], quality: 'draft' }, layers: [{ show: 'title', text: 'Robot' }] }, words('Two', { beats: 4, back: '#ffffff' }), words('Three', { beats: 4, cut: 'cut', back: '#000000' })] }
  const made = await tools.film({ film, out, size: '640x360', draft: false })
  assert.equal(made.seconds, 6)
  const facts = await video.info({ file: out })
  assert.deepEqual([facts.width, facts.height, facts.fps, Boolean(facts.sound)], [640, 360, 30, true])
  near(facts.seconds, 6, 0.02)
  const level = loudness(out)
  assert.ok(level > -16.5 && level < -13, `${level} LUFS`)
  const log = spawnSync('ffmpeg', ['-i', out, '-vf', "select='gt(scene,0.4)',showinfo", '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  const cuts = [...log.matchAll(/pts_time:([\d.]+)/g)].map(found => Number(found[1]))
  for (const at of [2, 4]) assert.ok(cuts.some(cut => Math.abs(cut - at) < 0.07), `cuts at ${cuts}`)
  await assert.rejects(tools.film({ film, out, size: '640x360', draft: false }), /already/)
})

test('a film with a voice follows its scenes and stays under it', options, async () => {
  const voice = inHome('talk.wav')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(300*2*PI*t)':d=4", voice])
  fs.writeFileSync(inHome('talk.json'), JSON.stringify({ seconds: 4, lines: [['One', 0, 0, 1.8], ['Two', 1, 2, 4]].map(([text, scene, start, end]) => ({ text, scene, start, end, language: 'en', tone: 'calm' })) }))
  const out = inHome('spoken.mp4')
  await tools.film({ film: { colors, voice, music: 'calm', scenes: [{ back: '#ffffff' }, { back: '#000000', cut: 'cut' }] }, out, size: '640x360', draft: false })
  near((await video.info({ file: out })).seconds, 4.5, 0.02)
  assert.ok(Math.abs(loudness(out) + 14) < 2.5, `${loudness(out)}`)
  await assert.rejects(tools.film({ film: { colors, voice, scenes: [{ back: '#ffffff' }] }, out: inHome('short.mp4'), size: '640x360', draft: false }), /2 scenes/)
})
