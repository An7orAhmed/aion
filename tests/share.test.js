import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
const { createChrome } = await import('../apps/share/server/chrome.js')
const { createShare } = await import('../apps/share/server/index.js')
const { PAGES } = await import('../apps/share/server/sites.js')
const { readPost, videoAt } = await import('../apps/share/server/text.js')

const TEXT = 'TITLE\nMy tale\n\nDESCRIPTION\nAbout <it>\n\nTAGS\none, two\n\nFACEBOOK\nHello friends\n\n#tale\n\nLINKEDIN\nWhat I learned'
let turn = 0
function newVideo(text = TEXT, credit) {
  const file = path.join(inHome(`tale-${++turn}`), 'tale.mp4')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, 'video')
  if (text) fs.writeFileSync(file.replace('.mp4', '.txt'), text)
  fs.writeFileSync(file.replace('.mp4', '.png'), 'picture')
  if (credit) fs.writeFileSync(`${file}.credit.json`, JSON.stringify({ credit }))
  return file
}

test('each site has its own text, with the needed credit', async () => {
  const file = newVideo(TEXT, 'Song by Ann')
  assert.deepEqual(await readPost('youtube', file), { title: 'My tale', text: 'About it\n\nSong by Ann', tags: 'one, two' })
  assert.deepEqual(await readPost('facebook', file), { text: 'Hello friends\n\n#tale\n\nSong by Ann' })
  assert.deepEqual(await readPost('linkedin', file), { text: 'What I learned\n\nSong by Ann' })
})

test('missing and too long texts and wrong files are told', async () => {
  await assert.rejects(readPost('linkedin', newVideo('TITLE\nA\n\nDESCRIPTION\nB')), error => error.extra.needsText && /LinkedIn/.test(error.message))
  await assert.rejects(readPost('linkedin', newVideo(`LINKEDIN\n${'x'.repeat(3001)}`)), /3000/)
  await assert.rejects(readPost('youtube', newVideo(`TITLE\n${'x'.repeat(101)}\n\nDESCRIPTION\nB`)), /100/)
  await assert.rejects(readPost('tiktok', newVideo()), /"site"/)
  await assert.rejects(videoAt(inHome('.aion/settings.json')), /mp4/)
  await assert.rejects(videoAt(inHome('none.mp4')), /not found/)
})

const LINES = {
  youtube: ['e1 button "Select files"', 'e2 field "Add a title that describes your video"', 'e3 field "Tell viewers about your video"', 'e4 button "Upload file"', 'e5 button "Show advanced settings"', 'e6 radio "Yes, AI was used" on', 'e7 field "Tags"', 'e8 radio "No, it\'s not made for kids" on', 'e9 button "Next"', 'e10 tab "Visibility" on', 'e11 radio "Public" off'],
  facebook: ['e1 button "Add video or drag and drop"', 'e2 field "Describe your reel..." =""', 'e3 button "Choose cover"', 'e4 button "Upload"', 'e5 button "Next"', 'e6 switch "Add AI label" on'],
  linkedin: ['e1 choice "Media"', 'e2 button "Next"', 'e3 check "Thumbnail" off', 'e4 button "Add video thumbnail"', 'e5 button "Add"']
}
const AI = { youtube: 'e6', facebook: 'e6' }
function fakeChrome(site, { page = `https://${PAGES[site].hosts[0]}/x`, label = PAGES[site].hosts[0] } = {}) {
  const calls = []
  const call = async (op, input, { part, context }) => {
    const upload = op === 'press' && LINES[site].find(line => line.startsWith(`${input.id} `)).match(/button "(Upload.*)"/)
    const reason = upload ? `AION Bot wants to press button "${upload[1]}" in ${label} in Google Chrome` : op === 'file' ? `AION Bot wants to give the file "${input.file}" to ${label} in Google Chrome` : null
    if (part === 'asks') return reason
    assert.equal(context.allowed, reason)
    if (op === 'look') return { page, items: LINES[site].filter(line => input.find.split(' ').every(word => line.toLowerCase().includes(word))) }
    calls.push([op, input.id || input.file, ...(input.text ? [input.text] : [])])
  }
  return { calls, make: ({ hosts }) => createChrome({ hosts, call, open: async url => calls.push(['open', url]), allowFirst: async () => {}, pause: async () => {} }) }
}
async function post(site, fake) {
  const seen = []
  const share = createShare({ chromeFor: fake.make, onChange: job => seen.push(job) })
  const file = newVideo()
  await (await share.start({ site, file })).done
  return { file, last: seen.at(-1) }
}

test('the page gets the video and the text, and nothing is published', async () => {
  for (const site of Object.keys(PAGES)) {
    const fake = fakeChrome(site)
    const { file, last } = await post(site, fake)
    assert.equal(last.status, 'ready', last.step)
    assert.deepEqual(fake.calls.filter(([op]) => op === 'file').map(call => call[1]), [file, file.replace('.mp4', '.png')], site)
    if (AI[site]) assert.ok(fake.calls.some(([op, id]) => op === 'press' && id === AI[site]), `${site} says it is AI content`)
  }
  const youtube = fakeChrome('youtube')
  await post('youtube', youtube)
  assert.deepEqual(youtube.calls.filter(([op]) => op === 'write').map(call => call[2]), ['My tale', 'About it', 'one, two'])
  const linkedin = fakeChrome('linkedin')
  await post('linkedin', linkedin)
  assert.equal(new URL(linkedin.calls[0][1]).searchParams.get('text'), 'What I learned')
})

test('a question about anything else is never answered for the user', async () => {
  const calls = []
  const call = async (op, input, { part }) => {
    if (part === 'asks') return op === 'press' ? 'AION Bot wants to press button "Post" in www.facebook.com in Google Chrome' : null
    if (op === 'look') return { page: 'https://www.facebook.com/x', items: ['e1 button "Post"'] }
    calls.push(op)
  }
  const chrome = createChrome({ hosts: PAGES.facebook.hosts, call, open: async () => {}, pause: async () => {} })
  await assert.rejects(chrome.press('button post', /Post/), /something else/)
  assert.deepEqual(calls, [])
})

test('a switch that does not stay on is told', async () => {
  let presses = 0
  const call = async (op, input, { part }) => {
    if (part === 'asks') return null
    if (op === 'look') return { page: 'https://www.facebook.com/x', items: [`e1 switch "Add AI label" ${presses === 2 ? 'on' : 'off'}`] }
    presses++
  }
  const make = () => createChrome({ hosts: PAGES.facebook.hosts, call, open: async () => {}, pause: () => new Promise(resolve => setTimeout(resolve, 100)) })
  await make().tick('add ai label', 'switch "Add AI label"')
  assert.equal(presses, 2)
  presses = 5
  await assert.rejects(make().tick('add ai label', 'switch "Add AI label"'), /did not stay on/)
})

test('a video never goes to another site', async () => {
  const other = fakeChrome('facebook', { label: 'evil.example' })
  const { last } = await post('facebook', other)
  assert.equal(last.status, 'failed')
  assert.ok(!other.calls.some(([op]) => op === 'file'))
})

test('one video at a time', async () => {
  let release
  const share = createShare({ chromeFor: () => ({ open: () => new Promise(resolve => (release = resolve)), press: async () => {}, give: async () => {}, write: async () => {} }) })
  const file = newVideo()
  const { done } = await share.start({ site: 'facebook', file })
  await assert.rejects(share.start({ site: 'linkedin', file }), /wait/)
  release()
  await done
  assert.equal(share.list()[0].status, 'ready')
})
