import { inHome } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
import { NO_BROWSER, startAion, startBrowser, until } from './browser.js'

const { createPersonal } = await import('../apps/personal/server/personal.js')
const repo = await import('../apps/personal/server/repo.js')
const { coverHtml, promptFor } = await import('../apps/personal/server/pictures.js')
const { letterText } = await import('../apps/personal/shared/letter.js')

const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=Me', '-c', 'user.email=me@example.com', ...args], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
function makeRepo(name, remote, readme = `# ${name} title\n\nA small tool that measures the voltage of a battery.\n`) {
  const dir = inHome(name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(`${dir}/README.md`, readme)
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.email', 'me@example.com')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'first')
  if (remote) git(dir, 'remote', 'add', 'origin', remote)
  return { path: `~/${name}`, name, types: ['node'] }
}

const isPublic = { isPublic: true, isFork: false, about: '', link: '', language: 'C' }
const hub = answers => ({ ...repo, readGithub: async ({ owner, name, code }) => {
  const facts = answers[`${owner}/${name}`]
  return facts === null ? null : facts ? { code, ...facts } : { isPublic: false }
} })

let count = 0
function fresh({ list = [], answers = {}, ...more } = {}) {
  const dir = inHome(`portfolio-${++count}`)
  const calls = []
  const me = createPersonal({
    file: `${dir}/personal.json`, folder: () => `${dir}/out`, repo: hub(answers), homeProjects: async () => list,
    draw: async () => Buffer.from('picture'),
    call: async (app, tool, input) => {
      calls.push({ name: `${app}.${tool}`, input })
      return more.call?.(app, tool, input) ?? {}
    },
    route: more.route
  })
  return { me, calls, dir, answers }
}

test('GitHub links are read, others are not', () => {
  for (const link of ['https://github.com/Me/my.app.git', 'git@github.com:Me/my.app.git', 'ssh://git@github.com/Me/my.app', 'https://token@github.com/Me/my.app']) assert.equal(repo.githubOf(link)?.code, 'https://github.com/Me/my.app', link)
  for (const link of ['', 'https://gitlab.com/a/b', 'https://github.com.evil.test/a/b', 'https://github.com/a/../b', 'https://github.com/a/..', 'file:///github.com/a/b']) assert.equal(repo.githubOf(link), null, link)
})

test('a README gives a title and the first real sentence', () => {
  const { title, about } = repo.readmeFacts('<!-- x -->\n# My **Tool**\n![badge](https://x/y.svg)\n\n> quote\n\nReads the [sensor](https://x) and shows it <b>live</b> on a page.\n\n## Install\n')
  assert.deepEqual(repo.readmeFacts('<h1 align="center">AION</h1>\n<p><b>One</b><br>A panel for `my_tool` and every agent here.</p>'), { title: 'AION', about: 'A panel for my_tool and every agent here.' })
  assert.deepEqual([title, about], ['My Tool', 'Reads the sensor and shows it live on a page.'])
})

test('own public repos go into projects, CVs, draft letters and websites, private and foreign ones stay out', async () => {
  const list = [makeRepo('alpha', 'https://github.com/me/alpha.git'), makeRepo('secret', 'https://github.com/me/secret.git'), makeRepo('forked', 'https://github.com/me/forked.git'), makeRepo('plain'), makeRepo('later', 'https://github.com/me/later')]
  const foreign = makeRepo('foreign', 'https://github.com/other/foreign.git')
  git(inHome('foreign'), 'commit', '--amend', '-q', '--author=Other <other@example.com>', '-m', 'x')
  const site = inHome('site-a')
  fs.mkdirSync(`${site}/public`, { recursive: true })
  const { me, dir, answers } = fresh({ list: [...list, foreign], answers: { 'me/alpha': { ...isPublic, about: 'From GitHub', link: 'https://alpha.example.com' }, 'me/forked': { ...isPublic, isFork: true }, 'other/foreign': isPublic, 'me/later': null } })
  await me.save({ kind: 'profile', item: { name: 'Me', github: 'https://github.com/Me' } })
  const old = await me.save({ kind: 'projects', item: { name: 'Old', status: 'live' } })
  const all = await me.save({ kind: 'cvs', item: { name: 'All' } })
  const some = await me.save({ kind: 'cvs', item: { name: 'Some', projects: [old.id] } })
  const draft = await me.save({ kind: 'letters', item: { company: 'A', text: 'Hi' } })
  const sent = await me.save({ kind: 'letters', item: { company: 'B', text: 'Hi', status: 'sent', projects: [] } })
  const web = await me.save({ kind: 'sites', item: { name: 'Web', source: site } })
  assert.deepEqual(await me.sync(), { added: 1 })
  await me.settled()
  const data = await me.look()
  assert.deepEqual(data.projects.map(({ name }) => name), ['Old', 'alpha title'])
  const { id, about, link, code, status, stack, picture } = data.projects[1]
  assert.deepEqual([about, link, code, status, stack, picture.by], ['From GitHub', 'https://alpha.example.com/', 'https://github.com/me/alpha', 'live', ['Node.js', 'C'], 'aion'])
  const picks = (kind, wanted) => data[kind].find(item => item.id === wanted.id).projects
  assert.deepEqual([picks('cvs', all), picks('cvs', some), picks('letters', draft), picks('letters', sent)], [[], [old.id, id], [old.id, id], []])
  const feed = JSON.parse(fs.readFileSync(`${site}/public/aion-portfolio/projects.json`, 'utf8')).projects
  assert.deepEqual(feed[1], { name: 'alpha title', about: 'From GitHub', stack: ['Node.js', 'C'], status: 'live', link: 'https://alpha.example.com/', code: 'https://github.com/me/alpha', picture: `aion-portfolio/${id}.jpg` })
  assert.ok(!JSON.stringify(feed).includes('~/'))
  assert.ok(fs.existsSync(`${site}/public/aion-portfolio/${id}.jpg`) && fs.existsSync(`${dir}/pictures/${id}.jpg`))
  assert.equal(data.sites.find(item => item.id === web.id).wired, false)

  await me.save({ kind: 'projects', item: { id, name: 'My name' } })
  answers['me/alpha'] = { ...isPublic, about: 'New text' }
  await me.sync({ force: true })
  const changed = (await me.look()).projects[1]
  assert.deepEqual([changed.name, changed.about], ['My name', 'New text'])

  answers['me/alpha'] = { isPublic: true, isPartial: true }
  await me.sync({ force: true })
  assert.equal((await me.look()).projects[1].about, 'New text')

  answers['me/alpha'] = undefined
  await me.sync({ force: true })
  await me.settled()
  const closed = (await me.look()).projects[1]
  assert.deepEqual([closed.hidden, closed.code, closed.name], [true, '', 'My name'])
  assert.deepEqual(JSON.parse(fs.readFileSync(`${site}/public/aion-portfolio/projects.json`, 'utf8')).projects.map(({ name }) => name), ['Old'])
  assert.ok(!fs.existsSync(`${site}/public/aion-portfolio/${id}.jpg`))
  answers['me/alpha'] = isPublic
  await me.sync({ force: true })
  assert.equal((await me.look()).projects[1].hidden, false)

  await me.remove({ kind: 'projects', id })
  assert.deepEqual(await me.sync({ force: true }), { added: 0 })
  await me.settled()
})

test('a private project comes only by hand, without a code link', async () => {
  const list = [makeRepo('hidden-one', 'https://github.com/me/hidden-one.git')]
  const { me } = fresh({ list })
  assert.deepEqual(await me.sync(), { added: 0 })
  const { id } = await me.add({ project: '~/hidden-one' })
  assert.equal((await me.add({ project: '~/hidden-one' })).id, id)
  const { projects: [item] } = await me.look()
  assert.deepEqual([item.name, item.code, item.about], ['hidden-one title', '', 'A small tool that measures the voltage of a battery.'])
  await me.sync({ force: true })
  assert.ok(!(await me.look()).projects[0].hidden)
  assert.deepEqual((await me.show({ id, shown: false })).shown, false)
  assert.deepEqual((await me.sources()).projects, [{ id, path: '~/hidden-one', shown: false }])
  await assert.rejects(me.add({ project: '/etc' }), { status: 404 })
  await me.settled()
})

test('texts from a repo stay text in the thumbnail and the letter', () => {
  const item = { id: 'a', name: '<img src=x onerror=alert(1)>', about: '"><script>1</script>', stack: ['<b>'] }
  const html = coverHtml(item)
  for (const bad of ['<script', '<img src=x', '<b>']) assert.ok(!html.includes(bad), bad)
  assert.ok(promptFor({ name: 'x'.repeat(500), about: 'y'.repeat(5000) }).length < 1000)
  assert.match(letterText({ text: 'Hi', projects: ['a', 'gone'] }, [{ id: 'a', name: '[x](http://evil.test)', about: 'ok' }]), /- \*\*\\\[x\\\]\(http:\/\/evil\.test\)\*\*: ok$/)
})

test('a source folder outside, hidden or linked away is refused', async () => {
  const { me } = fresh()
  fs.mkdirSync(inHome('.hidden/site'), { recursive: true })
  fs.symlinkSync('/etc', inHome('away'))
  for (const source of ['/etc', '~', '~/.hidden/site', '~/away', '~/none', '~/../..']) await assert.rejects(me.save({ kind: 'sites', item: { name: 'x', source } }), { status: 400 }, source)
  await assert.rejects(me.save({ kind: 'sites', item: { name: 'x' } }), /Address or Source/)
  const site = inHome('site-link')
  const outside = inHome('outside')
  fs.mkdirSync(site)
  fs.mkdirSync(outside)
  fs.symlinkSync(outside, `${site}/public`)
  const { id } = await me.save({ kind: 'sites', item: { name: 'x', source: site } })
  await me.settled()
  assert.match((await me.look()).sites.find(item => item.id === id).feedProblem, /leads out/)
  assert.deepEqual(fs.readdirSync(outside), [])
})

test('publish sends to Vercel or a server, stops at an open .env and keeps the reason', async () => {
  const site = inHome('site-b')
  fs.mkdirSync(site)
  fs.writeFileSync(`${site}/index.html`, '<script>fetch("aion-portfolio/projects.json")</script>')
  const answers = { 'deploy.vercel': { url: 'https://me.vercel.app' }, 'network.site': { up: true, status: 200 }, 'deploy.check': { problems: ['No git here, there is no way back'] }, 'deploy.server': { sent: 1 } }
  const { me, calls } = fresh({ call: (app, tool) => answers[`${app}.${tool}`] })
  const { id } = await me.save({ kind: 'sites', item: { name: 'Web', source: site } })
  assert.deepEqual(await me.publish({ id }), { url: 'https://me.vercel.app', up: true, status: 200 })
  assert.deepEqual(calls.find(({ name }) => name === 'deploy.vercel').input, { folder: site, live: true, create: true })
  const [saved] = (await me.look()).sites
  assert.deepEqual([saved.url, saved.wired, saved.published.problem], ['https://me.vercel.app', true, ''])
  fs.writeFileSync(`${site}/.env`, 'KEY=1')
  calls.length = 0
  await assert.rejects(me.publish({ id }), /\.env would go online/)
  assert.ok(!calls.some(({ name }) => name === 'deploy.vercel'))
  assert.match((await me.look()).sites[0].published.problem, /\.env/)
  await me.save({ kind: 'sites', item: { id, host: 'server' } })
  await assert.rejects(me.publish({ id }), /Fill in the server/)
  await me.save({ kind: 'sites', item: { id, server: 'me@example.com:/www', output: '../outside' } })
  await assert.rejects(me.publish({ id }), /leads out/)
  await me.save({ kind: 'sites', item: { id, output: '' } })
  await me.publish({ id })
  assert.deepEqual(calls.find(({ name }) => name === 'deploy.server').input, { folder: site, to: 'me@example.com:/www', clean: false, most: 0 })
  await me.settled()
})

test('the live preview serves the site, nothing private and nothing outside', async t => {
  const site = inHome('site-c')
  fs.mkdirSync(site)
  fs.writeFileSync(`${site}/index.html`, 'hello')
  fs.writeFileSync(`${site}/.env`, 'KEY=1')
  fs.writeFileSync(inHome('private.txt'), 'private')
  fs.symlinkSync(inHome('private.txt'), `${site}/link.txt`)
  const { me } = fresh({ call: (app, tool, { out }) => {
    fs.mkdirSync(path.dirname(out), { recursive: true })
    fs.writeFileSync(out, 'png')
  } })
  t.after(() => me.stop())
  const { id } = await me.save({ kind: 'sites', item: { name: 'Web', source: site } })
  const { url } = await me.open({ id })
  const ask = (place, headers = {}) => new Promise((resolve, reject) => http.get({ host: '127.0.0.1', port: new URL(url).port, path: place, headers }, res => {
    let text = ''
    res.on('data', part => (text += part)).on('end', () => resolve([res.statusCode, text]))
  }).on('error', reject))
  assert.deepEqual(await ask('/'), [200, 'hello'])
  for (const place of ['/.env', '/link.txt', '/../private.txt', '/%2e%2e/private.txt', '/..%2fprivate.txt', '/none']) assert.notEqual((await ask(place))[0], 200, place)
  assert.equal((await ask('/', { host: 'evil.test' }))[0], 421)
  assert.ok((await me.look()).sites[0].picture.at)
  await me.close({ id })
  await assert.rejects(ask('/'))
  await me.settled()
})

test('a profile photo stays when the profile changes, other files are refused', async () => {
  const { me } = fresh()
  const photo = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1])
  await assert.rejects(me.setPhoto(Buffer.from('<svg onload=alert(1)>')), { status: 400 })
  await me.setPhoto(photo)
  await me.save({ kind: 'profile', item: { name: 'Me' } })
  assert.ok((await me.look()).profile.photo.at)
  assert.deepEqual(await me.picture({ kind: 'profile' }), photo)
  await me.dropPhoto()
  assert.equal((await me.look()).profile.photo, undefined)
  await assert.rejects(me.picture({ kind: 'profile' }), { status: 404 })
})

