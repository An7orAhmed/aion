import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { expand } from '../../../core/files.js'
import { IS_WIN, IS_MAC, shQuote } from '../../../core/platform.js'
import { findBin, quote } from './embedded.js'

const TTL = 60000
const PF = process.env.ProgramFiles || 'C:\\Program Files'
const PF86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'
const CUBE_PROG = '/Applications/STMicroelectronics/STM32Cube/STM32CubeProgrammer/STM32CubeProgrammer.app/Contents'
const MPLAB_ROOT = IS_MAC ? '/Applications/microchip/mplabx' : IS_WIN ? `${PF}\\Microchip\\MPLABX` : '/opt/microchip/mplabx'

export const FIRMWARE_FILE = /\.(ino|ioc|uvprojx|uvproj|eww|ewp|atsln|cproj|mcppi|mcpav|ccspjt|prp|pbe|pbp|hex)$/i
export const FIRMWARE_NAMES = new Set(['platformio.ini', 'sdkconfig', 'prj.conf', 'west.yml', 'sketch.yaml', 'nbproject', 'CMakeLists.txt', 'Makefile'])

const KINDS = [
  { type: 'mplabx', app: 'mplabx', test: (names, dir) => names.includes('nbproject') && fs.existsSync(path.join(dir, 'nbproject', 'configurations.xml')) },
  { type: 'stm32cube', app: 'cube', test: names => names.some(n => /\.ioc$/i.test(n)) },
  { type: 'keil', app: 'keil', test: names => names.some(n => /\.uvprojx?$/i.test(n)) },
  { type: 'iar', app: 'iar', test: names => names.some(n => /\.(eww|ewp)$/i.test(n)) },
  { type: 'atmelstudio', app: 'atmel', test: names => names.some(n => /\.(atsln|cproj)$/i.test(n)) },
  { type: 'mikroc', app: 'mikroc', test: names => names.some(n => /\.(mcppi|mcpav)$/i.test(n)) },
  { type: 'ccs', app: 'ccs', test: names => names.some(n => /\.ccspjt$/i.test(n)) },
  { type: 'picbasic', app: 'proton', test: names => names.some(n => /\.(prp|pbe|pbp)$/i.test(n)) && names.some(n => /\.(bas|pbp)$/i.test(n)) },
  { type: 'firmware', app: null, test: names => names.some(n => /\.hex$/i.test(n)) }
]
const PIC = new Set(['mplabx', 'mikroc', 'ccs', 'picbasic', 'firmware'])
const APPS = {
  mplabx: { name: 'MPLAB X' },
  cube: { name: 'STM32CubeIDE', mac: ['/Applications/STM32CubeIDE.app', '/Applications/STMicroelectronics/STM32CubeIDE.app', '/Applications/STMicroelectronics/STM32CubeMX.app', '/Applications/STM32CubeMX.app'], win: ['C:\\ST\\STM32CubeIDE', `${PF}\\STMicroelectronics\\STM32Cube\\STM32CubeMX`] },
  keil: { name: 'Keil', mac: [], win: ['C:\\Keil_v5', 'C:\\Keil'] },
  iar: { name: 'IAR', mac: [], win: [`${PF}\\IAR Systems`, `${PF86}\\IAR Systems`] },
  atmel: { name: 'Microchip Studio', mac: [], win: [`${PF86}\\Atmel\\Studio`, `${PF86}\\Microchip\\Studio`] },
  mikroc: { name: 'mikroC', mac: [], win: [`${PF86}\\Mikroelektronika`, 'C:\\Users\\Public\\Documents\\Mikroelektronika'] },
  ccs: { name: 'CCS C', mac: [], win: [`${PF86}\\PICC`, `${PF}\\PICC`] },
  proton: { name: 'Proton/Positron', mac: [], win: [`${PF86}\\ProtonIDE`, `${PF86}\\Positron Studio`, `${PF86}\\Crownhill`] }
}
const CLI = {
  pk2: { bins: ['pk2cmd'], dirs: [] },
  stm32: { bins: ['STM32_Programmer_CLI'], dirs: [`${CUBE_PROG}/MacOs/bin`, `${CUBE_PROG}/Resources/bin`, `${CUBE_PROG}/Resources/api/lib`, `${PF}\\STMicroelectronics\\STM32Cube\\STM32CubeProgrammer\\bin`] }
}
let cache = { at: 0, value: null }
let vendorInflight = null

const q = shQuote
const readText = file => fsp.readFile(file, 'utf8').catch(() => '')

