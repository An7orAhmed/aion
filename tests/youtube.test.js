import { inHome } from './home.js'
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import test, { beforeEach } from 'node:test'
import { google } from './fake-google.js'
import { until } from './browser.js'
const { createAuth, readClient } = await import('../apps/youtube/server/auth.js')
const { readDetails } = await import('../apps/youtube/server/details.js')
const { createUploads } = await import('../apps/youtube/server/uploads.js')

const CLIENT = JSON.stringify({ installed: { client_id: 'test.apps.googleusercontent.com', client_secret: 'sample-secret' } })
const MB = 1024 * 1024
const details = { title: 'My tale', description: 'Hello', tags: ['one', 'two words'], privacy: 'private', kids: false, ai: false }
let turn = 0

beforeEach(() => Object.assign(google, { videos: [], faults: [], calls: [], thumbnails: [], revoked: [], scope: null, refresh: 'refresh-1' }))

const newFile = () => path.join(inHome(`.aion/youtube-${++turn}`), 'auth.json')
const comeBack = (link, change = {}) => {
  const asked = new URL(link).searchParams
  return fetch(`${asked.get('redirect_uri')}?${new URLSearchParams({ code: asked.get('code_challenge'), state: asked.get('state'), ...change })}`)
}

async function signedIn(file = newFile()) {
  const auth = createAuth({ file })
  await auth.setClient(CLIENT)
  await comeBack((await auth.connect()).url)
  return auth
}

function newVideo(size) {
  const file = inHome(`clip-${++turn}.mp4`)
  fs.writeFileSync(file, crypto.randomBytes(size))
  return file
}

async function desk(options = {}) {
  const auth = await signedIn()
  const file = path.join(inHome(`.aion/youtube-${turn}`), 'uploads-auth.json')
  const make = () => createUploads({ file, auth, pause: async () => {}, ...options })
  return { auth, file, make, uploads: make() }
}
const settled = (uploads, id) => until(async () => (await uploads.list()).find(item => item.id === id && item.status !== 'sending'), 'the upload')

test('only a desktop client file is taken', () => {
  assert.deepEqual(readClient(CLIENT), { id: 'test.apps.googleusercontent.com', secret: 'sample-secret' })
  assert.throws(() => readClient(CLIENT.replace('installed', 'web')), /Desktop app/)
  assert.throws(() => readClient('{}'), /client file/)
  assert.throws(() => readClient('nope'), /client file/)
  assert.throws(() => readClient(CLIENT.replace('googleusercontent.com', 'evil.example')), /client file/)
})

