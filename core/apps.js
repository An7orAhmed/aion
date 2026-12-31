import fsp from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { httpError } from './files.js'
import { decodePart, onFirstUse, route } from './http.js'
import { getSettings } from './settings.js'

const APPS_DIR = fileURLToPath(new URL('../apps/', import.meta.url))
const PUBLIC_DIRS = new Set(['ui', 'shared', 'library', 'vendor'])
const ID = /^[a-z][a-z0-9-]*$/
const SHELL = 'shell'

const apps = []

async function readManifest(id) {
  const manifest = JSON.parse(await fsp.readFile(path.join(APPS_DIR, id, 'app.json'), 'utf8'))
  return { styles: [], stylesLast: [], uses: [], order: 100, ...manifest, id }
}

export const fitsSystem = ({ os }, system = process.platform) => !os || os.includes(system)

export async function readManifests() {
  const entries = await fsp.readdir(APPS_DIR, { withFileTypes: true })
  const found = await Promise.all(entries.filter(e => e.isDirectory() && ID.test(e.name)).map(e => readManifest(e.name).catch(error => {
    console.error(`App ${e.name}: ${error.message}`)
    return null
  })))
  return found.filter(manifest => manifest && fitsSystem(manifest)).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
}

export async function readActiveManifests() {
  const [manifests, settings] = await Promise.all([readManifests(), getSettings()])
  return manifests.filter(({ when }) => !when || settings[when])
}

async function start(app) {
  const { id, server } = app.manifest
  const module = await import(new URL(`../apps/${id}/${server}`, import.meta.url))
  app.server = module
  await module.routes?.(route)
  await module.init?.()
}

export function wakeApp(app) {
  app.waking ??= start(app).catch(error => {
    app.waking = null
    console.error(`App ${app.manifest.id} did not load`, error)
    throw httpError(500, `${app.manifest.name} did not load: ${error.message}`)
  })
  return app.waking
}

const onDemand = manifest => manifest.load === 'demand'
const ownProcess = manifest => manifest.host === 'process'

export async function loadApps() {
  for (const manifest of await readManifests()) {
    const app = { manifest, server: {} }
    apps.push(app)
    if (!manifest.server || ownProcess(manifest)) continue
    if (onDemand(manifest)) {
      onFirstUse(manifest.api || [], () => wakeApp(app))
      continue
    }
    await wakeApp(app).catch(error => (app.error = error.message))
  }
  return apps
}

export const eachServer = async (step, ...args) => {
  for (const { manifest, server } of apps) {
    try {
      await server[step]?.(...args)
    } catch (error) {
      console.error(`App ${manifest.id} failed in ${step}`, error)
    }
  }
}

export async function openSocket(pathname, ...args) {
  const app = apps.find(({ manifest, server }) => manifest.sockets?.includes(pathname) || server.sockets?.[pathname])
  if (!app) return false
  if (onDemand(app.manifest)) await wakeApp(app)
  app.server.sockets[pathname](...args)
  return true
}

export const helloAll = () => Object.assign({ type: 'hello' }, ...apps.map(app => app.server.hello?.()))

const publicList = () => apps.map(({ manifest: { id, name, nav, ui, load, pages, acts, opens }, error }) => ({ id, name, nav, ui, load, pages, acts, opens, ...(error ? { error } : {}) }))

async function indexPage() {
  const html = await fsp.readFile(path.join(APPS_DIR, SHELL, 'ui', 'index.html'), 'utf8')
  const linksOf = key => apps.flatMap(({ manifest }) => manifest[key].map(file => `  <link rel="stylesheet" href="/apps/${manifest.id}/${file}">`))
  const links = [...linksOf('styles'), ...linksOf('stylesLast')]
  return html.replace('  <!-- app styles -->', links.join('\n'))
}

export async function site(pathname) {
  if (pathname === '/apps.json') return { text: JSON.stringify(publicList()), type: 'application/json' }
  if (pathname === '/favicon.svg') return { file: path.join(APPS_DIR, SHELL, 'ui', 'favicon.svg') }
  if (!pathname.startsWith('/apps/')) return { text: await indexPage(), type: 'text/html; charset=utf-8' }
  const [id, folder, ...rest] = decodePart(pathname).slice('/apps/'.length).split('/')
  const base = path.join(APPS_DIR, id, folder || '')
  const file = path.resolve(base, ...rest)
  if (!ID.test(id) || !PUBLIC_DIRS.has(folder) || !file.startsWith(base + path.sep)) throw httpError(403, 'Forbidden')
  return { file }
}
