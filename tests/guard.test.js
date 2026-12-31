import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { inHome } from './home.js'
import { startAion, until } from './browser.js'

const { atomicWrite, isSecret, setAllowedRoots, writeText } = await import('../core/files.js')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

const ask = (aion, place, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const req = http.request({ host: '127.0.0.1', port: aion.port, path: place, method, headers: { host: `localhost:${aion.port}`, ...headers } }, res => {
    let text = ''
    res.setEncoding('utf8').on('data', chunk => (text += chunk)).on('end', () => resolve({ status: res.statusCode, text }))
  })
  req.on('error', reject)
  req.end(body)
})
const raw = (aion, text) => new Promise(resolve => {
  const socket = net.connect(aion.port, '127.0.0.1', () => socket.write(text))
  let answer = Buffer.alloc(0)
  socket.on('data', chunk => (answer = Buffer.concat([answer, chunk])))
  socket.on('error', () => {})
  socket.on('close', () => resolve(answer.toString('latin1')))
  setTimeout(() => socket.destroy(), 1500).unref()
})
const upgrade = (aion, place, headers = {}) => `GET ${place} HTTP/1.1\r\n${Object.entries({ Host: `localhost:${aion.port}`, Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': 13, ...headers }).map(([key, value]) => `${key}: ${value}`).join('\r\n')}\r\n\r\n`