test('sign in works over a local address, with PKCE and a private file', async () => {
  const file = newFile()
  const auth = createAuth({ file })
  await assert.rejects(auth.connect(), /client file/)
  await auth.setClient(CLIENT)
  const { url } = await auth.connect()
  const asked = new URL(url)
  assert.equal(asked.origin, 'https://accounts.google.com')
  assert.match(asked.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(asked.searchParams.get('code_challenge_method'), 'S256')
  assert.equal((await comeBack(url, { state: 'stolen' })).status, 400)
  assert.equal((await auth.status()).connected, false)
  const page = await (await comeBack(url)).text()
  assert.match(page, /Connected/)
  assert.deepEqual(await auth.status(), { client: true, connected: true, channel: 'My <b>channel</b>' })
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  await assert.rejects(comeBack(url), undefined, 'the local address is closed after use')
  await auth.disconnect()
  assert.deepEqual(google.revoked, ['refresh-1'])
  assert.ok(!fs.readFileSync(file, 'utf8').includes('refresh-1'))
})

test('a refused or half given permission does not connect', async () => {
  const auth = createAuth({ file: newFile() })
  await auth.setClient(CLIENT)
  await comeBack((await auth.connect()).url, { error: 'access_denied' })
  assert.match((await auth.status()).problem, /not allowed/i)
  google.scope = 'https://www.googleapis.com/auth/youtube.readonly'
  await comeBack((await auth.connect()).url)
  const now = await auth.status()
  assert.equal(now.connected, false)
  assert.match(now.problem, /upload/i)
})

test('an ended login asks to sign in again', async () => {
  const auth = await signedIn()
  google.refresh = 'refresh-2'
  await assert.rejects(auth.token({ fresh: true }), /sign in again/i)
  assert.equal((await auth.status()).connected, false)
})

test('details follow the YouTube limits', () => {
  const good = readDetails({ ...details, privacy: undefined }, [])
  assert.equal(good.status.privacyStatus, 'private')
  assert.equal(good.status.selfDeclaredMadeForKids, false)
  assert.equal(good.status.containsSyntheticMedia, false)
  assert.deepEqual(good.snippet.tags, ['one', 'two words'])
  assert.throws(() => readDetails({ ...details, title: ' ' }, []), /title/i)
  assert.throws(() => readDetails({ ...details, title: 'x'.repeat(101) }, []), /title/i)
  assert.throws(() => readDetails({ ...details, title: 'a <b>' }, []), /</)
  assert.throws(() => readDetails({ ...details, description: 'আ'.repeat(1700) }, []), /5000/)
  assert.throws(() => readDetails({ ...details, tags: ['a b'.repeat(60), 'c d'.repeat(60), 'e f'.repeat(60)] }, []), /500|100/)
  assert.throws(() => readDetails({ ...details, privacy: 'open' }, []), /private/)
  assert.throws(() => readDetails({ ...details, kids: undefined }, []), /kids/)
  const credit = '"Song" by Ann, CC BY 4.0, https://example.org'
  assert.equal(readDetails(details, [credit]).snippet.description, `Hello\n\n${credit}`)
  assert.equal(readDetails({ ...details, description: `See ${credit}` }, [credit]).snippet.description, `See ${credit}`)
})

test('a video arrives whole, in parts, with its details', async () => {
  const { uploads } = await desk()
  const file = newVideo(20 * MB + 123)
  fs.writeFileSync(`${file}.credit.json`, JSON.stringify({ credit: 'Song by Ann' }))
  const { id } = await uploads.start({ file, ...details })
  await assert.rejects(uploads.start({ file, ...details }), /already/)
  const done = await settled(uploads, id)
  assert.equal(done.status, 'done')
  assert.equal(done.url, 'https://youtu.be/video-1')
  assert.equal(done.percent, 100)
  assert.equal(google.videos.length, 1)
  assert.ok(google.videos[0].bytes.equals(fs.readFileSync(file)))
  assert.equal(google.videos[0].snippet.description, 'Hello\n\nSong by Ann')
  assert.equal(google.videos[0].status.privacyStatus, 'private')
  assert.ok(google.calls.filter(call => call.startsWith('PUT')).length >= 3)
  assert.ok(!JSON.stringify(await uploads.list()).includes('upload_id'), 'the upload address stays inside')
})

test('lost connections, busy servers and an old login do not break or double it', async () => {
  const { uploads } = await desk()
  const file = newVideo(20 * MB)
  google.faults = ['lost', null, 503, 'answer lost', () => void google.access++, 'answer lost']
  const { id } = await uploads.start({ file, ...details })
  assert.equal((await settled(uploads, id)).status, 'done')
  assert.equal(google.videos.length, 1)
  assert.ok(google.videos[0].bytes.equals(fs.readFileSync(file)))
})

test('a long outage pauses, and it goes on after a restart', async () => {
  const { uploads, make, file: store } = await desk()
  const file = newVideo(20 * MB)
  google.faults = [null, ...Array(50).fill('lost')]
  const { id } = await uploads.start({ file, ...details })
  const paused = await settled(uploads, id)
  assert.equal(paused.status, 'paused')
  assert.ok(paused.percent > 0 && paused.percent < 100)
  assert.equal(fs.statSync(store).mode & 0o777, 0o600)
  google.faults = []
  google.calls = []
  const later = make()
  await later.resume(id)
  assert.equal((await settled(later, id)).status, 'done')
  assert.ok(!google.calls.some(call => call.startsWith('POST /upload')), 'the same upload goes on')
  assert.equal(google.videos.length, 1)
  assert.ok(google.videos[0].bytes.equals(fs.readFileSync(file)))
})

test('stop, a changed file and a full day are told clearly', async () => {
  const { uploads } = await desk()
  const file = newVideo(20 * MB)
  let started
  google.faults = [() => uploads.stop(started)]
  started = (await uploads.start({ file, ...details })).id
  assert.equal((await settled(uploads, started)).status, 'paused')
  fs.appendFileSync(file, 'more')
  await uploads.resume(started)
  const changed = await settled(uploads, started)
  assert.equal(changed.status, 'failed')
  assert.match(changed.problem, /changed/)
  google.faults = ['uploadLimitExceeded']
  const { id } = await uploads.start({ file, ...details })
  const full = await settled(uploads, id)
  assert.equal(full.status, 'failed')
  assert.match(full.problem, /tomorrow|24 hours/)
  assert.equal(google.videos.length, 0)
})

test('wrong files are refused and a picture is added', async () => {
  const { uploads, auth } = await desk()
  const file = newVideo(MB)
  const picture = inHome('face.png')
  fs.writeFileSync(picture, Buffer.from('89504e470d0a1a0a', 'hex'))
  await assert.rejects(uploads.start({ ...details, file: inHome('.aion/settings.json') }), /video/)
  await assert.rejects(uploads.start({ ...details, file: inHome('none.mp4') }), /not found/i)
  await assert.rejects(uploads.start({ ...details, file, picture: file }), /png/)
  const { id } = await uploads.start({ ...details, file, picture })
  assert.equal((await settled(uploads, id)).status, 'done')
  assert.deepEqual(google.thumbnails, ['video-1'])
  await auth.disconnect()
  await assert.rejects(uploads.start({ ...details, file }), /sign in/i)
})
