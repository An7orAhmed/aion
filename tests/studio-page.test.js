import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { newPlace } = await import('../apps/studio/server/library.js')
const { placeOf } = await import('../core/output.js')
const WORKS_DIR = placeOf('studio')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

test('new work gets a readable free name in the library', async () => {
  assert.equal(WORKS_DIR, inHome('Public/AION/Studio'))
  assert.equal(await newPlace('We did it! Now, what is next for all of us?', 'm4a'), path.join(WORKS_DIR, 'we-did-it-now-what-is', 'we-did-it-now-what-is.m4a'))
  assert.equal(path.basename(await newPlace('আমার সোনার বাংলা', 'm4a')), 'আমার-সোনার-বাংলা.m4a')
  assert.equal(path.dirname(path.dirname(await newPlace('../../etc/passwd', 'm4a'))), WORKS_DIR)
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
  for (const name of ['music', 'my-tale']) fs.mkdirSync(path.join(WORKS_DIR, name), { recursive: true })
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:duration=3', '-f', 'lavfi', '-i', 'sine=duration=3', '-pix_fmt', 'yuv420p', path.join(WORKS_DIR, 'my-tale/my-tale.mp4')])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=3', path.join(WORKS_DIR, 'my-tale/my-tale.m4a')])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', path.join(WORKS_DIR, 'only voice #1.m4a')])
  fs.writeFileSync(path.join(WORKS_DIR, 'my-tale/my-tale.json'), JSON.stringify({ seconds: 3, lines: [{ text: 'Hello <b>there</b>', start: 0, end: 1 }, { text: 'Second line', start: 2, end: 3 }] }))
  await run('document.querySelector("[data-act=refresh]").click()')
  const names = () => run('return [...document.querySelectorAll(".work")].map(el => el.dataset.name).sort()')
  await until(async () => (await names()).length === 2, 'two works')
  assert.deepEqual(await names(), ['my-tale', 'only voice #1'])
  await until(() => run('return document.querySelector(".work img")?.naturalWidth > 0'), 'the thumbnail')
  await until(() => run('return document.querySelectorAll(".work-time:not([hidden])").length === 2'), 'the lengths')
  assert.equal(await run('return [...document.querySelectorAll(".work-time")].map(el => el.textContent).sort().join()'), '0:02,0:03')
  const search = text => run(`const box = document.querySelector('#q'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input', { bubbles: true }))`)
  await search('ONLY')
  await until(async () => (await names()).join() === 'only voice #1', 'the search')
  await search('nothing like this')
  await until(() => run('return document.querySelector(".works .empty")?.textContent === "Nothing found"'), 'the empty search')
  await search('')
  await until(async () => (await names()).length === 2, 'all works again')
  await run('document.querySelector("[data-act=workKind][data-kind=audio]").click()')
  assert.deepEqual(await names(), ['only voice #1'])
  await run('location.hash = "#/studio/~voices"')
  await until(() => run('return document.querySelector(".studio-chip.on")?.textContent === "Voices"'), 'the voices')
  await run('document.querySelector("[data-act=workKind][data-kind=all]").click()')
  await until(async () => (await names()).length === 2, 'the way back from the voices')
  await run('document.querySelector(\'.work[data-name="my-tale"] .work-face\').dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))')
  await until(() => run('const film = document.querySelector(".work-face video"); return film?.muted && film.currentTime > 0'), 'the silent preview')
  await run('document.querySelector(\'.work[data-name="only voice #1"]\').dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))')
  assert.equal(await run('return document.querySelectorAll(".work-face video").length'), 0)
  const length = tag => run(`return document.querySelector(".work-player ${tag}")?.duration`)
  await run('document.querySelector(\'.work[data-name="my-tale"] a\').click()')
  await until(async () => Math.abs(await length('video') - 3) < 0.2, 'the video')
  assert.deepEqual(await names(), ['only voice #1'], 'the open video is not in the list beside it')
  await until(() => run('return document.querySelectorAll(".work-line").length === 2'), 'the script')
  assert.equal(await run('return document.querySelector(".work-line span").textContent'), 'Hello <b>there</b>')
  await run('document.querySelector(".work-player video").pause(); document.querySelectorAll(".work-line")[1].click()')
  await until(() => run('return document.querySelector(".work-player video").currentTime >= 2 && document.querySelectorAll(".work-line")[1].classList.contains("on")'), 'the jump')
  await run('document.querySelector(\'.work[data-name="only voice #1"] a\').click()')
  await until(async () => Math.abs(await length('audio') - 2) < 0.2, 'the voice')
  await run('document.querySelector(\'.work[data-name="my-tale"] [data-act=workMenu]\').click()')
  await until(() => run('return Boolean(document.querySelector(".pop-menu .danger"))'), 'the menu')
  await run('window.playing = document.querySelector(".work-player audio"); document.querySelector(".pop-menu .danger").click()')
  await until(() => run('return Boolean(document.querySelector(".modal #ok"))'), 'the question')
  assert.ok(fs.existsSync(path.join(WORKS_DIR, 'my-tale/my-tale.mp4')), 'it asks first')
  await run('document.querySelector(".modal #ok").click()')
  await until(async () => (await names()).length === 0, 'the deletion')
  assert.equal(await run('return window.playing.isConnected'), true, 'the open one plays on')
  assert.deepEqual(fs.readdirSync(WORKS_DIR).sort(), ['music', 'only voice #1.m4a'])
  const [trashed] = await (await fetch(`${hub.url}/api/trash`)).json()
  assert.equal(trashed.items.length, 1)
  assert.equal((await fetch(`${hub.url}/api/media/list?project=${encodeURIComponent('~/Movies')}`)).status, 404)
})

test('only the page area scrolls, never the bottom bar', { skip, timeout: 60000 }, async () => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  fs.rmSync(WORKS_DIR, { recursive: true, force: true })
  fs.mkdirSync(WORKS_DIR, { recursive: true })
  const first = path.join(WORKS_DIR, 'tale-1.mp4')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:duration=1', '-pix_fmt', 'yuv420p', first])
  for (let number = 2; number <= 12; number++) fs.copyFileSync(first, path.join(WORKS_DIR, `tale-${number}.mp4`))
  const [hub, browser] = await Promise.all([startAion(), open.find(({ run }) => run) || startBrowser()])
  open.push(hub)
  if (!open.includes(browser)) open.push(browser)
  const { run, go, resize } = browser
  for (const [width, height] of [[1200, 800], [390, 800]]) {
    await resize(width, height)
    await go(`${hub.url}/?width=${width}#/studio`)
    await until(() => run('return document.querySelectorAll(".work").length === 12'), 'the works')
    await run('const main = document.querySelector("#main"); main.scrollTop = main.scrollHeight; window.scrollTo(0, 9999); [...document.querySelectorAll(".work-face")].at(-1).click()')
    await until(() => run('return document.querySelector(".work-player video")?.duration > 0'), 'the player')
    const seen = await run(`
      const main = document.querySelector('#main')
      const page = document.documentElement
      const player = document.querySelector('.work-player').getBoundingClientRect()
      return {
        pageScrolls: page.scrollHeight > page.clientHeight,
        areaScrolls: main.scrollHeight > main.clientHeight,
        gap: Math.round(document.querySelector('.tb-pill').getBoundingClientRect().top - main.getBoundingClientRect().bottom),
        playerInView: player.top >= 0 && player.bottom <= main.getBoundingClientRect().bottom
      }`)
    assert.deepEqual(seen, { pageScrolls: false, areaScrolls: true, gap: 0, playerInView: true }, `${width} wide`)
  }
})
