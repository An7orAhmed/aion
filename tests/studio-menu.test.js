import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, beforeEach } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { placeOf } = await import('../core/output.js')
const WORKS_DIR = placeOf('studio')
const { TRASH_DIR } = await import('../core/trash.js')
const [DRAFTS_DIR, PARTS_DIR] = [placeOf('drafts'), placeOf('parts')]
const { rememberParts, whileMaking } = await import('../apps/studio/server/clean.js')
const { tools } = await import('../apps/studio/server/index.js')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

const work = (name, size = 10) => fs.writeFileSync(path.join(WORKS_DIR, name), 'x'.repeat(size))
const part = name => path.join(PARTS_DIR, name)

beforeEach(() => {
  for (const dir of [WORKS_DIR, PARTS_DIR, DRAFTS_DIR]) {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
  }
})

test('only the made video, its picture and its credit stay', async () => {
  for (const name of ['tale.mp4', 'tale.jpg', 'tale.mp4.credit.json', 'tale.m4a', 'tale.json', 'tale-2.mp4', 'tale-2.m4a']) work(name)
  for (const name of ['own.mp4', 'shared.mp4', 'other.mp4']) fs.writeFileSync(part(name), 'y'.repeat(100))
  fs.writeFileSync(path.join(DRAFTS_DIR, 'tale.jpg'), 'z'.repeat(5))
  await rememberParts('tale', [part('own.mp4'), part('shared.mp4'), inHome('own-music.mp3')])
  await rememberParts('tale-2', [part('shared.mp4'), part('other.mp4')])
  const before = fs.readdirSync(WORKS_DIR).sort()
  const look = await tools.clean({ name: 'tale', look: true })
  assert.deepEqual(look.sources.sort(), ['tale.json', 'tale.m4a'])
  assert.equal(look.bytes, 20 + 100 + 5 + fs.statSync(part('tale.json')).size)
  assert.deepEqual(fs.readdirSync(WORKS_DIR).sort(), before, 'a look changes nothing')
  await tools.clean({ name: 'tale' })
  assert.deepEqual(fs.readdirSync(WORKS_DIR).sort(), ['tale-2.m4a', 'tale-2.mp4', 'tale.jpg', 'tale.mp4', 'tale.mp4.credit.json'])
  assert.deepEqual(fs.readdirSync(PARTS_DIR).sort(), ['other.mp4', 'shared.mp4', 'tale-2.json'])
  assert.deepEqual(fs.readdirSync(DRAFTS_DIR), [])
  assert.equal(fs.readdirSync(TRASH_DIR).length, 1)
  assert.equal((await tools.clean({ name: 'tale', look: true })).bytes, 0)
})

test('a voice alone, a wrong name and a video in work are refused', async () => {
  work('voice.m4a')
  work('tale.mp4')
  for (const name of ['voice', '../tale', 'none']) await assert.rejects(tools.clean({ name }), /No video/)
  await whileMaking(['tale'], () => assert.rejects(tools.clean({ name: 'tale' }), /being made/))
  assert.equal((await tools.clean({ name: 'tale', look: true })).bytes, 0)
  assert.deepEqual(fs.readdirSync(WORKS_DIR).sort(), ['tale.mp4', 'voice.m4a'])
})

test('a made film remembers its parts', { skip, timeout: 120000 }, async () => {
  const out = path.join(WORKS_DIR, 'short.mp4')
  await tools.film({ film: { colors: { bg: '#101820', accent: '#ffb000' }, music: 'tech', scenes: [{ beats: 2, back: '#ffffff' }] }, out, size: '640x360', draft: false })
  assert.ok(fs.readdirSync(PARTS_DIR).length >= 3)
  await tools.clean({ name: 'short' })
  assert.deepEqual(fs.readdirSync(PARTS_DIR), [])
  assert.ok(fs.statSync(out).size > 0)
})