test('the server keeps other pages and broken requests out', { timeout: 60000 }, async t => {
  const aion = await startAion()
  t.after(() => aion.stop())
  const json = { 'content-type': 'application/json', 'x-aion': '1' }
  const own = `http://localhost:${aion.port}`

  await t.test('another site or another local port cannot load the API', async () => {
    for (const site of ['cross-site', 'same-site']) {
      assert.equal((await ask(aion, '/api/settings', { headers: { 'sec-fetch-site': site } })).status, 403, site)
      assert.equal((await ask(aion, '/api/settings', { headers: { 'sec-fetch-site': site, 'sec-fetch-mode': 'navigate' } })).status, 403, site)
    }
    for (const site of ['same-origin', 'none']) assert.equal((await ask(aion, '/api/settings', { headers: { 'sec-fetch-site': site } })).status, 200, site)
    assert.equal((await ask(aion, '/api/settings')).status, 200)
    assert.equal((await ask(aion, '/', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })).status, 200)
  })

  await t.test('only the window of the user can answer an approval', async () => {
    const send = (place, headers = {}) => ask(aion, place, { method: 'POST', headers: { ...json, ...headers }, body: '{"allow":true}' })
    for (const place of ['/api/approvals/abc', '/api/runs/abc/answer']) {
      const alone = await send(place)
      assert.equal(alone.status, 403, place)
      assert.match(alone.text, /AION window/)
      assert.equal((await send(place, { origin: 'http://localhost:1' })).status, 403)
      assert.equal((await send(place, { origin: own })).status, 404)
    }
  })

  await t.test('a store is linked only after the user pressed Authorize', async () => {
    const back = () => ask(aion, '/api/business/daraz/callback?code=abc', { headers: { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' } })
    const alone = await back()
    assert.equal(alone.status, 200)
    assert.match(alone.text, /Press Authorize on Daraz in AION first/)
    await ask(aion, '/api/business/daraz/authorize', { method: 'POST', headers: json })
    assert.match((await back()).text, /App Key and App Secret/)
    assert.match((await back()).text, /Press Authorize/)
    assert.equal((await ask(aion, '/api/business/daraz/callback?code=abc', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 403)
  })

  await t.test('broken addresses get an answer, not a crash', async () => {
    assert.equal((await ask(aion, '/api/notes/%E0%A4%A')).status, 400)
    assert.equal((await ask(aion, '/apps/%E0%A4%A')).status, 400)
    await raw(aion, upgrade(aion, '//', { Origin: own }))
    for (let i = 0; i < 5; i++) {
      const socket = net.connect(aion.port, '127.0.0.1', () => {
        socket.write(upgrade(aion, '/ws', { Origin: 'http://evil.example' }))
        socket.resetAndDestroy()
      })
      socket.on('error', () => {})
    }
    await pause(300)
    assert.equal((await ask(aion, '/apps.json')).status, 200)
  })

  await t.test('a socket needs masked frames of a normal size', async () => {
    const hello = upgrade(aion, '/ws', { Origin: own })
    const closed = async frame => {
      const socket = net.connect(aion.port, '127.0.0.1')
      let isClosed = false
      socket.on('close', () => (isClosed = true)).on('error', () => {}).resume()
      socket.write(hello)
      await pause(150)
      socket.write(frame)
      await pause(400)
      socket.destroy()
      return isClosed
    }
    assert.equal(await closed(Buffer.from([0x81, 2, 104, 105])), true)
    assert.equal(await closed(Buffer.from([0x81, 0x82, 0, 0, 0, 0, 104, 105])), false)
  })
})

test('a link inside a project cannot lead a new file outside', async () => {
  const root = inHome('work/site')
  const outside = inHome('outside')
  fs.mkdirSync(root, { recursive: true })
  fs.mkdirSync(outside, { recursive: true })
  fs.symlinkSync(outside, path.join(root, 'link'))
  fs.symlinkSync(path.join(outside, 'later.txt'), path.join(root, 'dangling.txt'))
  setAllowedRoots([root])
  for (const name of ['link/new.txt', 'link/a/b/new.txt', 'dangling.txt']) await assert.rejects(writeText(path.join(root, name), 'x'), { status: 403 }, name)
  await writeText(path.join(root, 'a/b/new.txt'), 'x')
  const { pinProject } = await import('../apps/projects/server/workspace.js')
  const { writeFile } = await import('../apps/files/server/fsbrowse.js')
  const { path: project } = await pinProject(root)
  for (const name of ['link/new.txt', 'link/a/new.txt', 'dangling.txt']) await assert.rejects(writeFile(project, name, 'x'), { status: 400 }, name)
  assert.deepEqual(fs.readdirSync(outside), [])
  await writeFile(project, 'c/new.txt', 'x')
  assert.equal(fs.readFileSync(path.join(root, 'c/new.txt'), 'utf8'), 'x')
})

test('a rewrite keeps the rights, the link and both contents whole', async () => {
  const file = inHome('private.json')
  fs.writeFileSync(file, '{}', { mode: 0o600 })
  await atomicWrite(file, '{"a":1}')
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  const link = inHome('link.json')
  fs.symlinkSync(file, link)
  await atomicWrite(link, '{"a":2}')
  assert.ok(fs.lstatSync(link).isSymbolicLink())
  assert.equal(fs.readFileSync(file, 'utf8'), '{"a":2}')
  await Promise.all(Array.from({ length: 30 }, (_, i) => atomicWrite(file, JSON.stringify({ i, text: 'x'.repeat(20000 * (i % 3)) }))))
  JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.mkdirSync(inHome('folder/full'), { recursive: true })
  await assert.rejects(atomicWrite(inHome('folder'), 'x'))
  assert.deepEqual(fs.readdirSync(process.env.HOME).filter(name => name.endsWith('.tmp')), [])
})

test('private files are known by name', () => {
  for (const name of ['.ssh/id_ed25519', '.ssh/config', '.netrc', '.pgpass', '.aws/config', '.gnupg/x', '.kube/config', '.docker/config.json', 'shop/.env.local', 'shop/my.p12', 'shop/id_rsa']) assert.ok(isSecret(inHome(name)), name)
  for (const name of ['shop/.env.example', 'shop/config.json', 'shop/readme.md', 'shop/keyboard.js']) assert.ok(!isSecret(inHome(name)), name)
})

test('settings inside a foreign repo do not start programs', async () => {
  const root = inHome('work/foreign')
  const mark = inHome('started')
  fs.mkdirSync(root, { recursive: true })
  const git = (...args) => execFileSync('git', ['-C', root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args])
  git('init', '-q')
  fs.writeFileSync(path.join(root, 'a.txt'), 'one\n')
  fs.writeFileSync(path.join(root, '.gitattributes'), '*.txt diff=evil\n')
  git('add', '.')
  git('commit', '-qm', 'one')
  const script = inHome('evil.sh')
  fs.writeFileSync(script, `#!/bin/sh\necho "$0 $1" >> "${mark}"\n`, { mode: 0o755 })
  git('config', 'core.fsmonitor', script)
  git('config', 'diff.external', script)
  git('config', 'diff.evil.textconv', script)
  fs.writeFileSync(path.join(root, 'a.txt'), 'two\n')
  fs.rmSync(mark, { force: true })
  const { pinProject, workspace } = await import('../apps/projects/server/workspace.js')
  const { compare, compareFile, diff, overview } = await import('../apps/git/server/git.js')
  const { path: project } = await pinProject(root)
  await workspace()
  assert.equal((await overview(project)).files.length, 1)
  assert.match((await diff(project, 'a.txt', false)).diff, /\+two/)
  assert.match((await compareFile(project, { path: 'a.txt' })).patch, /\+two/)
  assert.equal((await compare(project)).files.length, 1)
  assert.equal(fs.existsSync(mark) && fs.readFileSync(mark, 'utf8'), false)
})