test('Home menu, thumbnail and guarded publish work in the real app', { skip: NO_BROWSER, timeout: 120000 }, async t => {
  makeRepo('MyWork/box')
  const site = inHome('MyWork/web')
  fs.mkdirSync(site, { recursive: true })
  fs.writeFileSync(`${site}/index.html`, '<h1>My site</h1>')
  const aion = await startAion()
  const page = await startBrowser()
  t.after(() => Promise.all([aion.stop(), page.stop()]))
  const post = (place, body, headers = {}) => fetch(`${aion.url}/api/${place}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1', ...headers }, body: JSON.stringify(body) })
  await post('workspace/pin', { path: '~/MyWork/box' })
  const { id } = await (await post('personal/items', { kind: 'sites', item: { name: 'Web', source: '~/MyWork/web' } })).json()
  assert.equal((await post('personal/publish', { id })).status, 403)
  assert.equal((await post('personal/add', { project: '~/MyWork/box' })).status, 403)
  assert.equal((await post('personal/publish', { id }, { origin: 'https://evil.test' })).status, 403)
  assert.ok((await (await post('tools/personal.publish', { input: { id } })).json()).approval)
  const has = (selector, text = '') => until(() => page.run(`return [...document.querySelectorAll(${JSON.stringify(selector)})].some(item => item.textContent.includes(${JSON.stringify(text)}))`), `${selector} ${text}`, 30)
  const click = (selector, text = '') => has(selector, text).then(() => page.run(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(item => item.textContent.includes(${JSON.stringify(text)})).click()`))
  await page.go(`${aion.url}/#/home`)
  await has('[data-node="p:~/MyWork/box"]')
  const menu = () => page.run('document.querySelector(`[data-node="p:~/MyWork/box"]`).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }))')
  await menu()
  await click('#ctxmenu .ctx-item', 'Add to portfolio')
  await until(async () => (await (await fetch(`${aion.url}/api/personal`)).json()).projects[0]?.picture, 'the thumbnail', 30)
  await until(async () => {
    await menu()
    return page.run('return document.querySelector("#ctxmenu").textContent.includes("Remove from portfolio")')
  }, 'the changed menu')
  await page.run('location.hash = "#/personal/projects"')
  await until(() => page.run('const img = document.querySelector("img.me-picture"); return img?.complete && img.naturalWidth === 1280'), 'the picture', 30)
  await page.run(`
    const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 200 })
    canvas.getContext('2d').fillRect(0, 0, 300, 200)
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'))
    const click = HTMLInputElement.prototype.click
    HTMLInputElement.prototype.click = function () {
      HTMLInputElement.prototype.click = click
      Object.defineProperty(this, 'files', { value: [new File([blob], 'me.png', { type: 'image/png' })] })
      this.onchange()
    }
    document.querySelector('.me-face').click()`)
  await until(() => page.run('return document.querySelector(".me-face img")?.naturalWidth === 640'), 'the photo')
  await click('.me-stats a', 'Websites')
  await click('[data-act=meLive]')
  await has('.me-card .chip', 'Live preview')
  await has('.me-card [data-act=meWire]', 'Connect projects')
  await until(() => page.run('return document.querySelector("img.me-picture")?.naturalWidth === 1280'), 'the site picture', 30)
  const before = (await (await fetch(`${aion.url}/api/personal`)).json()).sites[0].picture.at
  fs.writeFileSync(path.join(site, 'index.html'), '<h1>Changed</h1>')
  await until(async () => (await (await fetch(`${aion.url}/api/personal`)).json()).sites[0].picture.at > before, 'the new picture', 30)
  await click('[data-act=mePublish]')
  await has('.modal', 'Online for everyone, with Vercel')
})

