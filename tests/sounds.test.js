import { inHome, whenUp } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
const { tools } = await import('../apps/sounds/server/index.js')
const { readLicense } = await import('../apps/sounds/server/license.js')
const { readWav } = await import('../core/wav.js')

test('only licenses that are free for business and video pass', () => {
  assert.equal(readLicense('cc0').credit, false)
  assert.equal(readLicense('pd').credit, false)
  assert.equal(readLicense('CC BY 3.0').credit, true)
  assert.equal(readLicense('by').credit, true)
  for (const name of ['cc-by-sa-4.0', 'by-nc', 'CC BY-ND 4.0', 'gfdl', 'sampling+', '', undefined]) assert.equal(readLicense(name), null)
})

test('effects are made here and can be heard', async () => {
  const { names } = await tools.effects({})
  assert.ok(names.length >= 9)
  for (const name of names) {
    const out = inHome(`${name}.wav`)
    await tools.effect({ name, out })
    const { samples, rate } = readWav(fs.readFileSync(out))
    const peak = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
    assert.ok(peak > 0.5 && peak < 1, `${name} peak ${peak}`)
    assert.ok(samples.length / rate > 0.03 && samples.length / rate < 5)
    assert.ok(Math.abs(samples.at(-1)) < 0.02, `${name} ends with a click`)
  }
  await assert.rejects(tools.effect({ name: names[0], out: inHome(`${names[0]}.wav`) }), /already/)
  await assert.rejects(tools.effect({ name: 'laser', out: inHome('l.wav') }), /whoosh/)
})

test('wrong ids are refused', async () => {
  await assert.rejects(tools.get({ id: 'https://evil.example/a.mp3', out: inHome('a.m4a') }), /sounds\.find/)
  await assert.rejects(tools.get({ id: 'commons:1', out: inHome('a.exe') }), /"out"/)
})

test('finds and keeps free music with its credit', { skip: process.env.OFFLINE && 'offline', timeout: 90000 }, whenUp(async () => {
  const { results } = await tools.find({ words: 'ambient music', kind: 'music', count: 5 })
  assert.ok(results.length)
  for (const item of results) assert.ok(readLicense(item.license) && item.page.startsWith('https://'))
  const small = results.toSorted((a, b) => a.MB - b.MB)[0]
  const out = inHome('song.m4a')
  const kept = await tools.get({ id: small.id, out })
  assert.ok(kept.seconds > 1)
  assert.equal(JSON.parse(fs.readFileSync(`${out}.credit.json`, 'utf8')).page, small.page)
}))
