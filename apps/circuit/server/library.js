import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { FOOTPRINTS_DIR, KICAD_DIR, LIBRARY_DIR, SYMBOLS_DIR } from '../../../core/data.js'
import { atomicWrite, readJson, httpError } from '../../../core/files.js'
import { IS_MAC, IS_WIN } from '../../../core/platform.js'
import basicFootprints from '../library/footprints/basic.js'
import kitsimFootprints from '../library/footprints/kitsim.js'
import basicSymbols from '../library/symbols/basic.js'
import blockSymbols from '../library/symbols/blocks.js'
import kitsimSymbols from '../library/symbols/kitsim.json' with { type: 'json' }
import { padDef } from '../shared/pads.js'
import { symbolsIn, symbolDef, footprintDef } from './kicad.js'

const named = (source, ...lists) => Object.fromEntries(lists.flat().map(part => [`${source}:${part.name}`, part]))
const BASIC = named('basic', basicSymbols, basicFootprints)
const KITSIM = named('kitsim', kitsimSymbols, blockSymbols, kitsimFootprints)
const UNSORTED_DIR = path.join(LIBRARY_DIR, 'custom')
const CUSTOM_DIRS = { symbol: SYMBOLS_DIR, footprint: FOOTPRINTS_DIR }
const OWN_DIRS = [SYMBOLS_DIR, FOOTPRINTS_DIR, UNSORTED_DIR]
export const KICAD_REPOS = {
  symbols: 'https://gitlab.com/kicad/libraries/kicad-symbols.git',
  footprints: 'https://gitlab.com/kicad/libraries/kicad-footprints.git'
}
const NAME = /^[A-Za-z0-9][A-Za-z0-9_+.,()-]*$/
const indexes = new Map()

export const cloneDir = folder => path.join(KICAD_DIR, folder)

function kicadDir(folder) {
  const windowsRoot = 'C:\\Program Files\\KiCad'
  const installed = IS_MAC ? ['/Applications/KiCad/KiCad.app/Contents/SharedSupport'] : IS_WIN ? (fs.existsSync(windowsRoot) ? fs.readdirSync(windowsRoot).sort().reverse().map(version => path.join(windowsRoot, version, 'share', 'kicad')) : []) : ['/usr/share/kicad']
  const override = process.env.KICAD_LIBRARY_DIR
  const roots = override ? [path.join(override, folder)] : [...installed.map(root => path.join(root, folder)), cloneDir(folder)]
  return roots.find(dir => fs.existsSync(dir)) || null
}

const list = dir => fsp.readdir(dir).catch(() => [])

async function indexSymbols(dir) {
  const found = []
  for (const entry of await list(dir)) {
    if (entry.endsWith('.kicad_symdir')) {
      const library = entry.slice(0, -'.kicad_symdir'.length)
      for (const file of await list(path.join(dir, entry))) if (file.endsWith('.kicad_sym')) found.push(`kicad:${library}:${file.slice(0, -'.kicad_sym'.length)}`)
    } else if (entry.endsWith('.kicad_sym')) {
      const library = entry.slice(0, -'.kicad_sym'.length)
      const text = await fsp.readFile(path.join(dir, entry), 'utf8')
      for (const match of text.matchAll(/^(?:\t| {2})\(symbol "([^"]+)"/gm)) found.push(`kicad:${library}:${match[1]}`)
    }
  }
  return found
}

async function indexFootprints(dir) {
  const found = []
  for (const entry of await list(dir)) {
    if (!entry.endsWith('.pretty')) continue
    for (const file of await list(path.join(dir, entry))) if (file.endsWith('.kicad_mod')) found.push(`kicad:${entry.slice(0, -'.pretty'.length)}:${file.slice(0, -'.kicad_mod'.length)}`)
  }
  return found
}

async function kicadIndex(kind) {
  const dir = kicadDir(`${kind}s`)
  if (!dir) return []
  const key = `${kind}:${dir}`
  if (!indexes.has(key)) indexes.set(key, (kind === 'symbol' ? indexSymbols : indexFootprints)(dir))
  return indexes.get(key)
}

export const clearIndex = () => indexes.clear()

async function customParts() {
  const files = (await Promise.all(OWN_DIRS.map(async dir => (await list(dir)).filter(file => file.endsWith('.json')).map(file => path.join(dir, file))))).flat()
  const parts = await Promise.all(files.map(async file => [`custom:${path.basename(file, '.json')}`, await readJson(file)]))
  return parts.filter(([, def]) => def).sort(([a], [b]) => a < b ? -1 : 1)
}

async function customPart(name) {
  for (const dir of OWN_DIRS) {
    const def = await readJson(path.join(dir, `${name}.json`), null)
    if (def) return def
  }
  return null
}

export async function sortCustomParts() {
  for (const file of await list(UNSORTED_DIR)) {
    if (!file.endsWith('.json')) continue
    const from = path.join(UNSORTED_DIR, file)
    const dir = CUSTOM_DIRS[(await readJson(from))?.kind]
    if (dir && !fs.existsSync(path.join(dir, file))) await fsp.rename(from, path.join(dir, file))
  }
  await fsp.rmdir(UNSORTED_DIR).catch(() => {})
}

export async function searchParts(query, kind = 'symbol', limit = 160) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean)
  const matches = text => words.every(word => text.toLowerCase().includes(word))
  const local = [...await customParts(), ...Object.entries(BASIC), ...Object.entries(KITSIM)]
    .filter(([id, def]) => def.kind === kind && matches(`${id} ${def.category || ''} ${def.desc || ''}`))
    .map(([id, def]) => ({
      id,
      desc: def.desc || '',
      category: def.category || (id.startsWith('basic:') ? 'Basic' : id.startsWith('custom:') ? 'Custom' : 'Other'),
      footprint: def.footprint || '',
      count: (def.pins || def.pads || []).length
    }))
  const kicad = (await kicadIndex(kind)).filter(matches).sort((a, b) => a.length - b.length).map(id => ({ id, desc: '', category: 'KiCad', footprint: '', count: 0 }))
  return [...local, ...kicad].slice(0, limit)
}

