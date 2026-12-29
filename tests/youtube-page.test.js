import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { execFileSync, spawnSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'
const { placeOf } = await import('../core/output.js')
const WORKS_DIR = placeOf('studio')
const skip = NO_BROWSER || spawnSync('ffmpeg', ['-version']).error && 'needs ffmpeg'
const open = []
after(() => Promise.all(open.map(({ stop }) => stop())))

test('connect and upload from the Studio page, and an agent must ask', { skip, timeout: 60000 }, async () => {
  fs.mkdirSync(inHome('.aion'), { recursive: true })
  fs.mkdirSync(path.join(WORKS_DIR, 'my-tale'), { recursive: true })
  fs.writeFileSync(inHome('.aion/settings.json'), JSON.stringify({ studioEnabled: true }))
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:duration=2', '-pix_fmt', 'yuv420p', path.join(WORKS_DIR, 'my-tale/my-tale.mp4')])
  fs.writeFileSync(path.join(WORKS_DIR, 'my-tale/my-tale.mp4.credit.json'), JSON.stringify({ credit: 'Song by Ann, CC BY 4.0' }))
  process.env.NODE_OPTIONS = `--import=${new URL('./fake-google.js', import.meta.url)}`
  const hub = await startAion()
  delete process.env.NODE_OPTIONS
  const browser = await startBrowser()
  open.push(hub, browser)
  const { run, go } = browser
  const shows = (selector, what) => until(() => run(`return Boolean(document.querySelector(${JSON.stringify(selector)}))`), what)
  const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`)
  const post = (place, body) => fetch(`${hub.url}${place}`, { method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })

  await go(`${hub.url}/#/studio/my-tale`)
  await shows('[data-act=ytOpen]', 'the upload button')
  await click('[data-act=ytOpen]')
  await shows('#yt-client', 'the setup steps')
  await run(`const data = new DataTransfer()
    data.items.add(new File([${JSON.stringify(JSON.stringify({ installed: { client_id: 'test.apps.googleusercontent.com', client_secret: 'sample-secret' } }))}], 'client.json'))
    const input = document.querySelector('#yt-client')
    input.files = data.files
    input.dispatchEvent(new Event('change'))`)
  await shows('[data-act=ytConnect]', 'the sign in button')
  await run('window.open = () => (window.tab = { location: {}, close() {} })')
  await click('[data-act=ytConnect]')
  const asked = new URL(await until(() => run('return window.tab?.location.href'), 'the Google address')).searchParams
  await fetch(`${asked.get('redirect_uri')}?${new URLSearchParams({ code: asked.get('code_challenge'), state: asked.get('state') })}`)
  await shows('#yt-title', 'the form')
  assert.equal(await run('return document.querySelector("#yt-title").value'), 'My tale')
  assert.equal(await run('return document.querySelector("#yt-description").value'), 'Song by Ann, CC BY 4.0')
  assert.equal(await run('return document.querySelector("#yt-privacy").value'), 'private')
  assert.equal(await run('return document.querySelector(".yt-account span").textContent'), 'My <b>channel</b>')
  await click('[data-act=ytSend]')
  const listed = async () => (await fetch(`${hub.url}/api/youtube/uploads`)).json()
  assert.equal((await listed()).length, 0, 'the kids question must be answered')
  await run('document.querySelector("#yt-kids").value = "no"')
  await click('[data-act=ytSend]')
  await shows('.yt-slot a[href="https://studio.youtube.com/video/video-1/edit"]', 'the link')
  assert.equal((await listed())[0].privacy, 'private')
  assert.equal(await run('return Boolean(document.querySelector(".modal"))'), false)

  const description = 'word '.repeat(200).trim()
  const { approval } = await (await post('/api/tools/youtube.upload', { input: { file: '~/Public/AION/Studio/my-tale/my-tale.mp4', title: 'Again', description, kids: 'no' } })).json()
  assert.ok(approval, 'an agent has to ask')
  await shows('[data-act=approve]', 'the question')
  assert.ok((await run('return document.querySelector(".gw-pairs").textContent')).includes(description), 'the user sees the whole text')
  assert.equal((await listed()).length, 1)
  await click('[data-act=approve][data-allow=""]')
  assert.equal((await listed()).length, 1)
  assert.equal((await post('/api/youtube/client', { text: '{}' })).status, 400)
})
