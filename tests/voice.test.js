import { inHome } from './home.js'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
const { tools: voice } = await import('../apps/voice/server/index.js')
const { download } = await import('../apps/voice/server/models.js')
const { tools: video } = await import('../apps/video/server/index.js')
const { which } = await import('../core/platform.js')
const MODEL = process.env.AION_TEST_MODEL

test('speak, then write it down again', { skip: process.platform !== 'darwin' && 'macOS only', timeout: 100000 }, async t => {
  const out = inHome('hello.m4a')
  const spoken = await voice.speak({ text: '-o The quick brown fox jumps over the lazy dog.', out })
  assert.ok(spoken.seconds > 1.5)
  await assert.rejects(voice.speak({ text: 'x', out }), /already/)
  await assert.rejects(voice.speak({ text: 'x', out: inHome('x.m4a'), voice: 'Nobody' }), /voices/)
  assert.ok((await voice.voices({ language: 'en' })).length)
  await assert.rejects(voice.write({ file: out, language: 'en', model: 'best' }), /voice\.model/)
  const srt = inHome('a.srt')
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,000\nHello\n')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:duration=2', inHome('v.mp4')])
  await voice.subtitle({ file: inHome('v.mp4'), srt, out: inHome('sub.mp4'), language: 'eng' })
  assert.match(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_name', inHome('sub.mp4')], { encoding: 'utf8' }), /mov_text/)
  if (!MODEL || !await which('whisper-cli')) return t.diagnostic('no speech model, the writing part is not tested')
  fs.mkdirSync(inHome('.aion/libraries/speech'), { recursive: true })
  fs.symlinkSync(path.resolve(MODEL), inHome('.aion/libraries/speech/ggml-tiny.bin'))
  const { text, file } = await voice.write({ file: out, language: 'en', out: inHome('fox.srt') })
  assert.match(text, /quick brown fox/i)
  assert.match(fs.readFileSync(inHome('fox.srt'), 'utf8'), /-->[^]*fox/i)
  assert.match(file, /fox\.srt/)
  assert.ok((await video.info({ file: out })).sound)
})

test('a slow model download finishes, a stuck or wrong one leaves nothing', { timeout: 20000 }, async t => {
  const server = http.createServer(async (req, res) => {
    for (let i = 0; i < 8; i++) {
      res.write('part')
      if (req.url === '/stuck') return
      await new Promise(done => setTimeout(done, 100))
    }
    res.end()
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  t.after(() => {
    server.closeAllConnections()
    server.close()
  })
  const link = name => `http://127.0.0.1:${server.address().port}/${name}`
  const hash = crypto.createHash('sha256').update('part'.repeat(8)).digest('hex')
  const file = inHome('models/slow.bin')
  await download(link('slow'), file, hash, 500)
  assert.equal(fs.readFileSync(file, 'utf8'), 'part'.repeat(8))
  await assert.rejects(download(link('stuck'), inHome('models/stuck.bin'), hash, 500), /stopped moving/)
  await assert.rejects(download(link('slow'), inHome('models/wrong.bin'), 'x', 500), /not the known file/)
  assert.deepEqual(fs.readdirSync(inHome('models')), ['slow.bin'])
})
