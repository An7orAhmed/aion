import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { CHROME, startAion, startBrowser, until } from './browser.js'
const { newPlace } = await import('../apps/studio/server/library.js')
const { WORKS_DIR } = await import('../core/data.js')
const skip = (!fs.existsSync(CHROME) || spawnSync('ffmpeg', ['-version']).error) && 'needs Chrome and ffmpeg'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

test('new work gets a readable free name in the library', async () => {
  assert.equal(WORKS_DIR, inHome('Movies/AION'))
  assert.equal(await newPlace('We did it! Now, what is next for all of us?', 'm4a'), path.join(WORKS_DIR, 'we-did-it-now-what-is.m4a'))
  assert.equal(path.basename(await newPlace('আমার সোনার বাংলা', 'm4a')), 'আমার-সোনার-বাংলা.m4a')
  assert.equal(path.dirname(await newPlace('../../etc/passwd', 'm4a')), WORKS_DIR)
  fs.mkdirSync(WORKS_DIR, { recursive: true })
  fs.writeFileSync(path.join(WORKS_DIR, 'tale.json'), '{}')
  assert.equal(path.basename(await newPlace('Tale', 'm4a')), 'tale-2.m4a')
  fs.rmSync(path.join(WORKS_DIR, 'tale.json'))
})

test('the page lists, plays and deletes', { skip, timeout: 60000 }, async () => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  fs.rmSync(WORKS_DIR, { recursive: true, force: true })
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const { run, go } = browser
  await go(`${hub.url}/#/studio`)
  await until(() => run('return Boolean(document.querySelector("#nav-studio.on") && document.querySelector("#main .empty"))'), 'the empty page')
  fs.mkdirSync(path.join(WORKS_DIR, 'music'), { recursive: true })
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:duration=3', '-f', 'lavfi', '-i', 'sine=duration=3', '-pix_fmt', 'yuv420p', path.join(WORKS_DIR, 'my-tale.mp4')])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=3', path.join(WORKS_DIR, 'my-tale.m4a')])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', path.join(WORKS_DIR, 'only voice #1.m4a')])
  fs.writeFileSync(path.join(WORKS_DIR, 'my-tale.json'), '{}')
  await run('document.querySelector("[data-act=refresh]").click()')
  const names = () => run('return [...document.querySelectorAll(".work")].map(el => el.dataset.name).sort()')
  await until(async () => (await names()).length === 2, 'two works')
  assert.deepEqual(await names(), ['my-tale', 'only voice #1'])
  await until(() => run('return document.querySelector(".work img")?.naturalWidth > 0'), 'the thumbnail')
  const length = tag => run(`return document.querySelector(".work-player ${tag}")?.duration`)
  await run('document.querySelector(\'.work[data-name="my-tale"] a\').click()')
  await until(async () => Math.abs(await length('video') - 3) < 0.2, 'the video')
  await run('document.querySelector(\'.work[data-name="only voice #1"] a\').click()')
  await until(async () => Math.abs(await length('audio') - 2) < 0.2, 'the voice')
  await run('document.querySelector(\'.work[data-name="my-tale"] [data-act=workDelete]\').click()')
  await until(() => run('return Boolean(document.querySelector(".modal #ok"))'), 'the question')
  assert.ok(fs.existsSync(path.join(WORKS_DIR, 'my-tale.mp4')), 'it asks first')
  await run('document.querySelector(".modal #ok").click()')
  await until(async () => (await names()).length === 1, 'the deletion')
  assert.deepEqual(fs.readdirSync(WORKS_DIR).sort(), ['music', 'only voice #1.m4a'])
  const [trashed] = await (await fetch(`${hub.url}/api/trash`)).json()
  assert.equal(trashed.items.length, 3)
  assert.equal((await fetch(`${hub.url}/api/media/list?project=${encodeURIComponent('~/Movies')}`)).status, 404)
})
