import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { HOME, expand } from '../../../core/files.js'
import { IS_WIN, IS_MAC, shQuote } from '../../../core/platform.js'
import { findBin, quote } from '../../firmware/server/embedded.js'

const TTL = 60000
const PF = process.env.ProgramFiles || 'C:\\Program Files'
const PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local')
export const SUBDIRS = /^(hardware|hw|pcb|pcbs|kicad|schematic|schematics|sch|electronics|circuit|circuits|board|boards|design|simulation|sim|proteus|altium|eda)$/i
const SKIP = /backups?$|^\.|^node_modules$|^build$|^\.pio$|^fab$/i
const BACKUP_FILE = /\[Autosaved\]|\[\d{8}, [\d-]+\]|-backup|_autosave|^~|^_autosave/i

const APPS = {
  kicad: { name: 'KiCad', mac: ['/Applications/KiCad/KiCad.app'], win: [`${PF}\\KiCad`], bins: ['kicad'] },
  proteus: { name: 'Proteus', mac: [], win: [`${PF86}\\Labcenter Electronics`, `${PF}\\Labcenter Electronics`], bins: [] },
  altium: { name: 'Altium', mac: [], win: [`${PF}\\Altium`], bins: [] },
  easyeda: { name: 'EasyEDA', mac: ['/Applications/EasyEDA Pro.app', '/Applications/EasyEDA.app', '/Applications/LCEDA Pro.app', '/Applications/lceda-pro.app', '~/Applications/EasyEDA Pro.app'], win: [`${PF}\\easyeda-pro`, `${PF}\\EasyEDA`, `${LOCAL}\\Programs\\easyeda-pro`], bins: ['easyeda-pro', 'easyeda'] },
  fusion: { name: 'Fusion', mac: ['~/Applications/Autodesk Fusion.app', '/Applications/Autodesk Fusion.app', '~/Applications/Autodesk Fusion 360.app', '/Applications/Autodesk Fusion 360.app'], win: [`${LOCAL}\\Autodesk\\webdeploy\\production`], bins: [] },
  eagle: { name: 'EAGLE', mac: ['/Applications/EAGLE-9.6.2/EAGLE.app', '/Applications/EAGLE/EAGLE.app'], win: [`${PF}\\EAGLE 9.6.2`], bins: ['eagle'] },
  ltspice: { name: 'LTspice', mac: ['/Applications/LTspice.app'], win: [`${LOCAL}\\Programs\\ADI\\LTspice`, `${PF}\\ADI\\LTspice`, `${PF}\\LTC\\LTspiceXVII`], bins: ['ltspice'] },
  fritzing: { name: 'Fritzing', mac: ['/Applications/Fritzing.app'], win: [`${PF}\\Fritzing`], bins: ['fritzing', 'Fritzing'] }
}
const KICAD_CLI = { mac: ['/Applications/KiCad/KiCad.app/Contents/MacOS'], win: [9, 8, 10, 7].map(v => `${PF}\\KiCad\\${v}.0\\bin`), bins: ['kicad-cli'] }

const KINDS = [
  { type: 'kicad', app: 'kicad', test: n => n.endsWith('.kicad_pro') },
  { type: 'proteus', app: 'proteus', test: n => /\.pdsprj$/i.test(n) },
  { type: 'altium', app: 'altium', test: n => /\.prjpcb$/i.test(n) },
  { type: 'easyeda', app: 'easyeda', test: n => /\.(epro|eprj)$/i.test(n) },
  { type: 'fusion', app: 'fusion', test: n => /\.(f3d|f3z|fbrd|fsch)$/i.test(n) },
  { type: 'eagle', app: 'eagle', test: n => /\.brd$/i.test(n) },
  { type: 'ltspice', app: 'ltspice', test: n => /\.asc$/i.test(n) },
  { type: 'fritzing', app: 'fritzing', test: n => /\.fzz$/i.test(n) }
]
export const EDA_FILE = /\.(kicad_pro|pdsprj|prjpcb|epro|eprj|f3d|f3z|fbrd|fsch|asc|fzz)$/i

let appCache = { at: 0, value: null }

async function findApp(spec) {
  const list = (IS_MAC ? spec.mac : IS_WIN ? spec.win : []).map(expand)
  const hit = list.find(p => fs.existsSync(p))
  if (hit) return hit
  if (spec.id === 'eagle' && IS_MAC) {
    const eagle = (await fsp.readdir('/Applications').catch(() => [])).find(n => /^EAGLE/i.test(n))
    if (eagle && fs.existsSync(`/Applications/${eagle}/EAGLE.app`)) return `/Applications/${eagle}/EAGLE.app`
  }
  return !IS_MAC && !IS_WIN && spec.bins.length ? findBin(spec.bins, []) : null
}

let appInflight = null

export async function edaTools() {
  if (appCache.value && Date.now() - appCache.at < TTL) return appCache.value
  appInflight ??= (async () => {
    const apps = Object.fromEntries(await Promise.all(Object.entries(APPS).map(async ([id, a]) => [id, await findApp({ id, ...a })])))
    const cli = await findBin(KICAD_CLI.bins, IS_MAC ? KICAD_CLI.mac : IS_WIN ? KICAD_CLI.win : [])
    appCache = { at: Date.now(), value: { apps, cli, stamp: [...Object.values(apps), cli].map(Boolean).join('') } }
    return appCache.value
  })().finally(() => { appInflight = null })
  return appInflight
}

