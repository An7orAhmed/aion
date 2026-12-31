import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand } from '../../../core/files.js'

const READ_MAX = 32 * 1024
const TYPE_SKILLS = {
  next: ['Next.js', 'Web & Backend'],
  react: ['React', 'Web & Backend'],
  'react-native': ['React Native', 'Mobile'],
  expo: ['Expo', 'Mobile'],
  nuxt: ['Nuxt', 'Web & Backend'],
  svelte: ['Svelte', 'Web & Backend'],
  astro: ['Astro', 'Web & Backend'],
  vue: ['Vue', 'Web & Backend'],
  vite: ['Vite', 'Web & Backend'],
  electron: ['Electron', 'Web & Backend'],
  nest: ['NestJS', 'Web & Backend'],
  node: ['Node.js', 'Web & Backend'],
  flutter: ['Flutter', 'Mobile'],
  dart: ['Dart', 'Mobile'],
  python: ['Python', 'Web & Backend'],
  django: ['Django', 'Web & Backend'],
  fastapi: ['FastAPI', 'Web & Backend'],
  flask: ['Flask', 'Web & Backend'],
  streamlit: ['Streamlit', 'Web & Backend'],
  go: ['Go', 'Web & Backend'],
  rust: ['Rust', 'Embedded & Hardware'],
  swift: ['Swift', 'Mobile'],
  android: ['Android', 'Mobile'],
  docker: ['Docker', 'Engineering'],
  circuit: ['PCB Design', 'Embedded & Hardware'],
  enclosure: ['3D Enclosure Design', 'Embedded & Hardware'],
  kicad: ['KiCad', 'Embedded & Hardware'],
  firmware: ['Embedded Firmware', 'Embedded & Hardware'],
  platformio: ['PlatformIO', 'Embedded & Hardware'],
  arduino: ['Arduino', 'Embedded & Hardware'],
  espidf: ['ESP-IDF', 'Embedded & Hardware'],
  zephyr: ['Zephyr RTOS', 'Embedded & Hardware'],
  kaggle: ['Machine Learning', 'Data & Databases']
}

const PKG_DEPS = [
  [/^typescript$/, 'TypeScript', 'Web & Backend'],
  [/^tailwindcss$/, 'Tailwind CSS', 'Web & Backend'],
  [/^express$/, 'Express', 'Web & Backend'],
  [/^(pg|postgres|prisma|drizzle-orm)$/, 'PostgreSQL', 'Data & Databases'],
  [/^(mongoose|mongodb)$/, 'MongoDB', 'Data & Databases'],
  [/^(better-sqlite3|sqlite3|sql\.js)$/, 'SQLite', 'Data & Databases'],
  [/^three$/, 'Three.js', 'Web & Backend'],
  [/^(playwright|puppeteer|puppeteer-core)$/, 'Browser Automation', 'Engineering'],
  [/^(vitest|jest)$/, 'Automated Testing', 'Engineering']
]

const PIO_PATTERNS = [
  [/\bstm32/i, 'STM32', 'Embedded & Hardware'],
  [/\besp32/i, 'ESP32', 'Embedded & Hardware'],
  [/\besp8266/i, 'ESP8266', 'Embedded & Hardware'],
  [/\brp2040|raspberrypi/i, 'RP2040', 'Embedded & Hardware'],
  [/\bfreertos/i, 'FreeRTOS', 'Embedded & Hardware']
]

const PUBSPEC_PATTERNS = [
  [/\bfirebase_/i, 'Firebase', 'Mobile'],
  [/\briverpod/i, 'Riverpod', 'Mobile'],
  [/\bget:/i, 'GetX', 'Mobile'],
  [/\bprovider:/i, 'Provider', 'Mobile'],
  [/\bsqflite/i, 'SQLite', 'Data & Databases'],
  [/\bflutter_blue|reactive_ble/i, 'BLE', 'Protocols & Networking']
]

const CARGO_PATTERNS = [
  [/\bwasm-bindgen\b/i, 'WebAssembly', 'Web & Backend'],
  [/\btauri\b/i, 'Tauri', 'Web & Backend']
]

const PY_PATTERNS = [
  [/\bfastapi\b/i, 'FastAPI', 'Web & Backend'],
  [/\bdjango\b/i, 'Django', 'Web & Backend'],
  [/\btorch\b/i, 'PyTorch', 'Data & Databases'],
  [/\bnumpy\b/i, 'NumPy', 'Data & Databases']
]

