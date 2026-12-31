import http from 'node:http'
import { eachServer, helloAll, loadApps, openSocket, site } from './core/apps.js'
import { ensureDataDirs } from './core/data.js'
import { stopAllHosts } from './core/host.js'
import { ALLOWED_HOSTS, HOST, PORT, isPhone, requestHandler } from './core/http.js'
import { prepareOutput } from './core/output.js'
import { ENV_PATH, IS_WIN } from './core/platform.js'
import { handleUpgrade } from './core/ws.js'

const EXIT_DELAY_MS = 300

if (!IS_WIN) process.env.PATH = [...new Set(`${process.env.PATH || ''}:${ENV_PATH}`.split(':').filter(Boolean))].join(':')

await ensureDataDirs()
await prepareOutput()
await loadApps()

const server = http.createServer(requestHandler(site))

server.on('upgrade', async (req, socket) => {
  const drop = () => socket.destroy()
  socket.on('error', drop)
  if (isPhone(req) || !URL.canParse(req.url, 'http://x')) return drop()
  const { pathname } = new URL(req.url, 'http://x')
  if (pathname === '/ws') return handleUpgrade(req, socket, { allowed: ALLOWED_HOSTS, onConnect: send => send(helloAll()) })
  if (!await openSocket(pathname, req, socket, ALLOWED_HOSTS).catch(() => false)) drop()
})

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    eachServer('stop')
    stopAllHosts()
    setTimeout(() => process.exit(0), EXIT_DELAY_MS)
  })
}

server.listen(PORT, HOST, () => {
  console.log(`AION on http://localhost:${PORT}`)
  eachServer('start')
})
