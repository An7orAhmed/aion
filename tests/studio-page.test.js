import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { listWorks, markUploaded, newPlace } = await import('../apps/studio/server/library.js')
const { hasMeta, metaFileOf, parseMeta } = await import('../apps/share/shared/meta.js')
const { placeOf } = await import('../core/output.js')
const WORKS_DIR = placeOf('studio')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

test('video metadata text is parsed cleanly', () => {
  const sample = [
    'TITLE',
    '৮০% এর পর চার্জ ধীর কেন? <b>Test</b>',
    '',
    'DESCRIPTION',
    'First line of hook.',
    '',
    'অধ্যায়সমূহ:',
    '0:00 Intro',
    '0:14 Main idea',
    '',
    'Sources: https://example.com/test.',
    '#AI #বাংলা',
    '',
    'TAGS',
    'AI বাংলা, battery, Battery, #fast charging'
  ].join('\r\n')
  assert.deepEqual(parseMeta(sample), {
    title: '৮০% এর পর চার্জ ধীর কেন? <b>Test</b>',
    description: 'First line of hook.\n\nঅধ্যায়সমূহ:\n0:00 Intro\n0:14 Main idea\n\nSources: https://example.com/test.\n#AI #বাংলা',
    tags: ['AI বাংলা', 'battery', 'fast charging'],
    hashtags: []
  })
  assert.deepEqual(parseMeta('TITLE: Quick clip\n## DESCRIPTION:\nShort note\n**HASHTAGS**\n#one #two'), {
    title: 'Quick clip',
    description: 'Short note',
    tags: [],
    hashtags: ['#one', '#two']
  })
  assert.deepEqual(parseMeta('Plain text only'), { title: '', description: 'Plain text only', tags: [], hashtags: [] })
  assert.equal(hasMeta(parseMeta('   ')), false)
  assert.equal(metaFileOf({ video: { name: 'clip/clip.mp4' }, files: ['clip/clip.mp4', 'clip/script.txt'] }), null)
  assert.equal(metaFileOf({ video: { name: 'clip/clip.mp4' }, files: ['clip/clip.mp4', 'clip/script.txt', 'clip/clip.txt'] }), 'clip/clip.txt')
})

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

test('the uploaded mark belongs to one video file', async () => {
  fs.mkdirSync(path.join(WORKS_DIR, 'tale'), { recursive: true })
  const file = path.join(WORKS_DIR, 'tale/tale.mp4')
  fs.writeFileSync(file, 'film')
  fs.writeFileSync(path.join(WORKS_DIR, 'talk.m4a'), 'voice')
  const isUploaded = async () => Boolean((await listWorks()).works.find(({ name }) => name === 'tale').isUploaded)
  assert.equal(await isUploaded(), false)
  await Promise.all([markUploaded({ name: 'tale', isUploaded: true }), assert.rejects(markUploaded({ name: 'talk', isUploaded: true }), /No video/), assert.rejects(markUploaded({ name: '../tale', isUploaded: true }), /No video/)])
  assert.equal(await isUploaded(), true)
  const later = new Date(Date.now() + 5000)
  fs.utimesSync(file, later, later)
  assert.equal(await isUploaded(), false, 'a new video of the same name is not uploaded')
  await markUploaded({ name: 'tale', isUploaded: true })
  assert.equal(await isUploaded(), true)
  await markUploaded({ name: 'tale', isUploaded: false })
  assert.equal(await isUploaded(), false)
  const marks = inHome('.aion/uploaded.json')
  fs.writeFileSync(marks, '{broken')
  assert.equal(await isUploaded(), false)
  await assert.rejects(markUploaded({ name: 'tale', isUploaded: true }))
  assert.equal(fs.readFileSync(marks, 'utf8'), '{broken', 'a damaged file is not overwritten')
  fs.rmSync(marks)
})