export const skillKey = name => String(name || '').toLowerCase().replace(/[^a-z0-9+#]+/g, ' ').trim()

const ALIASES = {
  'c++': ['c/c++', 'c++', 'c c++'],
  'node.js': ['node.js', 'node js', 'node.js & express'],
  express: ['express', 'node.js & express'],
  'tailwind css': ['tailwind css', 'html, css & tailwind css'],
  postgresql: ['postgresql', 'sql (postgresql & mysql)'],
  mysql: ['mysql', 'sql (postgresql & mysql)'],
  mongodb: ['mongodb', 'mongodb & nosql'],
  nosql: ['nosql', 'mongodb & nosql'],
  riverpod: ['riverpod', 'getx, riverpod & provider'],
  getx: ['getx', 'getx, riverpod & provider'],
  provider: ['provider', 'getx, riverpod & provider'],
  'embedded firmware': ['embedded firmware', 'bare-metal firmware', 'bare metal firmware'],
  'automated testing': ['automated testing', 'clean architecture & testing', 'unit & widget testing'],
  'machine learning': ['machine learning', 'machine learning integration']
}

function isKnownSkill(name, existingKeys) {
  const key = skillKey(name)
  if (!key) return true
  if (existingKeys.has(key)) return true
  for (const alias of ALIASES[name.toLowerCase()] || []) {
    if (existingKeys.has(skillKey(alias))) return true
  }
  for (const existing of existingKeys) {
    if (existing.split(' ').includes(key) && key.length >= 4) return true
  }
  return false
}

async function readSafeFile(dir, file) {
  const full = path.join(dir, file)
  const stat = await fsp.lstat(full).catch(() => null)
  if (!stat?.isFile()) return ''
  const handle = await fsp.open(full, 'r').catch(() => null)
  if (!handle) return ''
  try {
    const buf = Buffer.alloc(Math.min(stat.size, READ_MAX))
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0)
    return buf.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

async function scanProject(project) {
  const found = new Map()
  const add = (name, group) => {
    if (name && !found.has(name)) found.set(name, group)
  }
  for (const type of project.types || []) {
    const mapped = TYPE_SKILLS[type]
    if (mapped) add(mapped[0], mapped[1])
  }
  const dir = expand(project.path)
  const entries = await fsp.readdir(dir).catch(() => [])
  if (entries.some(file => /\.(ahsch|ahpcb)$/i.test(file))) add('PCB Design', 'Embedded & Hardware')
  if (entries.some(file => /\.ahcase$/i.test(file))) add('3D Enclosure Design', 'Embedded & Hardware')
  if (entries.includes('package.json')) {
    const raw = await readSafeFile(dir, 'package.json')
    try {
      const pkg = JSON.parse(raw)
      const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
      for (const dep of deps) {
        for (const [pattern, name, group] of PKG_DEPS) if (pattern.test(dep)) add(name, group)
      }
    } catch {}
  }
  if (entries.includes('platformio.ini')) {
    add('PlatformIO', 'Embedded & Hardware')
    const raw = await readSafeFile(dir, 'platformio.ini')
    for (const [pattern, name, group] of PIO_PATTERNS) if (pattern.test(raw)) add(name, group)
  }
  if (entries.includes('pubspec.yaml')) {
    add('Flutter', 'Mobile')
    const raw = await readSafeFile(dir, 'pubspec.yaml')
    for (const [pattern, name, group] of PUBSPEC_PATTERNS) if (pattern.test(raw)) add(name, group)
  }
  if (entries.includes('Cargo.toml')) {
    add('Rust', 'Embedded & Hardware')
    const raw = await readSafeFile(dir, 'Cargo.toml')
    for (const [pattern, name, group] of CARGO_PATTERNS) if (pattern.test(raw)) add(name, group)
  }
  for (const file of ['pyproject.toml', 'requirements.txt']) {
    if (!entries.includes(file)) continue
    const raw = await readSafeFile(dir, file)
    for (const [pattern, name, group] of PY_PATTERNS) if (pattern.test(raw)) add(name, group)
  }
  return found
}

export async function analyzeWork({ projects = [], runs = [], skills = [], skippedSkills = [] }) {
  const doneRuns = runs.filter(run => run && run.status === 'done' && run.project)
  const runCountByProject = new Map()
  for (const run of doneRuns) {
    runCountByProject.set(run.project, (runCountByProject.get(run.project) || 0) + 1)
  }

  const evidence = new Map()
  for (const project of projects) {
    const detected = await scanProject(project)
    const projectRuns = runCountByProject.get(project.path) || 0
    for (const [name, group] of detected.entries()) {
      const current = evidence.get(name) || { name, group, projects: 0, runs: 0 }
      current.projects += 1
      current.runs += projectRuns
      evidence.set(name, current)
    }
  }

  const existingKeys = new Set([...skills.map(({ name }) => skillKey(name)), ...skippedSkills.map(skillKey)].filter(Boolean))
  const newSkills = []
  for (const item of evidence.values()) {
    if (isKnownSkill(item.name, existingKeys)) continue
    existingKeys.add(skillKey(item.name))
    newSkills.push({
      name: item.name,
      group: item.group,
      level: item.projects >= 2 || item.runs >= 3 ? 4 : 3
    })
  }

  const activeProjects = [...runCountByProject.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([place, count]) => ({ project: place, runs: count }))

  return {
    projects: projects.length,
    runs: doneRuns.length,
    newSkills,
    activeProjects
  }
}
