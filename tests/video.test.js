import { inHome, near } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
const { tools } = await import('../apps/video/server/index.js')
const { tools: documents } = await import('../apps/documents/server/index.js')
const { which } = await import('../core/platform.js')
const missing = async (...bins) => (await Promise.all(bins.map(which))).includes(null) && 'program missing'

test('video', { skip: await missing('ffmpeg', 'ffprobe') }, async () => {
  const file = inHome('in put.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=641x361:rate=25:duration=6', '-f', 'lavfi', '-i', 'sine=duration=6', '-pix_fmt', 'yuv444p', file])
  const facts = await tools.info({ file })
  assert.deepEqual([facts.width, facts.height, facts.fps, Boolean(facts.sound)], [641, 361, 25, true])
  const change = (name, more = {}) => tools.change({ file, out: inHome(name), mute: false, ...more })
  const [cut, small, sound, gif, quiet] = await Promise.all([change('cut.mp4', { start: '1', end: '0:03', width: 320 }), change('small.mp4', { mb: 0.2 }), change('a.mp3'), change('a.gif', { width: 160, end: '2' }), change('q.webm', { mute: true, end: '1' })])
  near(cut.seconds, 2, 0.05)
  assert.deepEqual([cut.width, cut.height % 2, gif.width], [320, 0, 160])
  assert.ok(fs.statSync(inHome('small.mp4')).size <= 0.2 * 1024 * 1024)
  assert.deepEqual([sound.width, quiet.sound], [undefined, undefined])
  assert.equal((await tools.pictures({ file, out: inHome('sheet.png'), count: 4, width: 200 })).pictures, 4)
  const one = await tools.pictures({ file, out: inHome('one.jpg'), at: '2.5', width: 300 })
  assert.equal(one.pictures, 1)
  await assert.rejects(change('cut.mp4'), /already/)
  await assert.rejects(change('b.mp4', { start: '5', end: '2' }), /end/)
  await assert.rejects(change('b.exe'), /"out"/)
  await assert.rejects(change('b.mp4', { mb: 0.001 }), /small/)
  fs.writeFileSync(inHome('fake.mp4'), '#EXTM3U\nfile:///etc/passwd\n')
  await assert.rejects(tools.info({ file: inHome('fake.mp4') }))
  await assert.rejects(tools.info({ file: inHome('list.m3u8') }), /cannot|No file/i)
  assert.ok(!fs.existsSync(inHome('b.mp4')))
})
test('pdf pages', { skip: await missing('pdfunite', 'pdfseparate', 'pdftotext') }, async () => {
  const make = async (name, words) => {
    const out = inHome(name)
    await documents.write({ markdown: `# ${words}`, out, title: words })
    return out
  }
  const files = await Promise.all([make('a.pdf', 'Apple'), make('b.pdf', 'Banana'), make('c.pdf', 'Cherry')])
  const all = inHome('all.pdf')
  assert.equal((await documents.join({ files, out: all })).pages, 3)
  const picked = inHome('picked.pdf')
  assert.equal((await documents.pages({ file: all, pages: '3,1-2', out: picked })).pages, 3)
  const { text } = await documents.read({ file: picked, from: 0, size: 5000, language: 'eng' })
  assert.ok(text.indexOf('Cherry') < text.indexOf('Apple') && text.indexOf('Apple') < text.indexOf('Banana'))
  await assert.rejects(documents.pages({ file: all, pages: '4', out: inHome('x.pdf') }), /3 pages/)
  await assert.rejects(documents.pages({ file: all, pages: 'all', out: inHome('x.pdf') }), /pages/)
  await assert.rejects(documents.join({ files: ['b.pdf', all], out: inHome('x.pdf') }), /full path/)
  await assert.rejects(documents.join({ files, out: all }), /already/)
})