const q = shQuote

function openCmd(app, file) {
  if (IS_MAC) return `open -a ${q(app)} ${q(file)}`
  if (IS_WIN) return `start "" ${q(file)}`
  return /\.AppImage$|\/bin\//.test(app) ? `${q(app)} ${q(file)} &` : `xdg-open ${q(file)}`
}

const mkdir = dir => IS_WIN ? `(if not exist ${q(dir)} mkdir ${q(dir)}) &&` : `mkdir -p ${q(dir)} &&`
const join = (...parts) => parts.filter(Boolean).join('/')

async function designFiles(dir, names) {
  const found = []
  const scan = (rel, list) => {
    for (const n of list) if (EDA_FILE.test(n) && !BACKUP_FILE.test(n)) found.push(join(rel, n))
  }
  scan('', names)
  for (const n of names) {
    if (SKIP.test(n) || !SUBDIRS.test(n)) continue
    const kids = await fsp.readdir(path.join(dir, n)).catch(() => [])
    scan(n, kids)
    for (const k of kids) {
      if (SKIP.test(k) || EDA_FILE.test(k)) continue
      const deep = await fsp.readdir(path.join(dir, n, k)).catch(() => null)
      if (deep) scan(join(n, k), deep)
    }
  }
  const brd = names.filter(n => /\.brd$/i.test(n))
  for (const b of brd) {
    const head = await fsp.readFile(path.join(dir, b), 'utf8').then(t => t.slice(0, 400), () => '')
    if (/<eagle/i.test(head)) found.push(b)
  }
  return found.slice(0, 8)
}

function kicadCommands(rel, cli, key, suffix) {
  const base = rel.replace(/\.kicad_pro$/, '')
  const dir = path.posix.dirname(rel) === '.' ? '' : path.posix.dirname(rel)
  const out = join(dir, 'fab')
  const sch = q(`${base}.kicad_sch`)
  const pcb = q(`${base}.kicad_pcb`)
  const c = quote(cli)
  const d = (id, label, cmd) => ({ id: `kicad:${id}${key}`, label: `${label}${suffix}`, cmd, group: 'design' })
  return [
    d('erc', 'ERC', `${mkdir(out)} ${c} sch erc --exit-code-violations -o ${q(`${out}/erc.rpt`)} ${sch}`),
    d('drc', 'DRC', `${mkdir(out)} ${c} pcb drc --exit-code-violations -o ${q(`${out}/drc.rpt`)} ${pcb}`),
    d('gerbers', 'gerbers', `${mkdir(`${out}/gerbers`)} ${c} pcb export gerbers -o ${q(`${out}/gerbers/`)} ${pcb} && ${c} pcb export drill -o ${q(`${out}/gerbers/`)} ${pcb}`),
    d('bom', 'BOM', `${mkdir(out)} ${c} sch export bom -o ${q(`${out}/bom.csv`)} ${sch}`),
    d('pdf', 'schematic PDF', `${mkdir(out)} ${c} sch export pdf -o ${q(`${out}/schematic.pdf`)} ${sch}`),
    d('step', '3D STEP', `${mkdir(out)} ${c} pcb export step -f -o ${q(`${out}/board.step`)} ${pcb}`),
    d('render', '3D render', `${mkdir(out)} ${c} pcb render --side top --quality high -o ${q(`${out}/board.png`)} ${pcb}`)
  ]
}

const LTSPICE_BIN = { mac: 'Contents/MacOS/LTspice', win: 'LTspice.exe' }

export async function edaInfo(dir, names) {
  const files = await designFiles(dir, names)
  const out = { types: [], commands: [], tools: [] }
  if (!files.length) return out
  const { apps, cli } = await edaTools()
  const multi = files.length > 1
  for (const rel of files) {
    const name = path.posix.basename(rel)
    const kind = KINDS.find(k => k.test(name))
    if (!kind) continue
    const app = apps[kind.app]
    const key = multi ? `:${rel}` : ''
    const suffix = multi ? ` · ${name.replace(/\.[^.]+$/, '')}` : ''
    if (!out.types.includes(kind.type)) {
      out.types.push(kind.type)
      out.tools.push({ name: APPS[kind.app].name, via: rel, missing: !app })
    }
    if (app) out.commands.push({ id: `eda:open${key || `:${kind.type}`}`, label: `open${suffix}`, cmd: openCmd(app, rel), group: 'design' })
    if (kind.type === 'kicad' && cli) out.commands.push(...kicadCommands(rel, cli, key, suffix))
    if (kind.type === 'ltspice' && app && (IS_MAC || IS_WIN)) out.commands.push({ id: `ltspice:run${key}`, label: `simulate${suffix}`, cmd: `${q(path.join(app, IS_MAC ? LTSPICE_BIN.mac : LTSPICE_BIN.win))} -b ${q(rel)}`, group: 'design' })
  }
  if (out.types.includes('kicad') && !cli) out.tools.push({ name: 'kicad-cli', via: 'KiCad', missing: true })
  return out
}
