import http from 'node:http'
import { loadApps, site } from './core/apps.js'
import { ensureDataDirs } from './core/data.js'
import { ALLOWED_HOSTS, HOST, PORT, requestHandler, route } from './core/http.js'
import { handleUpgrade } from './core/ws.js'

const EXIT_DELAY_MS = 300

await ensureDataDirs()
const apps = await loadApps()

async function each(step, ...args) {
  for (const { manifest, server } of apps) {
    try {
      await server[step]?.(...args)
    } catch (error) {
      console.error(`App ${manifest.id} failed in ${step}`, error)
    }
  }
}

await each('routes', route)
const sockets = Object.assign({}, ...apps.map(app => app.server.sockets))
const hello = () => Object.assign({ type: 'hello' }, ...apps.map(app => app.server.hello?.()))

const server = http.createServer(requestHandler(site))

server.on('upgrade', (req, socket) => {
  const { pathname } = new URL(req.url, 'http://x')
  if (Object.hasOwn(sockets, pathname)) return sockets[pathname](req, socket, ALLOWED_HOSTS)
  if (pathname !== '/ws') return socket.destroy()
  handleUpgrade(req, socket, { allowed: ALLOWED_HOSTS, onConnect: send => send(hello()) })
})

await each('init')
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    each('stop')
    setTimeout(() => process.exit(0), EXIT_DELAY_MS)
  })
}

server.listen(PORT, HOST, () => {
  console.log(`AION on http://localhost:${PORT}`)
  each('start')
})