export async function libraryStatus() {
  return {
    basic: Object.keys(BASIC).length,
    kitsim: Object.keys(KITSIM).length,
    custom: (await customParts()).length,
    symbols: (await kicadIndex('symbol')).length,
    footprints: (await kicadIndex('footprint')).length
  }
}

async function readSymbol(library, name) {
  const dir = kicadDir('symbols')
  if (!dir) return null
  const folder = path.join(dir, `${library}.kicad_symdir`)
  if (!fs.existsSync(folder)) {
    const text = await fsp.readFile(path.join(dir, `${library}.kicad_sym`), 'utf8').catch(() => null)
    return text && symbolDef(symbolsIn(text), name)
  }
  const symbols = []
  for (let wanted = name; wanted && NAME.test(wanted);) {
    const text = await fsp.readFile(path.join(folder, `${wanted}.kicad_sym`), 'utf8').catch(() => null)
    if (!text) break
    const found = symbolsIn(text)
    symbols.push(...found)
    wanted = found[0]?.find(item => Array.isArray(item) && item[0] === 'extends')?.[1]
    if (symbols.some(item => item[1] === wanted)) break
  }
  return symbolDef(symbols, name)
}

export async function getPart(id, kind) {
  const [source, ...rest] = String(id || '').split(':')
  if (!rest.length || !rest.every(piece => NAME.test(piece))) return null
  if (source === 'pad') return padDef(id)
  if (source === 'basic') return BASIC[id] || null
  if (source === 'kitsim') return KITSIM[id] || null
  if (source === 'custom') return customPart(rest[0])
  if (source !== 'kicad' || rest.length !== 2) return null
  const [library, name] = rest
  const footprint = async () => {
    const dir = kicadDir('footprints')
    const text = dir && await fsp.readFile(path.join(dir, `${library}.pretty`, `${name}.kicad_mod`), 'utf8').catch(() => null)
    return text ? footprintDef(text, name) : null
  }
  if (kind === 'footprint') return footprint()
  return await readSymbol(library, name) || (kind ? null : footprint())
}

const finite = (...values) => values.every(Number.isFinite)

export async function saveCustom(name, def) {
  if (!NAME.test(name || '')) throw httpError(400, 'Invalid part name')
  const isSymbol = def?.kind === 'symbol'
  const points = isSymbol ? def.pins : def?.kind === 'footprint' ? def.pads : null
  if (!Array.isArray(points) || !points.length || !points.every(point => point.num !== undefined && finite(point.x, point.y) && (isSymbol || finite(point.w, point.h)))) throw httpError(400, 'Need kind "symbol" with pins[num,name,x,y] or "footprint" with pads[num,x,y,w,h]')
  const draw = Array.isArray(def.draw) ? def.draw : []
  const dir = CUSTOM_DIRS[def.kind]
  await atomicWrite(path.join(dir, `${name}.json`), JSON.stringify({ ...def, name, draw }, null, 2) + '\n')
  await Promise.all(OWN_DIRS.filter(other => other !== dir).map(other => fsp.rm(path.join(other, `${name}.json`), { force: true })))
  return { id: `custom:${name}` }
}