test('wide and tall videos have their own tabs', { skip, timeout: 60000 }, async () => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  fs.rmSync(WORKS_DIR, { recursive: true, force: true })
  const film = (name, size) => {
    fs.mkdirSync(path.join(WORKS_DIR, name), { recursive: true })
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:duration=1`, '-pix_fmt', 'yuv420p', path.join(WORKS_DIR, name, `${name}.mp4`)])
  }
  const picture = (name, file, size) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=0x1e293b:s=${size}:d=1`, '-frames:v', '1', path.join(WORKS_DIR, name, file)])
  film('wide', '320x180')
  film('square', '180x180')
  film('reel', '180x320')
  film('plain-reel', '180x320')
  film('turned-source', '320x180')
  fs.mkdirSync(path.join(WORKS_DIR, 'turned'))
  execFileSync('ffmpeg', ['-v', 'error', '-display_rotation', '90', '-i', path.join(WORKS_DIR, 'turned-source/turned-source.mp4'), '-c', 'copy', path.join(WORKS_DIR, 'turned/turned.mp4')])
  fs.rmSync(path.join(WORKS_DIR, 'turned-source'), { recursive: true })
  picture('reel', 'reel.png', '320x180')
  picture('reel', 'reel-9x16.jpg', '180x320')
  picture('plain-reel', 'plain-reel.png', '320x180')
  fs.mkdirSync(path.join(WORKS_DIR, 'broken'))
  fs.writeFileSync(path.join(WORKS_DIR, 'broken/broken.mp4'), 'no film')
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1', path.join(WORKS_DIR, 'talk.m4a')])
  const tallNames = async () => (await listWorks()).works.filter(work => work.isTall).map(({ name }) => name).sort()
  assert.deepEqual(await tallNames(), ['plain-reel', 'reel', 'turned'])
  film('square', '180x322')
  assert.deepEqual(await tallNames(), ['plain-reel', 'reel', 'square', 'turned'], 'a new file of the same name is measured again')
  film('square', '180x180')
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const { run, go, resize } = browser
  const names = () => run('return [...document.querySelectorAll(".work")].map(el => el.dataset.name).sort()')
  const tabs = () => run('return [...document.querySelectorAll(".studio-chip[data-kind]")].map(el => `${el.firstChild.textContent} ${el.querySelector("small").textContent}`.trim())')
  const tab = kind => run(`document.querySelector('.studio-chip[data-kind="${kind}"]').click()`)
  const ratio = name => run(`const { width, height } = document.querySelector('.work[data-name="${name}"] .work-face').getBoundingClientRect(); return Math.round(width / height * 100)`)
  for (const [width, height] of [[1200, 800], [390, 800]]) {
    await resize(width, height)
    await go(`${hub.url}/?width=${width}#/studio`)
    await until(async () => (await names()).length === 3, 'the first tab')
    assert.deepEqual(await tabs(), ['Videos 3', 'Shorts & Reels 3', 'Audio 1'])
    assert.deepEqual(await names(), ['broken', 'square', 'wide'])
    assert.equal(await ratio('wide'), 178)
    await tab('tall')
    assert.deepEqual(await names(), ['plain-reel', 'reel', 'turned'])
    assert.equal(await ratio('reel'), 56)
    assert.equal(await run('const main = document.querySelector("#main"); return main.scrollWidth <= main.clientWidth'), true, 'no side scroll')
  }
  const source = name => run(`return document.querySelector('.work[data-name="${name}"] img').getAttribute('src')`)
  assert.ok((await source('reel')).includes('reel-9x16.jpg'), 'the tall thumbnail')
  assert.ok((await source('plain-reel')).includes('plain-reel.mp4'), 'a picture of the video, not a cut wide thumbnail')
  await run("const box = document.querySelector('#q'); box.value = 'wide'; box.dispatchEvent(new Event('input', { bubbles: true }))")
  await until(async () => (await tabs()).join() === 'Videos 1,Shorts & Reels,Audio', 'the tabs say where the search finds something')
})

