import { inHome, whenUp } from './home.js'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import test from 'node:test'
import { execFileSync } from 'node:child_process'
const bin = inHome('.local/bin')
fs.mkdirSync(bin, { recursive: true })
const program = (name, code) => fs.writeFileSync(`${bin}/${name}`, `#!/bin/sh\n${code}\n`, { mode: 0o755 })
program('ssh', 'while [ $# -gt 0 ]; do case "$1" in -o|-l|-p) shift 2;; -*) shift;; *) break;; esac; done\n[ "$1" = "down.test" ] && { echo "ssh: connect to host down.test port 22: Connection refused" >&2; exit 255; }\nshift\nexec sh -c "$*"')
program('vercel', 'echo "$@" >> "$HOME/vercel.log"\necho "Building" >&2\necho "https://demo-abc.vercel.app"')
const { tools: deploy } = await import('../apps/deploy/server/index.js')
const { tools: places } = await import('../apps/places/server/index.js')

const site = inHome('site')
const target = inHome('www')
fs.mkdirSync(`${site}/node_modules/x`, { recursive: true })
fs.mkdirSync(target)
fs.writeFileSync(`${site}/index.html`, 'new')
fs.writeFileSync(`${site}/.env`, 'A=1')
fs.writeFileSync(`${site}/node_modules/x/a.js`, '1')
fs.writeFileSync(`${target}/old.html`, 'old')
fs.writeFileSync(`${target}/.env`, 'SERVER=1')
const to = `me@site.test:${target}`

test('compare changes nothing, server sends without private files', async () => {
  const plan = await deploy.compare({ folder: site, to, clean: true })
  assert.deepEqual([plan.send, plan.delete], [['index.html'], ['old.html']])
  assert.ok(!fs.existsSync(`${target}/index.html`))
  const page = http.createServer((req, res) => res.end('ok')).listen(0, '127.0.0.1')
  await new Promise(resolve => page.once('listening', resolve))
  const out = await deploy.server({ folder: site, to, clean: false, most: 50, url: `http://127.0.0.1:${page.address().port}` })
  page.close()
  assert.deepEqual([out.sent, out.deleted, out.site.status], [1, 0, 200])
  assert.deepEqual(fs.readdirSync(target).sort(), ['.env', 'index.html', 'old.html'])
  await assert.rejects(deploy.server({ folder: site, to, clean: true, most: 0 }), /would delete 1/)
  assert.ok(fs.existsSync(`${target}/old.html`))
  await deploy.server({ folder: site, to, clean: true, most: 5 })
  assert.deepEqual(fs.readdirSync(target).sort(), ['.env', 'index.html'])
  assert.equal(fs.readFileSync(`${target}/.env`, 'utf8'), 'SERVER=1')
  assert.equal((await deploy.list({})).length, 2)
})
test('bad targets are refused', async () => {
  for (const bad of ['-oProxyCommand=x:/www', 'host:/', 'host:~', '/local/path', 'host:/www;rm', 'a b:/www', 'host:/www/../..']) await assert.rejects(deploy.compare({ folder: site, to: bad, clean: false }), /"to"/, bad)
  await assert.rejects(deploy.compare({ folder: site, to: 'down.test:/www', clean: false }), /refused/i)
})
test('vercel asks for a linked project', async () => {
  await assert.rejects(deploy.vercel({ folder: site, live: false, create: false }), /not linked/)
  fs.mkdirSync(`${site}/.vercel`)
  fs.writeFileSync(`${site}/.vercel/project.json`, '{"projectName":"demo"}')
  assert.equal((await deploy.vercel({ folder: site, live: false, create: false, look: false })).url, 'https://demo-abc.vercel.app')
  await deploy.vercel({ folder: site, live: true, create: false, look: false })
  const calls = fs.readFileSync(inHome('vercel.log'), 'utf8').trim().split('\n')
  assert.ok(!calls[0].includes('--prod') && calls[1].includes('--prod'))
})
test('check names what is not ready', async () => {
  execFileSync('git', ['init', '-q', site])
  const out = await deploy.check({ folder: site })
  assert.equal(out.vercel, 'linked to demo')
  assert.ok(out.problems.some(text => /not saved in git/.test(text)))
  assert.ok(out.problems.some(text => /\.env/.test(text)))
})

test('places online', { skip: process.env.OFFLINE && 'offline', timeout: 60000 }, whenUp(async () => {
  const weather = await places.weather({ place: 'Dhaka', days: 3 })
  assert.match(weather.place, /Dhaka.*Bangladesh/)
  assert.ok(weather.days.length === 3 && weather.now.temperature > -20 && weather.now.sky)
  assert.ok((await places.air({ place: 'Dhaka' })).aqi > 0)
  const rate = await places.currency({ amount: 100, from: 'usd', to: ['BDT', 'EUR'] })
  assert.ok(rate.BDT > 5000 && rate.EUR > 40 && rate.EUR < 200)
  const back = await places.currency({ amount: rate.BDT, from: 'BDT', to: ['USD'] })
  assert.ok(Math.abs(back.USD - 100) < 0.5)
  const way = await places.distance({ from: 'Dhaka', to: 'Chattogram' })
  assert.ok(way['straight km'] > 190 && way['straight km'] < 230 && way['road km'] > way['straight km'])
  await assert.rejects(places.weather({ place: 'zzqqxxyy', days: 1 }), /No place/)
  await assert.rejects(places.currency({ amount: 1, from: 'USD', to: ['ABQ'] }), /ABQ/)
}))
