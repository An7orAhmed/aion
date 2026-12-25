import { round } from '../../public/circuit/core.js'

const UNIT = 0.254
const PIN_TYPES = ['passive', 'input', 'output', 'bidirectional', 'power_in']
const [TOP, BOTTOM, TOP_SILK, MULTI] = [1, 2, 3, 11]

const numbersIn = text => (String(text || '').match(/-?\d*\.?\d+(?:e-?\d+)?/gi) || []).map(Number)
const pairsOf = values => Array.from({ length: Math.floor(values.length / 2) }, (_, index) => [values[index * 2], values[index * 2 + 1]])

function arcMiddle([x1, y1], [rx, ry, , large, sweep], [x2, y2]) {
  const half = Math.hypot(x2 - x1, y2 - y1) / 2
  const radius = Math.max((rx + ry) / 2, half)
  const lift = radius + (large ? 1 : -1) * Math.sqrt(Math.max(0, radius * radius - half * half))
  const way = sweep ? 1 : -1
  return half ? [(x1 + x2) / 2 + way * (y2 - y1) / half / 2 * lift, (y1 + y2) / 2 - way * (x2 - x1) / half / 2 * lift] : [x1, y1]
}

function pathShapes(path, at) {
  const shapes = []
  let here = [0, 0]
  let start = here
  let run = []
  const flush = () => {
    if (run.length > 1) shapes.push({ t: 'line', pts: run.map(at) })
    run = []
  }
  for (const [, letter, body] of String(path || '').matchAll(/([a-z])([^a-z]*)/gi)) {
    const values = numbersIn(body)
    const isRelative = letter === letter.toLowerCase()
    const from = ([x, y]) => isRelative ? [here[0] + x, here[1] + y] : [x, y]
    const go = point => {
      if (!run.length) run = [here]
      run.push(point)
      here = point
    }
    const kind = letter.toUpperCase()
    if (kind === 'M') {
      flush()
      pairsOf(values).forEach((pair, index) => index ? go(from(pair)) : (here = start = from(pair)))
    } else if (kind === 'L') pairsOf(values).forEach(pair => go(from(pair)))
    else if (kind === 'H') values.forEach(x => go([isRelative ? here[0] + x : x, here[1]]))
    else if (kind === 'V') values.forEach(y => go([here[0], isRelative ? here[1] + y : y]))
    else if (kind === 'Z') go(start)
    else if (kind === 'A') for (let index = 0; index + 6 < values.length; index += 7) {
      flush()
      const end = from([values[index + 5], values[index + 6]])
      shapes.push({ t: 'arc', pts: [here, arcMiddle(here, values.slice(index, index + 5), end), end].map(at) })
      here = end
    }
  }
  flush()
  return shapes
}

function originOf({ head = {} }) {
  const [ox, oy] = [Number(head.x) || 0, Number(head.y) || 0]
  return ([x, y]) => [round((x - ox) * UNIT), round((y - oy) * UNIT)]
}

const lineOf = (points, at, isClosed) => points.length > 1 ? [{ t: 'line', pts: (isClosed ? [...points, points[0]] : points).map(at) }] : []
const circleOf = (x, y, r, at) => {
  const [cx, cy] = at([Number(x), Number(y)])
  return { t: 'circle', x: cx, y: cy, r: round(Number(r) * UNIT) }
}
const rectOf = (x, y, w, h, at) => {
  const [left, top] = at([Number(x), Number(y)])
  return { t: 'rect', x: left, y: top, w: round(Number(w) * UNIT), h: round(Number(h) * UNIT) }
}

function symbolShape(text, at) {
  const [tag, ...f] = text.split('~')
  if (tag === 'R') return [rectOf(f[0], f[1], f[4], f[5], at)]
  if (tag === 'E' || tag === 'C') return [circleOf(f[0], f[1], f[2], at)]
  if (tag === 'PL' || tag === 'PG') return lineOf(pairsOf(numbersIn(f[0])), at, tag === 'PG')
  if (tag === 'PT' || tag === 'A') return pathShapes(f[0], at)
  return []
}

