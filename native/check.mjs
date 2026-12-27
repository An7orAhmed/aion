import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'

const APP = process.argv[2] || fileURLToPath(new URL('./target/release/bundle/macos/AION.app', import.meta.url))
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aion-app-')))
fs.mkdirSync(path.join(home, 'Downloads'))
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const results = []
const check = (name, ok, facts = '') => results.push(Boolean(ok)) && console.log(ok ? '✔' : '✖', name, facts)
async function until(work, seconds = 20) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await pause(50)) {
    const value = await Promise.resolve().then(work).catch(() => null)
    if (value) return value
  }
}
async function freePort() {
  const server = http.createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  return port
}
const open = port => spawn(path.join(APP, 'Contents/MacOS/AION'), [], { env: { ...process.env, HOME: home, CFFIXED_USER_HOME: home, PORT: String(port) }, stdio: 'inherit' })
const end = async child => {
  child.kill('SIGTERM')
  await Promise.race([once(child, 'exit'), pause(6000)])
}

const PROBE = `<!doctype html><title>AION probe</title><button id="b">x</button><script>
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const tell = (name, value) => fetch('/tell', { method: 'POST', body: JSON.stringify([name, value]) })
const attempt = async (name, work) => tell(name, await Promise.race([Promise.resolve().then(work).catch(error => String(error)), wait(5000).then(() => 'late')]))
;(async () => {
  await attempt('notice', () => [Notification.permission, new Notification('AION check', { body: 'Works', tag: 't' }).id])
  await attempt('ipc is narrow', () => window.__TAURI_INTERNALS__.invoke('plugin:window|close').then(() => 'open', () => 'closed'))
  await attempt('popup page', async () => {
    const win = window.open('/popup', '_blank', 'popup,width=500,height=300')
    await wait(1500)
    const facts = [win.document.title, win.opener === window, win.innerWidth]
    win.close()
    await wait(400)
    return [...facts, win.closed]
  })
  await attempt('popup blank', async () => {
    const win = window.open('', '_blank', 'popup,width=400,height=300')
    win.document.open(); win.document.write('<title>live</title><p id="p">hi</p>'); win.document.close()
    const box = win.document.adoptNode(document.getElementById('b')); win.document.body.append(box)
    await wait(300)
    const facts = [win.document.title, win.document.body.textContent.trim()]
    win.close()
    return facts
  })
  await attempt('download', async () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['a,b'], { type: 'text/csv' })); a.download = 'report.csv'
    document.body.append(a); a.click(); await wait(1000); return 'clicked'
  })
  await attempt('features', () => ['VideoDecoder', 'WebSocket', 'ClipboardItem', 'AudioContext', 'BroadcastChannel', 'OffscreenCanvas'].filter(name => !(name in window)))
  await attempt('storage', () => { localStorage.setItem('a', '1'); return localStorage.getItem('a') })
  await attempt('hidden', () => document.visibilityState)
  tell('end', true)
})()
</script>`

async function attach() {
  const told = new Map()
  const server = http.createServer(async (req, res) => {
    if (req.url === '/tell') {
      let body = ''
      for await (const chunk of req) body += chunk
      told.set(...JSON.parse(body))
      return res.end()
    }
    res.setHeader('content-type', 'text/html')
    res.end(req.url === '/popup' ? '<title>popup</title>' : PROBE)
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const child = open(server.address().port)
  await until(() => told.has('end'), 40)
  const is = (name, wanted) => check(name, JSON.stringify(told.get(name)) === JSON.stringify(wanted), JSON.stringify(told.get(name)))
  is('notice', ['granted', 't'])
  is('ipc is narrow', 'closed')
  is('popup page', ['popup', true, 500, true])
  is('popup blank', ['live', 'hix'])
  is('features', [])
  is('storage', '1')
  const saved = await until(() => fs.readdirSync(path.join(home, 'Downloads')).includes('report.csv'), 3)
  check('download', saved, fs.readdirSync(path.join(home, 'Downloads')).join())
  const { port } = server.address()
  server.close()
  server.closeAllConnections()
  check('takes over when the other AION is gone', await until(async () => (await (await fetch(`http://localhost:${port}/api/service`)).json()).managed, 30))
  await end(child)
  check('leaves nothing behind', await until(() => fetch(`http://localhost:${port}`).then(() => false, () => true), 5))
}

async function own() {
  const port = await freePort()
  const url = `http://localhost:${port}`
  const read = async place => (await fetch(url + place)).json()
  const begin = performance.now()
  const child = open(port)
  const first = await until(() => read('/api/service'), 30)
  check('starts its own server', first?.managed, `${Math.round(performance.now() - begin)} ms`)
  if (first) {
    const post = body => ({ method: 'POST', headers: { 'x-aion': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const shot = await (await fetch(`${url}/api/tools/network.shot`, post({ input: { url, out: path.join(home, 'a.png') } }))).text()
    check('draws pages with its own helper', fs.existsSync(path.join(home, 'a.png')), shot.slice(0, 160))
    await fetch(`${url}/api/service/restart`, post({}))
    const second = await until(async () => (await read('/api/service')).pid !== first.pid && read('/api/service'), 20)
    check('comes back after a restart', second)
    await end(child)
    check('stops its server when it quits', await until(() => fetch(url).then(() => false, () => true), 5))
  } else await end(child)
}

async function live() {
  const folder = path.join(home, 'work')
  fs.mkdirSync(folder)
  fs.mkdirSync(path.join(home, '.aion'), { recursive: true })
  fs.writeFileSync(path.join(folder, 'server.js'), "require('node:http').createServer((req, res) => res.end('<title>AION from the folder')).listen(process.env.PORT, '127.0.0.1')")
  fs.writeFileSync(path.join(home, '.aion/source'), `${folder}\n`)
  const port = await freePort()
  const child = open(port)
  check('runs live from the source folder', await until(async () => (await (await fetch(`http://localhost:${port}`)).text()).includes('from the folder'), 15))
  await end(child)
}

await attach()
await own()
await live()
fs.rmSync(home, { recursive: true, force: true })
process.exit(results.every(Boolean) ? 0 : 1)