async function mplabApp() {
  const versions = (await fsp.readdir(MPLAB_ROOT).catch(() => [])).filter(v => /^v\d/.test(v)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  for (const v of versions) {
    const app = IS_MAC ? path.join(MPLAB_ROOT, v, `MPLAB X IDE ${v}.app`) : path.join(MPLAB_ROOT, v, 'mplab_platform', 'bin', IS_WIN ? 'mplab_ide64.exe' : 'mplab_ide')
    if (fs.existsSync(app)) return app
  }
  return null
}

export async function vendorTools() {
  if (cache.value && Date.now() - cache.at < TTL) return cache.value
  vendorInflight ??= (async () => {
    const apps = { mplabx: await mplabApp() }
    for (const [id, a] of Object.entries(APPS)) if (id !== 'mplabx') apps[id] = (IS_MAC ? a.mac : IS_WIN ? a.win : []).map(expand).find(p => fs.existsSync(p)) || null
    const cli = Object.fromEntries(await Promise.all(Object.entries(CLI).map(async ([id, c]) => [id, await findBin(c.bins, c.dirs)])))
    cache = { at: Date.now(), value: { apps, cli, stamp: [...Object.values(apps), ...Object.values(cli)].map(Boolean).join('') } }
    return cache.value
  })().finally(() => { vendorInflight = null })
  return vendorInflight
}

function openCmd(app, target) {
  if (IS_MAC) return `open -a ${q(app)} ${q(target)}`
  if (IS_WIN) return `start "" ${q(target)}`
  return `${q(app)} ${q(target)} &`
}

async function picPart(type, dir, names) {
  if (type === 'mplabx') return (await readText(path.join(dir, 'nbproject', 'configurations.xml'))).match(/<targetDevice>([\w]+)<\/targetDevice>/)?.[1] || null
  if (type === 'ccs' || type === 'mikroc' || type === 'picbasic') {
    for (const n of names.filter(n => /\.(bas|pbp|c|mcppi)$/i.test(n)).slice(0, 6)) {
      const m = (await readText(path.join(dir, n))).match(/^\s*(?:Device\s*=?|#include\s*<|DEVICE\s*=)\s*(?:PIC)?(\d{2}[A-Z]+\d+[A-Z]?)/im)
      if (m) return `PIC${m[1].toUpperCase()}`
    }
  }
  return null
}

async function hexFiles(type, dir, names) {
  const roots = type === 'mplabx' ? ['dist/default/production', 'dist/default/debug'] : ['']
  const out = []
  for (const r of roots) {
    const list = r ? await fsp.readdir(path.join(dir, r)).catch(() => []) : names
    for (const n of list.filter(n => /\.hex$/i.test(n))) {
      const rel = r ? `${r}/${n}` : n
      out.push({ rel, mtime: (await fsp.stat(path.join(dir, rel)).catch(() => null))?.mtimeMs || 0 })
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 3).map(h => h.rel)
}

export async function vendorInfo(dir, names) {
  const kind = KINDS.find(k => k.test(names, dir))
  if (!kind) return null
  const { apps, cli } = await vendorTools()
  const out = { types: [kind.type], commands: [], tools: [], baud: 9600 }
  const fw = (id, label, cmd, extra = {}) => out.commands.push({ id, label, cmd, group: 'firmware', ...extra })
  if (kind.app) {
    const app = apps[kind.app]
    out.tools.push({ name: APPS[kind.app].name, via: kind.type, missing: !app })
    if (app) {
      const target = kind.type === 'mplabx' ? '.' : names.find(n => kind.test([n], dir)) || '.'
      fw(`${kind.type}:open`, 'open', openCmd(app, target), { group: 'setup' })
    }
  }
  if (PIC.has(kind.type)) {
    const hexes = await hexFiles(kind.type, dir, names)
    if (hexes.length) {
      out.tools.push({ name: 'pk2cmd', via: 'PICkit 2', missing: !cli.pk2 })
      if (cli.pk2) {
        const part = await picPart(kind.type, dir, names)
        const pk = quote(cli.pk2)
        const p = part ? `-P${part}` : '-P'
        const many = hexes.length > 1
        hexes.forEach((h, i) => fw(`pk2:flash:${i}`, `flash${many ? ` · ${path.basename(h, path.extname(h))}` : ''}`, `${pk} ${p} -M -Y -R ${q(`-F${h}`)}`, { flash: true }))
        fw('pk2:detect', 'detect chip', `${pk} -P -I`, { group: 'setup' })
        fw('pk2:erase', 'erase', `${pk} ${p} -E`, { group: 'setup' })
      }
    }
  }
  if (kind.type === 'stm32cube') {
    out.baud = 115200
    out.tools.push({ name: 'STM32CubeProgrammer', via: 'flash', missing: !cli.stm32 })
    if (cli.stm32 && !IS_WIN) fw('stm32:flash', 'flash', `f=$(ls -t build/*.elf Debug/*.elf Release/*.elf build/*.hex 2>/dev/null | head -1); [ -n "$f" ] || { echo "Build first"; exit 1; }; ${quote(cli.stm32)} -c port=SWD -w "$f" -v -rst`, { flash: true })
    if (cli.stm32) fw('stm32:probe', 'probe', `${quote(cli.stm32)} -l st-link`, { group: 'setup' })
  }
  return out
}

export function isProjectDir(names) {
  return names.some(n => FIRMWARE_NAMES.has(n) || FIRMWARE_FILE.test(n))
}
