import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { CHROME } from './browser.js'
const { tools } = await import('../apps/studio/server/index.js')
const { tools: video } = await import('../apps/video/server/index.js')
const skip = (!fs.existsSync(CHROME) || spawnSync('ffmpeg', ['-version']).error) && 'needs Chrome and ffmpeg'

const voice = inHome('talk.wav')
const line = (text, scene, start, end) => ({ text, scene, start, end, language: 'en', tone: 'happy' })
const lines = [line('One', 0, 0, 1), line('Two', 1, 1.4, 2.2), line('তিন', 1, 2.5, 3.1), line('Four', 2, 3.9, 5)]

test('scenes change when their line starts', { skip, timeout: 120000 }, async () => {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=5', voice])
  fs.writeFileSync(inHome('talk.json'), JSON.stringify({ seconds: 5, lines }))
  const plain = color => ({ html: `<style>body{background:${color}}</style>` })
  const out = inHome('film.mp4')
  const made = await tools.video({ voice, scenes: [plain('#000'), plain('#fff'), plain('#000')], out, size: '640x360', captions: false, look: 'dark' })
  assert.equal(made.scenes, 3)
  const facts = await video.info({ file: out })
  assert.deepEqual([facts.width, facts.height, facts.fps, Boolean(facts.sound)], [640, 360, 30, true])
  near(facts.seconds, 5.5, 0.02)
  const log = spawnSync('ffmpeg', ['-i', out, '-vf', "select='gt(scene,0.4)',showinfo", '-f', 'null', '-'], { encoding: 'utf8' }).stderr
  const cuts = [...log.matchAll(/pts_time:([\d.]+)/g)].map(found => Number(found[1]))
  assert.equal(cuts.length, 2)
  assert.ok(Math.abs(cuts[0] - 1.4) < 0.1 && Math.abs(cuts[1] - 3.9) < 0.1, `cuts at ${cuts}`)
  await assert.rejects(tools.video({ voice, scenes: [plain('#000')], out, size: '640x360', captions: false, look: 'dark' }), /already/)
})

test('titles, points, pictures, clips and captions are drawn', { skip, timeout: 120000 }, async () => {
  const [clip, picture] = [inHome('clip.mp4'), inHome('picture.png')]
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:duration=0.5', '-pix_fmt', 'yuv420p', clip])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:size=200x200', '-frames:v', '1', picture])
  const out = inHome('rich.mp4')
  await tools.video({ voice, scenes: [{ title: 'Hello <b>', text: 'World' }, { title: 'Points', points: ['A', 'B'], picture }, { clip }], out, size: '640x360', captions: true, look: 'light' })
  const pixels = at => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e8 })
  const spread = data => data.reduce((most, value) => Math.max(most, value), 0) - data.reduce((least, value) => Math.min(least, value), 255)
  for (const at of [0.8, 2.9, 4.8]) assert.ok(spread(pixels(at)) > 80, `empty picture at ${at}`)
})

test('wrong input is refused', { skip }, async () => {
  const make = more => tools.video({ voice, scenes: [{ title: 'a' }, { title: 'b' }, { title: 'c' }], out: inHome('no.mp4'), size: '640x360', captions: true, look: 'dark', ...more })
  await assert.rejects(make({ scenes: [{ title: 'a' }] }), /3 scenes/)
  await assert.rejects(make({ scenes: [{ title: 'a' }, {}, { title: 'c' }] }), /scene 2/i)
  await assert.rejects(make({ scenes: [{ titel: 'a' }, { title: 'b' }, { title: 'c' }] }), /titel/)
  await assert.rejects(make({ voice: inHome('none.wav') }), /No file|studio\.voice/)
  await assert.rejects(make({ scenes: [{ html: '<script>aion.on(() => { throw new Error("oops") })</script>' }, { title: 'b' }, { title: 'c' }] }), /oops/)
  assert.ok(!fs.existsSync(inHome('no.mp4')))
})

test('music goes quiet under the voice and a sound plays with its scene', { skip, timeout: 120000 }, async () => {
  const sound = (name, source) => {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, inHome(name)])
    return inHome(name)
  }
  const talk = sound('mix.wav', "aevalsrc='0.2*sin(300*2*PI*t)*lt(t,3)':d=6")
  fs.writeFileSync(inHome('mix.json'), JSON.stringify({ seconds: 6, lines: [line('A', 0, 0, 3), line('B', 1, 5, 6)] }))
  const music = sound('music.wav', 'sine=frequency=1000:duration=2')
  fs.writeFileSync(`${music}.credit.json`, JSON.stringify({ credit: 'Song by Someone, CC BY 4.0' }))
  const out = inHome('mix.mp4')
  const made = await tools.video({ voice: talk, music, scenes: [{ title: 'A' }, { title: 'B', sound: sound('ding.wav', 'sine=frequency=4000:duration=0.4') }], out, size: '640x360', captions: false, look: 'dark' })
  assert.deepEqual(made['must be credited'], ['Song by Someone, CC BY 4.0'])
  const level = (pitch, from, to) => Number(/mean_volume: ([-\d.]+)/.exec(spawnSync('ffmpeg', ['-ss', String(from), '-t', String(to - from), '-i', out, '-vn', '-af', `bandpass=f=${pitch}:width_type=q:w=20,bandpass=f=${pitch}:width_type=q:w=20,volumedetect`, '-f', 'null', '-'], { encoding: 'utf8' }).stderr)[1])
  assert.ok(level(1000, 3.8, 4.8) - level(1000, 1, 2.8) > 4, 'music is not lower under the voice')
  assert.ok(level(4000, 5, 5.4) - level(4000, 4, 4.8) > 20, 'the sound does not start with scene 2')
})