test('the right click menu works on a card', { skip, timeout: 60000 }, async () => {
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  const [bin, called] = [inHome('fake'), inHome('called.txt')]
  fs.mkdirSync(bin, { recursive: true })
  fs.writeFileSync(path.join(bin, 'open'), `#!/bin/sh\necho "open $*" >> "${called}"\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(bin, 'osascript'), `#!/bin/sh\ncase "$*" in *readObjects*) echo '{"change":1,"paths":[]}';; *) for last; do :; done; echo "copy $last" >> "${called}"; echo 2;; esac\n`, { mode: 0o755 })
  const oldPath = process.env.PATH
  process.env.PATH = `${bin}:${oldPath}`
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  process.env.PATH = oldPath
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:duration=1', '-pix_fmt', 'yuv420p', path.join(WORKS_DIR, 'my tale.mp4')])
  work('my tale.m4a', 2048)
  work('voice.m4a')
  const { run, go } = browser
  const film = fs.realpathSync(path.join(WORKS_DIR, 'my tale.mp4'))
  const log = () => fs.existsSync(called) ? fs.readFileSync(called, 'utf8') : ''
  const labels = name => run(`
    const card = document.querySelector('.work[data-name="${name}"]')
    const { left, top } = card.getBoundingClientRect()
    card.querySelector('.work-face').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left + 40, clientY: top + 40 }))
    return [...document.querySelectorAll('.pop-menu .ctx-item')].map(el => el.textContent)`)
  const pick = async (name, label) => {
    assert.ok((await labels(name)).includes(label), label)
    await run(`[...document.querySelectorAll('.pop-menu .ctx-item')].find(el => el.textContent === ${JSON.stringify(label)}).click()`)
  }
  await go(`${hub.url}/#/studio`)
  await until(() => run('return document.querySelectorAll(".studio-chip[data-kind]").length === 2 && Boolean(document.querySelector(".work"))'), 'the works')
  await run('Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async text => { window.copied = text } } })')
  await run('document.querySelector(".studio-chip[data-kind=audio]").click()')
  const voiceLabels = await labels('voice')
  assert.ok(voiceLabels.includes('Copy voice') && !voiceLabels.includes('Clear resources') && !voiceLabels.includes('Copy thumbnail'))
  await run('document.querySelector(".studio-chip[data-kind=full]").click()')
  const all = await labels('my tale')
  assert.equal(all.length, 9)
  assert.ok(all.includes('Copy thumbnail'))
  await run(`
    window.copiedThumb = null
    window.ClipboardItem = class { constructor(items) { this.items = items } }
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async text => { window.copied = text },
        write: async items => { window.copiedThumb = await items[0].items['image/png'] }
      }
    })
  `)
  await pick('my tale', 'Copy thumbnail')
  await until(() => run('return window.copiedThumb?.type === "image/png" && window.copiedThumb.size > 100'), 'the copied thumbnail')
  if (process.platform === 'darwin') {
    await pick('my tale', 'Show in Finder')
    await until(() => log().includes(`open -R ${film}\n`), 'Finder')
    await pick('my tale', 'Open in player')
    await until(() => log().includes(`open ${film}\n`), 'the player')
    await pick('my tale', 'Copy video')
    await until(() => log().includes(`copy ${film}\n`), 'the copied file')
  }
  await pick('my tale', 'Copy path')
  await until(() => run('return window.copied === "~/Public/AION/Studio/my tale.mp4"'), 'the path')
  assert.equal(await run('return Boolean(document.querySelector(\'.work[data-name="my tale"] .work-cache\'))'), true, 'cache indicator shows before clear')
  await run('document.querySelector(\'.work[data-name="my tale"] .work-cache\').click()')
  await until(() => run('return document.querySelector(".modal #ok")?.textContent === "Clear"'), 'the question')
  assert.ok(fs.existsSync(path.join(WORKS_DIR, 'my tale.m4a')), 'it asks first')
  await run('document.querySelector(".modal #ok").click()')
  await until(() => !fs.existsSync(path.join(WORKS_DIR, 'my tale.m4a')), 'the clearing')
  await until(() => run('return !document.querySelector(\'.work[data-name="my tale"] .work-cache\')'), 'cache indicator hides after clear')
  assert.ok(fs.existsSync(film))
  await pick('my tale', 'Play')
  await until(() => run('return document.querySelector(".work-player video")?.duration > 0'), 'the player')
  const show = body => fetch(`${hub.url}/api/fs/show`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1' }, body: JSON.stringify({ project: '~/Public/AION/Studio', ...body }) }).then(({ status }) => status)
  assert.equal(await show({ path: '../../called.txt', how: 'reveal' }), 400)
  assert.equal(await show({ path: 'none.mp4', how: 'open' }), 404)
  assert.equal(await show({ path: 'my tale.mp4', how: 'run' }), 400)
  work('bad.command')
  assert.equal(await show({ path: 'bad.command', how: 'open' }), 400)
})