test('a package site runs its dev script, builds and goes to a server and Vercel', { skip: NO_BROWSER, timeout: 90000 }, async t => {
  const bin = inHome('.local/bin')
  const target = inHome('www')
  const site = inHome('MyWork/pack')
  for (const dir of [bin, target, site]) fs.mkdirSync(dir, { recursive: true })
  const program = (name, code) => fs.writeFileSync(`${bin}/${name}`, `#!/bin/sh\n${code}\n`, { mode: 0o755 })
  program('ssh', 'while [ $# -gt 0 ]; do case "$1" in -o|-l|-p) shift 2;; -*) shift;; *) break;; esac; done\nshift\nexec sh -c "$*"')
  program('vercel', 'echo "$@" >> "$HOME/vercel.log"\necho "https://demo-abc.vercel.app"')
  fs.writeFileSync(`${site}/package.json`, JSON.stringify({ scripts: { dev: 'node dev.cjs', build: 'node build.cjs' } }))
  fs.writeFileSync(`${site}/dev.cjs`, 'const s = require("http").createServer((q, r) => r.end("<h1>dev</h1>")).listen(0, "127.0.0.1", () => console.log("http://127.0.0.1:" + s.address().port + "/"))')
  fs.writeFileSync(`${site}/build.cjs`, 'const fs = require("fs"); fs.mkdirSync("dist", { recursive: true }); fs.writeFileSync("dist/index.html", "built")')
  const aion = await startAion()
  t.after(() => aion.stop())
  const post = async (place, body) => {
    const res = await fetch(`${aion.url}/api/personal/${place}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-aion': '1', origin: aion.url }, body: JSON.stringify(body) })
    const out = await res.json()
    if (!res.ok) throw new Error(out.error)
    return out
  }
  const save = item => post('items', { kind: 'sites', item })
  const { id } = await save({ name: 'Pack', source: site, url: aion.url, host: 'server', server: `me@site.test:${target}` })
  const { url } = await post('live', { id, on: true })
  assert.equal(await (await fetch(url)).text(), '<h1>dev</h1>')
  await post('live', { id, on: false })
  await until(() => fetch(url).then(() => false, () => true), 'the stopped dev server')
  assert.equal((await post('publish', { id })).up, true)
  assert.equal(fs.readFileSync(`${target}/index.html`, 'utf8'), 'built')
  fs.writeFileSync(`${site}/build.cjs`, 'console.error("broken build"); process.exit(1)')
  await assert.rejects(post('publish', { id }), /broken build/)
  await save({ id, host: 'vercel' })
  await post('publish', { id })
  assert.match(fs.readFileSync(inHome('vercel.log'), 'utf8'), /deploy --yes --prod --cwd .*MyWork\/pack/)
})