test('a long list loads while it scrolls and keeps its place', { skip, timeout: 60000 }, async () => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  fs.rmSync(WORKS_DIR, { recursive: true, force: true })
  fs.mkdirSync(WORKS_DIR, { recursive: true })
  const [wide, tall] = ['film-1.mp4', 'reel-1.mp4'].map(name => path.join(WORKS_DIR, name))
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:duration=1', '-pix_fmt', 'yuv420p', wide])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=180x320:duration=1', '-pix_fmt', 'yuv420p', tall])
  for (let number = 2; number <= 100; number++) fs.copyFileSync(wide, path.join(WORKS_DIR, `film-${number}.mp4`))
  for (let number = 2; number <= 5; number++) fs.copyFileSync(tall, path.join(WORKS_DIR, `reel-${number}.mp4`))
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const { run, go } = browser
  const count = () => run('return document.querySelectorAll(".work").length')
  const toEnd = () => run('const main = document.querySelector("#main"); main.scrollTop = main.scrollHeight')
  await go(`${hub.url}/#/studio`)
  await until(count, 'the works')
  await new Promise(resolve => setTimeout(resolve, 500))
  const first = await count()
  assert.ok(first >= 24 && first < 100, `${first} at the start`)
  await toEnd()
  await until(async () => await count() > first, 'more cards')
  await run('document.querySelector(".studio-chip[data-kind=tall]").click()')
  assert.deepEqual([await count(), await run('return document.querySelector("#main").scrollTop')], [5, 0], 'shorts are one press away')
  await run('document.querySelector(".studio-chip[data-kind=full]").click()')
  await until(async () => {
    await toEnd()
    return await count() === 100
  }, 'all cards')
  assert.equal(await run('return new Set([...document.querySelectorAll(".work")].map(el => el.dataset.name)).size'), 100, 'no card twice')
  await toEnd()
  const before = await run('return document.querySelector("#main").scrollTop')
  await run('[...document.querySelectorAll(".work-face")].at(-1).click()')
  await until(() => run('return Boolean(document.querySelector(".work-player"))'), 'the player')
  assert.ok(await count() < 100, 'the list beside the player loads in parts too')
  await run('location.hash = "#/studio"')
  await until(() => run('return !document.querySelector(".work-player") && Boolean(document.querySelector(".work"))'), 'the list again')
  assert.deepEqual([await count(), await run('return document.querySelector("#main").scrollTop')], [100, before], 'the same place as before')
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
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x1e293b:s=320x180:d=1', '-frames:v', '1', path.join(WORKS_DIR, 'my-tale/my-tale.png')])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=3', path.join(WORKS_DIR, 'my-tale/my-tale.m4a')])
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', path.join(WORKS_DIR, 'only voice #1.m4a')])
  fs.writeFileSync(path.join(WORKS_DIR, 'my-tale/my-tale.json'), JSON.stringify({ seconds: 3, lines: [{ text: 'Hello <b>there</b>', start: 0, end: 1 }, { text: 'Second line', start: 2, end: 3 }] }))
  fs.writeFileSync(path.join(WORKS_DIR, 'my-tale/script.txt'), 'TITLE\nWrong script title\n')
  fs.writeFileSync(path.join(WORKS_DIR, 'my-tale/my-tale.txt'), [
    'TITLE',
    'আমার <b>ভিডিও</b> শিরোনাম',
    '',
    'DESCRIPTION',
    'First hook line for the viewer.',
    'Second line with https://example.com/ref.',
    'Chapters:',
    '0:00 Start',
    '0:02 Second part',
    'Extra line to make this description long enough to collapse cleanly on the watch page.',
    '#AI #বাংলা',
    '',
    'TAGS',
    'AI বাংলা, <b>safe</b>, studio test'
  ].join('\n'))
  await run('document.querySelector("[data-act=refresh]").click()')
  const names = () => run('return [...document.querySelectorAll(".work")].map(el => el.dataset.name).sort()')
  const tab = kind => run(`document.querySelector('[data-act=workKind][data-kind="${kind}"]').click()`)
  await until(async () => (await names()).join() === 'my-tale', 'the video')
  await tab('audio')
  assert.deepEqual(await names(), ['only voice #1'])
  await until(() => run('return document.querySelector(".work-time:not([hidden])")?.textContent === "0:02"'), 'the length of the voice')
  assert.deepEqual(await run('return [document.querySelectorAll(".work-cache").length, document.querySelectorAll("[data-act=workUploaded]").length]'), [0, 0], 'a voice has no cache indicator and no mark')
  await tab('full')
  assert.equal(await run('return document.querySelector(\'.work[data-name="my-tale"] .work-about b\').textContent'), 'আমার <b>ভিডিও</b> শিরোনাম')
  await until(() => run('return document.querySelector(".work img")?.naturalWidth > 0'), 'the thumbnail')
  assert.ok((await run('return document.querySelector(\'.work[data-name="my-tale"] img\').getAttribute("src")')).includes('my-tale.png'), 'card uses the custom thumbnail')
  await until(() => run('return document.querySelector(".work-time:not([hidden])")?.textContent === "0:03"'), 'the length')
  const flags = () => run('return [...document.querySelectorAll("[data-act=workUploaded]")].map(el => `${el.dataset.name} ${el.getAttribute("aria-pressed")}`)')
  assert.deepEqual(await flags(), ['my-tale false'], 'only videos have the mark')
  assert.equal(await run('return document.querySelector(\'.work[data-name="my-tale"] .work-flag\').textContent.trim()'), '', 'card uploaded badge is icon only')
  assert.equal(await run('return Boolean(document.querySelector(\'.work[data-name="my-tale"] .work-cache\'))'), true, 'video with sources shows cache indicator')
  const dragData = await run(`
    const face = document.querySelector('.work[data-name="my-tale"] .work-face')
    const data = {}
    const dt = { setData: (k, v) => { data[k] = v }, setDragImage: () => {} }
    const ev = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'dataTransfer', { value: dt })
    face.dispatchEvent(ev)
    return { draggable: face.draggable, imgDraggable: face.querySelector('img')?.draggable, downloadUrl: data.DownloadURL || '', uriList: data['text/uri-list'] || '' }
  `)
  assert.equal(dragData.draggable, true)
  assert.equal(dragData.imgDraggable, false)
  assert.ok(dragData.downloadUrl.startsWith('video/mp4:my-tale.mp4:http://'), dragData.downloadUrl)
  assert.ok(dragData.downloadUrl.includes('&dl=1'))
  const nativeDrag = await run(`
    let got = null
    window.__aionDragFile = async (file, cover) => { got = { file, cover } }
    const face = document.querySelector('.work[data-name="my-tale"] .work-face')
    const ev = new Event('dragstart', { bubbles: true, cancelable: true })
    Object.defineProperty(ev, 'dataTransfer', { value: { setData: () => {}, setDragImage: () => {} } })
    face.dispatchEvent(ev)
    delete window.__aionDragFile
    return { prevented: ev.defaultPrevented, got }
  `)
  assert.deepEqual(nativeDrag, { prevented: true, got: { file: '~/Public/AION/Studio/my-tale/my-tale.mp4', cover: '~/Public/AION/Studio/my-tale/my-tale.png' } })
  await run('document.querySelector("[data-act=workUploaded]").click()')
  await until(async () => (await flags())[0] === 'my-tale true', 'the mark')
  assert.equal(await run('return Boolean(document.querySelector(".modal"))'), false, 'marking does not ask')
  if (process.env.SHOT) fs.writeFileSync(path.join(process.env.SHOT, 'cards.png'), await browser.shot())
  await run('document.querySelector("[data-act=refresh]").click()')
  await until(async () => (await flags())[0] === 'my-tale true', 'the kept mark')
  const search = text => run(`const box = document.querySelector('#q'); box.value = ${JSON.stringify(text)}; box.dispatchEvent(new Event('input', { bubbles: true }))`)
  await search('শিরোনাম')
  await until(async () => (await names()).join() === 'my-tale', 'the search by generated title')
  await tab('audio')
  await search('ONLY')
  await until(async () => (await names()).join() === 'only voice #1', 'the search')
  await search('nothing like this')
  await until(() => run('return document.querySelector(".works .empty")?.textContent === "Nothing found"'), 'the empty search')
  await search('')
  await until(async () => (await names()).join() === 'only voice #1', 'all voices again')
  await run('location.hash = "#/studio/~voices"')
  await until(() => run('return document.querySelector(".studio-chip.on")?.textContent === "Voices"'), 'the voices')
  await tab('full')
  await until(async () => (await names()).join() === 'my-tale', 'the way back from the voices')
  await run('document.querySelector(\'.work[data-name="my-tale"] .work-face\').dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }))')
  await until(() => run('const film = document.querySelector(".work-face video"); return film?.muted && film.currentTime > 0'), 'the silent preview')
  await run('document.querySelector(".works").dispatchEvent(new PointerEvent("pointerleave"))')
  assert.equal(await run('return document.querySelectorAll(".work-face video").length'), 0)
  const length = tag => run(`return document.querySelector(".work-player ${tag}")?.duration`)
  await run('document.querySelector(\'.work[data-name="my-tale"] a\').click()')
  await until(async () => Math.abs(await length('video') - 3) < 0.2, 'the video')
  assert.ok((await run('return document.querySelector(".work-player video").getAttribute("poster")')).includes('my-tale.png'), 'player uses the custom thumbnail as poster')
  assert.deepEqual(await names(), ['only voice #1'], 'the open video is not in the list beside it')
  await until(() => run('return document.querySelectorAll(".work-line").length === 2'), 'the script')
  await until(() => run('return !document.querySelector(".work-meta")?.hidden && document.querySelectorAll(".work-tag").length === 3'), 'the video details')
  assert.equal(await run('return Boolean(document.querySelector(\'.work-meta-head [data-copy="thumbnail"]\'))'), true, 'watch page has copy thumbnail button')
  assert.equal(await run('return Boolean(document.querySelector(\'.watch-acts .work-cache-btn\'))'), true, 'watch page shows cache resource indicator')
  assert.equal(await run('return document.querySelector(".work-player h2").textContent'), 'আমার <b>ভিডিও</b> শিরোনাম')
  assert.equal(await run('return document.querySelector(".work-player h2 b")'), null, 'title is escaped')
  assert.deepEqual(await run('return [...document.querySelectorAll(".work-tag")].map(el => el.textContent)'), ['AI বাংলা', '<b>safe</b>', 'studio test'])
  assert.equal(await run('return document.querySelector(".work-link")?.getAttribute("href")'), 'https://example.com/ref')
  assert.equal(await run('return document.querySelector(".work-desc").classList.contains("collapsed")'), true)
  await run('document.querySelector(".work-toggle").click()')
  assert.equal(await run('return document.querySelector(".work-desc").classList.contains("collapsed")'), false)
  if (process.env.SHOT) fs.writeFileSync(path.join(process.env.SHOT, 'watch.png'), await browser.shot())
  await run('document.querySelector(".work-player video").pause(); [...document.querySelectorAll(".work-ts")].find(el => el.textContent === "0:02").click()')
  await until(() => run('return document.querySelector(".work-player video").currentTime >= 2'), 'the chapter jump')
  await run('document.querySelector(".work-player video").currentTime = 0')
  await run('window.film = document.querySelector(".work-player video"); document.querySelector(".watch-acts [data-act=workUploaded]").click()')
  const question = () => run('return document.querySelector(".modal h2")?.textContent || ""')
  await until(async () => await question() === 'Remove uploaded mark?', 'the question before the mark goes')
  await until(() => run('return document.querySelector(".modal").getAnimations().every(({ playState }) => playState === "finished") && getComputedStyle(document.querySelector(".modal")).opacity === "1"'), 'the visible question')
  if (process.env.SHOT) fs.writeFileSync(path.join(process.env.SHOT, 'unmark.png'), await browser.shot())
  await run('document.querySelector(".modal [data-act=close]").click()')
  await until(async () => !await question(), 'the closed question')
  const savedMarks = () => Object.keys(JSON.parse(fs.readFileSync(inHome('.aion/uploaded.json'), 'utf8')))
  assert.deepEqual([await flags(), savedMarks()], [['my-tale true'], ['my-tale']], 'a no keeps the mark')
  await run('document.querySelector(".watch-acts [data-act=workUploaded]").click()')
  await until(question, 'the question again')
  await run('document.querySelector(".modal #ok").click()')
  await until(async () => (await flags())[0] === 'my-tale false', 'the mark is off')
  assert.equal(await run('return window.film.isConnected'), true, 'the video plays on')
  assert.equal(await run('return document.querySelector(".work-line span").textContent'), 'Hello <b>there</b>')
  await run('document.querySelector(".work-player video").pause(); document.querySelectorAll(".work-line")[1].click()')
  await until(() => run('return document.querySelector(".work-player video").currentTime >= 2 && document.querySelectorAll(".work-line")[1].classList.contains("on")'), 'the jump')
  await run('document.querySelector(\'.work[data-name="only voice #1"] a\').click()')
  await until(async () => Math.abs(await length('audio') - 2) < 0.2, 'the voice')
  assert.equal(await run('return document.querySelector(".work-meta").hidden'), true, 'works without metadata hide the details box')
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
