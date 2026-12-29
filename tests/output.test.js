import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after, beforeEach } from 'node:test'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { currentPlace, moveOutput, outputRoot, outputState, placeOf, prepareOutput, tempDir } = await import('../core/output.js')
const { listWorks } = await import('../apps/studio/server/library.js')
const { getSettings, setSettings } = await import('../core/settings.js')
const { backup, restoreBackup, BACKUP_DIR } = await import('../core/files.js')
const { checkTool, toolInfo } = await import('../core/tools.js')
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

const write = (file, text = 'x') => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}
const has = name => fs.existsSync(inHome(name))

beforeEach(() => {
  for (const name of ['Public', 'Movies', '.aion', 'Big', 'MyWork']) fs.rmSync(inHome(name), { recursive: true, force: true })
  fs.mkdirSync(inHome('Big'))
})

test('old places move into one private folder', async () => {
  for (const name of ['Movies/AION/tale.mp4', 'Movies/AION/music/a.mp3', 'Movies/other.mp4', '.aion/notes/n.md', '.aion/presenter/p.json', '.aion/cache/video/v.mp4', '.aion/cache/drafts/d.jpg', '.aion/cache/board/b.jpg', '.aion/cache/sounds/s.json']) write(inHome(name))
  write(inHome('Public/AION/Studio/music/a.mp3'), 'new')
  fs.chmodSync(inHome('Public/AION'), 0o755)
  await prepareOutput()
  for (const name of ['Studio/tale/tale.mp4', 'Notes/n.md', 'Presenter/p.json', 'Cache/Video/v.mp4', 'Drafts/d.jpg', 'Cache/Board/b.jpg']) assert.ok(has(`Public/AION/${name}`), name)
  assert.equal(fs.readFileSync(inHome('Public/AION/Studio/music/a.mp3'), 'utf8'), 'new', 'nothing is written over')
  assert.ok(has('Movies/AION/music/a.mp3') && has('Movies/other.mp4') && has('.aion/cache/sounds/s.json'))
  assert.ok(!has('.aion/notes') && !has('.aion/presenter'))
  fs.rmSync(inHome('Public'), { recursive: true })
  await prepareOutput()
  assert.equal(fs.statSync(outputRoot()).mode & 0o777, 0o700)
})

test('a new place takes the files and old paths still work', async () => {
  write(path.join(placeOf('studio'), 'tale.mp4'))
  write(path.join(placeOf('notes'), 'n.md'))
  write(path.join(outputRoot(), 'my own.txt'))
  const before = path.join(placeOf('studio'), 'tale.mp4')
  const { dir } = await moveOutput(inHome('Big'))
  assert.equal(dir, '~/Big/AION')
  assert.equal(placeOf('studio'), inHome('Big/AION/Studio'))
  assert.ok(has('Big/AION/Studio/tale.mp4') && has('Big/AION/Notes/n.md') && has('Public/AION/my own.txt'))
  assert.equal(currentPlace(before), inHome('Big/AION/Studio/tale.mp4'))
  assert.equal(currentPlace(inHome('Movies/AION/tale.mp4')), inHome('Big/AION/Studio/tale.mp4'))
  assert.equal(currentPlace(inHome('Movies/other.mp4')), inHome('Movies/other.mp4'))
  await setSettings({ liveMinutes: 5 })
  assert.equal((await getSettings()).outputDir, '~/Big/AION', 'other settings keep it')
  fs.rmSync(inHome('Public/AION/my own.txt'))
  assert.equal((await moveOutput('')).isDefault, true)
  assert.ok(fs.existsSync(before) && !has('Big/AION'))
  assert.equal(currentPlace(before), before)
})

test('bad places are refused and nothing moves', async () => {
  fs.mkdirSync(inHome('.aion'))
  const file = path.join(placeOf('studio'), 'tale.mp4')
  write(file)
  for (const [place, problem] of [['Big', /full folder/], [inHome('none'), /No folder/], [inHome('.aion'), /hidden/], [placeOf('studio'), /outside/]]) await assert.rejects(moveOutput(place), problem, place)
  write(inHome('MyWork/AION/package.json'), '{}')
  await assert.rejects(moveOutput(inHome('MyWork')), /other files/)
  write(inHome('Big/AION/Studio/tale.mp4'), 'theirs')
  await assert.rejects(moveOutput(inHome('Big')), /Already there/)
  fs.rmSync(inHome('Big/AION'), { recursive: true })
  fs.chmodSync(inHome('Big'), 0o500)
  await assert.rejects(moveOutput(inHome('Big')), /cannot write/)
  fs.chmodSync(inHome('Big'), 0o700)
  assert.ok(fs.existsSync(file))
  assert.equal(outputState().isDefault, true)
})

