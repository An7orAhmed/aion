import { httpError } from '../files.js'
import { round } from '../../public/circuit/core.js'
import { symbolsIn, symbolDef, footprintDef, parse } from './kicad.js'
import { parseXml, kids, kid } from './xml.js'
import { getPart, saveCustom } from './library.js'
import { oldFootprints, oldSymbols } from './oldkicad.js'
import { easyParts, isEasyEda } from './easyeda.js'
import { saveModel } from './models.js'

const LIMIT = 3000
const num = (value, fallback = 0) => value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback
const clean = name => String(name || 'part').replace(/[^A-Za-z0-9_+.,()-]/g, '_').replace(/^[^A-Za-z0-9]+/, '') || 'part'
const turns = rot => (num(String(rot || '').replace(/[^0-9.]/g, '')) % 360)

async function saveUnique(rawName, def) {
  let name = clean(rawName)
  const taken = await getPart(`custom:${name}`)
  if (taken && taken.kind !== def.kind) name = `${name}_${def.kind === 'symbol' ? 'sym' : 'fp'}`
  const saved = await saveCustom(name, def)
  return { id: saved.id, kind: def.kind }
}

async function importKicadSymbols(text) {
  const symbols = symbolsIn(text)
  const found = []
  for (const node of symbols.slice(0, LIMIT)) {
    const def = symbolDef(symbols, node[1])
    if (def?.pins.length) found.push(await saveUnique(node[1], def))
  }
  return found
}

async function importKicadFootprint(text) {
  const node = parse(text)
  const name = node?.[1]
  const def = footprintDef(text, name)
  if (!def.pads.length) throw httpError(400, 'Footprint has no pads')
  return [await saveUnique(name, def)]
}

const PIN_TYPES = { in: 'input', out: 'output', io: 'bidirectional', pwr: 'power_in', sup: 'power_in', pas: 'passive', nc: 'no_connect', oc: 'passive', hiz: 'passive' }
const LENGTHS = { point: 0, short: 2.54, middle: 5.08, long: 7.62 }
const STEP = { 0: [1, 0], 90: [0, -1], 180: [-1, 0], 270: [0, 1] }

function eagleSymbol(symbol, pinNumber, offset) {
  const draw = []
  const pins = []
  const line = (x1, y1, x2, y2) => draw.push({ t: 'line', pts: [[num(x1), round(-num(y1))], [num(x2), round(-num(y2))]] })
  for (const item of kids(symbol, 'wire')) line(item.attrs.x1, item.attrs.y1, item.attrs.x2, item.attrs.y2)
  for (const item of kids(symbol, 'rectangle')) {
    const [x1, x2, y1, y2] = [num(item.attrs.x1), num(item.attrs.x2), num(item.attrs.y1), num(item.attrs.y2)]
    draw.push({ t: 'rect', x: Math.min(x1, x2), y: round(-Math.max(y1, y2)), w: round(Math.abs(x2 - x1)), h: round(Math.abs(y2 - y1)) })
  }
  for (const item of kids(symbol, 'circle')) draw.push({ t: 'circle', x: num(item.attrs.x), y: round(-num(item.attrs.y)), r: num(item.attrs.radius) })
  for (const item of kids(symbol, 'polygon')) {
    const points = kids(item, 'vertex').map(vertex => [num(vertex.attrs.x), round(-num(vertex.attrs.y))])
    if (points.length > 1) draw.push({ t: 'line', pts: [...points, points[0]] })
  }
  for (const item of kids(symbol, 'pin')) {
    const x = num(item.attrs.x)
    const y = num(item.attrs.y)
    const length = LENGTHS[item.attrs.length ?? 'long'] ?? 7.62
    const [dx, dy] = STEP[turns(item.attrs.rot)] || [1, 0]
    pins.push({ num: pinNumber(item.attrs.name), name: item.attrs.name, x, y: round(-y), type: PIN_TYPES[item.attrs.direction] || 'passive' })
    if (length) line(x, y, x + dx * length, y - dy * length)
  }
  const shift = point => [point[0], round(point[1] + offset)]
  const moved = draw.map(shape => shape.pts ? { ...shape, pts: shape.pts.map(shift) } : { ...shape, y: round(shape.y + offset) })
  const heights = [...draw.flatMap(shape => shape.pts?.map(point => point[1]) || [shape.y, shape.y + (shape.h || shape.r || 0)]), ...pins.map(pin => pin.y)]
  return { pins: pins.map(pin => ({ ...pin, y: round(pin.y + offset) })), draw: moved, next: offset + (heights.length ? Math.max(...heights) - Math.min(...heights) : 0) + 5.08, top: heights.length ? Math.min(...heights) : 0 }
}