export function easySymbol(data, name) {
  const at = originOf(data)
  const params = data.head?.c_para || {}
  const pins = []
  const draw = []
  for (const text of data.shape || []) {
    if (!text.startsWith('P~')) {
      draw.push(...symbolShape(text, at))
      continue
    }
    const [head, , path = '', label = '', number = ''] = text.split('^^').map(piece => piece.split('~'))
    const [x, y] = at([Number(head[4]), Number(head[5])])
    pins.push({ num: number[4] || head[3], name: label[4] || '', x, y, type: PIN_TYPES[Number(head[2])] || 'passive' })
    draw.push(...pathShapes(path[0], at))
  }
  return { kind: 'symbol', name: params.name || name, prefix: String(params.pre || 'U').replace(/[^A-Za-z]/g, '') || 'U', footprint: '', desc: '', pins, draw }
}

function easyPad(f, at) {
  const [shape, cx, cy, width, height, layer, , num, hole, points, rotation, , holeLength] = f
  if (![TOP, BOTTOM, MULTI].includes(Number(layer))) return null
  let [x, y, w, h] = [cx, cy, width, height].map(Number)
  const corners = shape === 'POLYGON' ? pairsOf(numbersIn(points)) : []
  if (corners.length > 2) {
    const [xs, ys] = [0, 1].map(side => corners.map(corner => corner[side]))
    ;[w, h] = [Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)]
    ;[x, y] = [(Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2]
  } else if (Math.round(Number(rotation) / 90) % 2) [w, h] = [h, w]
  const drill = round(Number(hole) * 2 * UNIT)
  const long = round(Number(holeLength) * UNIT)
  const [px, py] = at([x, y])
  const pad = { num: String(num || ''), x: px, y: py, w: round(w * UNIT), h: round(h * UNIT), shape: { ELLIPSE: w === h ? 'circle' : 'oval', OVAL: 'oval' }[shape] || 'rect' }
  return { ...pad, ...(drill > 0 && { drill }), ...(drill > 0 && long > drill && { slot: w >= h ? [long, drill] : [drill, long] }) }
}

export function easyFootprint(data, name) {
  const at = originOf(data)
  const pads = []
  const draw = []
  for (const text of data.shape || []) {
    const [tag, ...f] = text.split('~')
    if (tag === 'PAD') pads.push(easyPad(f, at))
    else if (tag === 'HOLE') {
      const { x, y, r } = circleOf(f[0], f[1], f[2], at)
      pads.push({ num: '', x, y, w: round(r * 2), h: round(r * 2), shape: 'circle', drill: round(r * 2) })
    } else if (tag === 'TRACK' && Number(f[1]) === TOP_SILK) draw.push(...lineOf(pairsOf(numbersIn(f[3])), at))
    else if (tag === 'ARC' && Number(f[1]) === TOP_SILK) draw.push(...pathShapes(f[3], at))
    else if (tag === 'CIRCLE' && Number(f[4]) === TOP_SILK) draw.push(circleOf(f[0], f[1], f[2], at))
    else if (tag === 'RECT' && Number(f[4]) === TOP_SILK) draw.push(rectOf(f[0], f[1], f[2], f[3], at))
  }
  return { kind: 'footprint', name: data.head?.c_para?.package || name, desc: '', pads: pads.filter(Boolean), draw }
}

const read = value => typeof value === 'string' ? JSON.parse(value) : value

export function easyParts(json, fallback) {
  const list = (Array.isArray(json) ? json : [json]).map(item => item.result || item)
  return list.flatMap(item => {
    const data = read(item.dataStr) || item
    const type = Number(item.docType || data.head?.docType)
    const name = item.title || fallback
    if (type === 4) return [{ footprint: easyFootprint(data, name) }]
    if (type !== 2) return []
    const pack = item.packageDetail
    return [{ symbol: easySymbol(data, name), ...(pack?.dataStr && { footprint: easyFootprint(read(pack.dataStr), pack.title || name) }) }]
  })
}

export const isEasyEda = json => {
  const item = Array.isArray(json) ? json[0] : json
  const data = item?.result || item
  return Boolean(data && (data.dataStr || data.head?.docType && Array.isArray(data.shape)))
}