test('a move that fails half way goes back', async () => {
  write(path.join(placeOf('studio'), 'tale.mp4'))
  write(path.join(placeOf('temp'), 'x.txt'))
  write(inHome('.aion/settings.json'), '{}')
  fs.chmodSync(inHome('.aion'), 0o500)
  await assert.rejects(moveOutput(inHome('Big')))
  fs.chmodSync(inHome('.aion'), 0o700)
  assert.ok(has('Public/AION/Studio/tale.mp4') && has('Public/AION/Temp/x.txt'))
  assert.equal(outputState().isDefault, true)
})

test('temp work is in the folder and old leftovers go', async () => {
  const [old, fresh] = [await tempDir('video'), await tempDir('video')]
  assert.equal(path.dirname(fresh), placeOf('temp'))
  write(path.join(placeOf('temp'), 'mine.txt'))
  const past = new Date(Date.now() - 2 * 24 * 3600 * 1000)
  fs.utimesSync(old, past, past)
  fs.utimesSync(path.join(placeOf('temp'), 'mine.txt'), past, past)
  await prepareOutput()
  assert.deepEqual(fs.readdirSync(placeOf('temp')).sort(), [path.basename(fresh), 'mine.txt'].sort())
})

test('every video has its own folder', async () => {
  const studio = placeOf('studio')
  for (const name of ['tale.mp4', 'tale.m4a', 'tale.mp4.credit.json', 'alone.txt']) write(path.join(studio, name))
  await prepareOutput()
  assert.deepEqual(fs.readdirSync(studio).sort(), ['alone.txt', 'tale'])
  assert.equal(fs.readdirSync(path.join(studio, 'tale')).length, 3)
  assert.equal(currentPlace(path.join(studio, 'tale.mp4')), path.join(studio, 'tale', 'tale.mp4'))
  assert.equal(currentPlace(path.join(studio, 'new.mp4')), path.join(studio, 'new', 'new.mp4'))
  write(path.join(studio, 'tale', 'music.mp3'))
  write(path.join(studio, 'tale', 'shot.mp4'))
  write(path.join(studio, 'loose.m4a'))
  const { works } = await listWorks()
  assert.deepEqual(works.map(({ name }) => name).sort(), ['loose', 'tale'])
  const tale = works.find(({ name }) => name === 'tale')
  assert.deepEqual([tale.video.name, tale.audio.name], ['tale/tale.mp4', 'tale/tale.m4a'])
})

test('tools name the place of now', async () => {
  await moveOutput(inHome('Big'))
  write(inHome('.aion/settings.json'), JSON.stringify({ ...await getSettings(), studioEnabled: true }))
  assert.match((await toolInfo('studio.voice')).example, /~\/Big\/AION\/Studio\/story\/story\.m4a/)
  assert.equal((await checkTool('video.info', { file: '~/Movies/AION/tale.mp4' })).file, inHome('Big/AION/Studio/tale/tale.mp4'))
})

test('a backup of a file outside home stays in the backups', async () => {
  const dir = fs.mkdtempSync(path.join(path.dirname(process.env.HOME), 'aion-outside-'))
  try {
    const file = path.join(dir, 'a.txt')
    write(file, 'one')
    const kept = await backup(file)
    assert.ok(kept.startsWith(BACKUP_DIR + path.sep))
    write(file, 'two')
    await restoreBackup(path.relative(BACKUP_DIR, kept))
    assert.equal(fs.readFileSync(file, 'utf8'), 'one')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the settings page shows and moves it', { skip: NO_BROWSER, timeout: 60000 }, async () => {
  write(path.join(placeOf('notes'), 'n.md'), '# Hi')
  const [hub, browser] = await Promise.all([startAion(), startBrowser()])
  open.push(hub, browser)
  const { run, go } = browser
  await go(`${hub.url}/#/settings/general`)
  const shown = () => run('return document.querySelector("#outputset .set-label")?.textContent')
  await until(async () => await shown() === '~/Public/AION', 'the folder')
  await run(`const real = window.fetch; window.fetch = (url, options) => String(url).includes('/api/pick-folder') ? Promise.resolve(new Response(JSON.stringify({ path: ${JSON.stringify(inHome('Big'))}, short: '~/Big' }), { headers: { 'content-type': 'application/json' } })) : real(url, options)`)
  await run('document.querySelector("[data-act=outputPick]").click()')
  await until(() => run('return [...document.querySelectorAll("button")].some(el => el.textContent.trim() === "Move")'), 'the question')
  if (process.env.AION_SHOT) fs.writeFileSync(process.env.AION_SHOT, await browser.shot())
  await run('[...document.querySelectorAll("button")].find(el => el.textContent.trim() === "Move").click()')
  await until(async () => await shown() === '~/Big/AION', 'the new folder')
  assert.ok(has('Big/AION/Notes/n.md'))
  const { notes } = await (await fetch(`${hub.url}/api/notes`)).json()
  assert.equal(notes?.length, 1)
  if (process.env.AION_SHOT) fs.writeFileSync(process.env.AION_SHOT.replace('.png', '2.png'), await browser.shot())
})
