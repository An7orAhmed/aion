import fs from 'node:fs'
import fsp from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { HOME, atomicWrite, expand, httpError, isSecret, readJson, realPlace, tilde } from '../../../core/files.js'
import { shownProjects } from '../shared/picks.js'

export const FEED = 'aion-portfolio'
const FEED_FILE = 'projects.json'
const PICTURE = /^[\da-f]{12}\.jpg$/
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target', FEED])
const CODE = /\.(html?|[cm]?[jt]sx?|vue|svelte|astro|php|py|liquid|njk|hbs|ejs)$/i
const LOOK_MAX = 3000
const CODE_MAX = 1024 * 1024
const OUTPUTS = ['dist', 'out', 'build', '_site', '.output/public']
const STEP_SECONDS = 600
const START_SECONDS = 60
const DEPLOY_SECONDS = 290
const REDRAW_MS = 1500
const MIME = { '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.wasm': 'application/wasm' }

const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const within = (file, dir) => file === dir || file.startsWith(dir + path.sep)
const isDir = dir => fsp.stat(dir).then(stat => stat.isDirectory(), () => false)

export async function checkSource(given) {
  const full = path.resolve(expand(String(given)))
  const [real, home] = await Promise.all([fsp.realpath(full).catch(() => null), fsp.realpath(HOME)])
  if (!real || !await isDir(real)) throw httpError(400, 'Source is a folder on this computer')
  if (real === home || !within(real, home) || isSecret(real) || path.relative(home, real).split(path.sep).some(part => part.startsWith('.')) || within(real, path.join(home, 'Library'))) throw httpError(400, 'Source is a normal folder inside your home folder')
  return tilde(path.join(HOME, path.relative(home, real)))
}

async function placeIn(source, rel) {
  const root = await fsp.realpath(source)
  const full = await realPlace(path.resolve(root, rel))
  if (!within(full, root)) throw httpError(400, `${rel} leads out of the website folder`)
  return full
}

export async function isWired(source) {
  const waiting = [source]
  let seen = 0
  while (waiting.length) {
    const dir = waiting.shift()
    for (const entry of await fsp.readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (++seen > LOOK_MAX) return false
      const full = path.join(dir, entry.name)
      if (entry.isDirectory() && !entry.name.startsWith('.') && !SKIP.has(entry.name)) waiting.push(full)
      if (!entry.isFile() || !CODE.test(entry.name) || (await fsp.stat(full)).size > CODE_MAX) continue
      if ((await fsp.readFile(full, 'utf8')).includes(FEED)) return true
    }
  }
  return false
}

async function putNew(file, bytes) {
  const old = await fsp.readFile(file).catch(() => null)
  if (old?.equals(bytes)) return false
  await atomicWrite(file, bytes)
  return true
}

export async function feedSite({ source, projects, picture }) {
  const root = expand(source)
  if (!await isDir(root)) throw httpError(404, `No folder ${source}`)
  const base = await isDir(path.join(root, 'public')) ? 'public' : await isDir(path.join(root, 'static')) ? 'static' : ''
  const dir = await placeIn(root, path.join(base, FEED))
  const pictures = []
  const list = []
  let isNew = false
  for (const item of shownProjects(projects)) {
    const bytes = await picture(item.id).catch(() => null)
    if (bytes) {
      pictures.push(`${item.id}.jpg`)
      isNew = await putNew(await placeIn(root, path.join(base, FEED, `${item.id}.jpg`)), bytes) || isNew
    }
    list.push({ name: item.name, about: item.about, stack: item.stack, status: item.status, link: item.link, code: item.code, picture: bytes ? `${FEED}/${item.id}.jpg` : '' })
  }
  isNew = await putNew(await placeIn(root, path.join(base, FEED, FEED_FILE)), Buffer.from(`${JSON.stringify({ projects: list }, null, 2)}\n`)) || isNew
  for (const name of await fsp.readdir(dir)) if (PICTURE.test(name) && !pictures.includes(name)) await fsp.rm(path.join(dir, name))
  return { isNew, wired: await isWired(root) }
}