function eaglePackage(pack, name) {
  const pads = []
  const draw = []
  for (const item of kids(pack, 'smd')) {
    let [w, h] = [num(item.attrs.dx), num(item.attrs.dy)]
    if (turns(item.attrs.rot) % 180 === 90) [w, h] = [h, w]
    pads.push({ num: item.attrs.name, x: num(item.attrs.x), y: round(-num(item.attrs.y)), w, h, shape: 'rect' })
  }
  for (const item of kids(pack, 'pad')) {
    const drill = num(item.attrs.drill, 0.8)
    const size = num(item.attrs.diameter) || Math.max(drill * 1.7, drill + 0.5)
    const shape = item.attrs.shape === 'square' ? 'rect' : item.attrs.shape === 'long' || item.attrs.shape === 'offset' ? 'oval' : 'circle'
    const long = shape === 'oval'
    let [w, h] = [long ? size * 2 : size, size]
    if (turns(item.attrs.rot) % 180 === 90) [w, h] = [h, w]
    pads.push({ num: item.attrs.name, x: num(item.attrs.x), y: round(-num(item.attrs.y)), w: round(w), h: round(h), shape, drill })
  }
  for (const item of kids(pack, 'wire')) if (item.attrs.layer === '21') draw.push({ t: 'line', pts: [[num(item.attrs.x1), round(-num(item.attrs.y1))], [num(item.attrs.x2), round(-num(item.attrs.y2))]] })
  for (const item of kids(pack, 'circle')) if (item.attrs.layer === '21') draw.push({ t: 'circle', x: num(item.attrs.x), y: round(-num(item.attrs.y)), r: num(item.attrs.radius) })
  return { kind: 'footprint', name, desc: '', pads, draw }
}

async function importEagle(text) {
  const root = parseXml(text)
  const library = kid(kid(root, 'drawing'), 'library')
  if (!library) throw httpError(400, 'No library found in Eagle file')
  const found = []
  const packageIds = new Map()
  for (const pack of kids(kid(library, 'packages'), 'package').slice(0, LIMIT)) {
    const def = eaglePackage(pack, pack.attrs.name)
    if (!def.pads.length) continue
    const saved = await saveUnique(pack.attrs.name, def)
    packageIds.set(pack.attrs.name, saved.id)
    found.push(saved)
  }
  const symbols = new Map(kids(kid(library, 'symbols'), 'symbol').map(item => [item.attrs.name, item]))
  for (const set of kids(kid(library, 'devicesets'), 'deviceset').slice(0, LIMIT)) {
    const devices = kids(kid(set, 'devices'), 'device')
    for (const device of devices) {
      const connects = kids(kid(device, 'connects'), 'connect')
      const gates = kids(kid(set, 'gates'), 'gate')
      let offset = 0
      const pins = []
      const draw = []
      for (const gate of gates) {
        const symbol = symbols.get(gate.attrs.symbol)
        if (!symbol) continue
        const pinNumber = pin => connects.find(item => item.attrs.gate === gate.attrs.name && item.attrs.pin === pin)?.attrs.pad || pin
        const part = eagleSymbol(symbol, pinNumber, 0)
        const shifted = eagleSymbol(symbol, pinNumber, offset ? offset - part.top : 0)
        pins.push(...shifted.pins)
        draw.push(...shifted.draw)
        offset = shifted.next
      }
      if (!pins.length) continue
      const base = set.attrs.name.includes('*') ? set.attrs.name.replace('*', device.attrs.name || '') : devices.length > 1 && device.attrs.name ? `${set.attrs.name}_${device.attrs.name}` : set.attrs.name
      found.push(await saveUnique(base.replace(/[*?]/g, ''), {
        kind: 'symbol',
        name: base,
        prefix: (set.attrs.prefix || 'U').replace(/[^A-Za-z]/g, '') || 'U',
        footprint: packageIds.get(device.attrs.package) || '',
        desc: '',
        pins,
        draw
      }))
    }
  }
  return found
}

async function saveAll(defs) {
  const found = []
  for (const def of defs.slice(0, LIMIT)) found.push(await saveUnique(def.name, def))
  return found
}

async function importEasyEda(data, fileName) {
  const found = []
  for (const { symbol, footprint } of easyParts(data, fileName.replace(/\.[^.]*$/, '')).slice(0, LIMIT)) {
    const pack = footprint?.pads.length ? await saveUnique(footprint.name, footprint) : null
    if (pack) found.push(pack)
    if (symbol?.pins.length) found.push(await saveUnique(symbol.name, { ...symbol, footprint: pack?.id || '' }))
  }
  return found
}

async function importJson(text, fileName) {
  const data = JSON.parse(text)
  if (isEasyEda(data)) return importEasyEda(data, fileName)
  return saveAll(Array.isArray(data) ? data : [data])
}

export const FORMATS = ['KiCad .kicad_sym', 'KiCad .kicad_mod', 'old KiCad .lib .mod', 'Eagle / Fusion .lbr', 'EasyEDA .json', 'Agent Hub .json', '3D model .wrl']

export async function importParts(fileName, text) {
  const head = String(text || '').slice(0, 2000)
  let found
  try {
    if (/^#VRML/.test(head)) return { parts: [], model: await saveModel(fileName, text) }
    if (/\(kicad_symbol_lib/.test(head)) found = await importKicadSymbols(text)
    else if (/^\s*\((footprint|module)\s/.test(head)) found = await importKicadFootprint(text)
    else if (/<eagle[\s>]/.test(head)) found = await importEagle(text)
    else if (/^\s*[[{]/.test(head)) found = await importJson(text, fileName || '')
    else if (/^\s*EESchema-LIBRARY/.test(head)) found = await saveAll(oldSymbols(text))
    else if (/^\s*PCBNEW-LibModule/.test(head)) found = await saveAll(oldFootprints(text))
    else throw httpError(400, `Unknown format${fileName ? ` for ${fileName}` : ''}. Supported: ${FORMATS.join(', ')}`)
  } catch (error) {
    if (error.status) throw error
    throw httpError(400, `Import failed: ${error.message}`)
  }
  if (!found.length) throw httpError(400, 'No parts found in file')
  return { parts: found }
}