async function servePlain(folder) {
  const root = await fsp.realpath(folder)
  const server = http.createServer(async (req, res) => {
    const end = (status, text = '') => res.writeHead(status, { 'content-type': 'text/plain' }).end(text)
    try {
      if (req.headers.host !== `127.0.0.1:${server.address().port}`) return end(421)
      if (!['GET', 'HEAD'].includes(req.method)) return end(405)
      const parts = decodeURIComponent(new URL(req.url, 'http://x').pathname).split('/').filter(Boolean)
      if (parts.some(part => part.startsWith('.') || /[\\\0]/.test(part))) return end(404, 'Not found')
      let file = await realPlace(path.join(root, ...parts))
      if (await isDir(file)) file = await realPlace(path.join(file, 'index.html'))
      if (!within(file, root) || isSecret(file)) return end(404, 'Not found')
      const bytes = await fsp.readFile(file)
      res.writeHead(200, { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }).end(req.method === 'HEAD' ? undefined : bytes)
    } catch (error) {
      end(error.code === 'ENOENT' || error.code === 'EISDIR' ? 404 : 400, 'Not found')
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const stop = () => {
    server.close()
    server.closeAllConnections()
  }
  return { url: `http://127.0.0.1:${server.address().port}/`, stop }
}

export function createSites({ find, update, call, route, pictures, projects, tell = () => {} }) {
  const live = new Map()
  const working = new Map()

  const say = (id, text) => {
    if (text) working.set(id, text)
    else working.delete(id)
    tell()
  }

  async function runStep(project, commandId) {
    const { id } = await route('POST', '/api/procs', { body: { project, commandId } })
    for (let turn = 0; turn < STEP_SECONDS; turn++) {
      const proc = await route('GET', `/api/procs/${id}`)
      if (proc.status === 'done') return
      if (proc.status !== 'running') throw httpError(500, `${proc.label} ${proc.status}: ${proc.log.filter(line => line.trim() && !line.startsWith('[')).slice(-3).join(' ').slice(-400)}`)
      await pause(1000)
    }
    await route('POST', `/api/procs/${id}/stop`)
    throw httpError(504, `${commandId} took too long`)
  }

  const packageOf = root => readJson(path.join(root, 'package.json'), null)
  const needsInstall = (pack, root) => Object.keys({ ...pack.dependencies, ...pack.devDependencies }).length > 0 && !fs.existsSync(path.join(root, 'node_modules'))

  async function prepare(id, source, pack) {
    await route('POST', '/api/workspace/pin', { body: { path: source } })
    if (!needsInstall(pack, expand(source))) return
    say(id, 'Installing')
    await runStep(source, 'install')
  }

  async function startDev(id, source, pack) {
    const script = ['dev', 'start', 'serve', 'preview'].find(name => pack.scripts?.[name])
    if (!script) throw httpError(409, 'package.json has no dev or start script')
    await prepare(id, source, pack)
    say(id, 'Starting')
    const running = (await route('GET', '/api/procs')).find(proc => proc.project === source && proc.commandId === `script:${script}` && proc.status === 'running')
    const proc = running || await route('POST', '/api/procs', { body: { project: source, commandId: `script:${script}` } })
    const stop = () => running ? undefined : route('POST', `/api/procs/${proc.id}/stop`).catch(() => {})
    for (let turn = 0; turn < START_SECONDS * 2; turn++) {
      const now = await route('GET', `/api/procs/${proc.id}`)
      if (now.urls[0]) return { url: now.urls[0], stop }
      if (now.status !== 'running') throw httpError(500, `${script} ${now.status}: ${now.log.slice(-4).join(' ').slice(-400)}`)
      await pause(500)
    }
    await stop()
    throw httpError(504, 'The website gave no address')
  }

  async function redraw(id) {
    const now = live.get(id)
    if (!now) return
    if (now.isDrawing) return (now.isStale = true)
    now.isDrawing = true
    try {
      await pictures.site(id, now.url)
      if (live.has(id)) await update(id, { picture: { at: Date.now() } })
    } catch (error) {
      now.problem = error.message
      tell()
    } finally {
      now.isDrawing = false
    }
    if (now.isStale) {
      now.isStale = false
      await redraw(id)
    }
  }

  function watch(id, root) {
    let timer
    const watcher = fs.watch(root, { recursive: true }, (kind, name) => {
      if (!name || name.split(path.sep).some(part => part.startsWith('.') || ['node_modules', 'dist', 'build', 'out'].includes(part))) return
      clearTimeout(timer)
      timer = setTimeout(() => redraw(id), REDRAW_MS)
    })
    watcher.on('error', () => watcher.close())
    return () => {
      clearTimeout(timer)
      watcher.close()
    }
  }

  async function alone(id, text, work) {
    if (working.has(id)) throw httpError(409, `${working.get(id)} already`)
    say(id, text)
    try {
      return await work()
    } finally {
      say(id)
    }
  }

  const sourceOf = async id => {
    const site = await find(id)
    if (!site.source) throw httpError(409, 'Add the source folder first')
    return { site, source: await checkSource(site.source) }
  }

  async function open({ id } = {}) {
    if (live.has(id)) return { url: live.get(id).url }
    const { source } = await sourceOf(id)
    return alone(id, 'Starting', async () => {
      const root = expand(source)
      const pack = await packageOf(root)
      if (!pack && !fs.existsSync(path.join(root, 'index.html'))) throw httpError(409, 'No package.json and no index.html in this folder')
      const { url, stop } = pack ? await startDev(id, source, pack) : await servePlain(root)
      live.set(id, { url, stop, unwatch: watch(id, root) })
      await redraw(id)
      return { url }
    })
  }

  async function close({ id } = {}) {
    const now = live.get(id)
    live.delete(id)
    now?.unwatch()
    await now?.stop()
    tell()
    return { live: false }
  }

  async function feed(id) {
    const site = await find(id)
    if (!site.source) return null
    const { isNew, wired } = await feedSite({ source: await checkSource(site.source), projects: await projects(), picture: pictures.read })
    if (isNew || wired !== site.wired || site.feedProblem) await update(id, { wired, feedProblem: '', ...(isNew ? { fedAt: Date.now() } : {}) })
    return { isNew, wired }
  }

  async function guardSecrets(root) {
    const env = (await fsp.readdir(root)).filter(name => /^\.env(\.|$)/.test(name) && !/example|sample/.test(name))
    if (!env.length) return
    const { problems } = await call('deploy', 'check', { folder: root })
    const open = problems.filter(text => /^\.env/.test(text))
    if (open.length || problems.some(text => /^No git/.test(text))) throw httpError(409, open[0] || `${env[0]} would go online, add it to .gitignore in a git repo first`)
  }

  async function buildFor(site, source) {
    const root = expand(source)
    const pack = await packageOf(root)
    if (pack?.scripts?.build) {
      await prepare(site.id, source, pack)
      say(site.id, 'Building')
      await runStep(source, 'script:build')
    }
    if (site.output) return placeIn(root, site.output)
    if (!pack?.scripts?.build) return root
    const found = OUTPUTS.find(name => fs.existsSync(path.join(root, name, 'index.html')))
    if (!found) throw httpError(409, 'The build made no static folder. Fill in Build folder, or use Vercel')
    return placeIn(root, found)
  }

  async function send(site, source) {
    const root = expand(source)
    if (site.host === 'server') {
      if (!site.server) throw httpError(409, 'Fill in the server like me@example.com:/var/www/site')
      const folder = await buildFor(site, source)
      if (!await isDir(folder)) throw httpError(404, `No folder ${tilde(folder)}`)
      say(site.id, 'Sending')
      await call('deploy', 'server', { folder, to: site.server, clean: false, most: 0 }, DEPLOY_SECONDS)
      return site.url
    }
    await guardSecrets(root)
    say(site.id, 'Publishing')
    return (await call('deploy', 'vercel', { folder: root, live: true, create: true }, DEPLOY_SECONDS)).url
  }

  async function publish({ id } = {}) {
    const { site, source } = await sourceOf(id)
    return alone(id, 'Publishing', async () => {
      try {
        await feed(id)
        const at = Date.now()
        const sent = await send(site, source)
        const url = site.url || sent
        const { up, status, problem } = url ? await call('network', 'site', { url }).catch(error => ({ up: false, problem: error.message })) : {}
        const published = { at, url: sent || '', up, status, problem: '' }
        await update(id, { published, ...(url ? { url, seen: { up, status, problem, at: Date.now() } } : {}) })
        return { url, up, status }
      } catch (error) {
        await update(id, { published: { ...site.published, problem: error.message.slice(0, 600), failedAt: Date.now() } })
        throw error
      }
    })
  }

  const state = () => Object.fromEntries([...new Set([...live.keys(), ...working.keys()])].map(id => [id, { url: live.get(id)?.url || '', doing: working.get(id) || '', problem: live.get(id)?.problem || '' }]))
  const stopAll = () => Promise.all([...live.keys()].map(id => close({ id })))

  return { open, close, feed, publish, state, stopAll }
}
