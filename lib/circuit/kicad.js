import { round } from '../../public/circuit/core.js'

export function parse(text) {
  const tokens = text.match(/"(?:\\.|[^"\\])*"|\(|\)|[^\s()]+/g) || []
  let index = 0
  const read = () => {
    const token = tokens[index++]
    if (token !== '(') return token?.startsWith('"') ? token.slice(1, -1).replace(/\\(.)/g, '$1') : token
    const list = []
    while (index < tokens.length && tokens[index] !== ')') list.push(read())
    index++
    return list
  }
  return read()
}

const all = (node, tag) => node.filter(item => Array.isArray(item) && item[0] === tag)
const one = (node, tag) => all(node, tag)[0]
const numbers = node => (node || []).slice(1).map(Number)
const property = (node, name) => all(node, 'property').find(item => item[1] === name)?.[2] || ''

function shape(item, flip) {
  const point = tag => {
    const [x, y] = numbers(one(item, tag))
    return [x, round(y * flip)]
  }
  const kind = item[0].replace(/^fp_/, '')
  if (kind === 'line') return { t: 'line', pts: [point('start'), point('end')] }
  if (kind === 'arc' && one(item, 'mid')) return { t: 'arc', pts: [point('start'), point('mid'), point('end')] }
  if (kind === 'polyline' || kind === 'poly') return { t: 'line', pts: all(one(item, 'pts'), 'xy').map(([, x, y]) => [Number(x), round(Number(y) * flip)]) }
  if (kind === 'rectangle' || kind === 'rect') {
    const [a, b] = [point('start'), point('end')]
    return { t: 'rect', x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), w: round(Math.abs(b[0] - a[0])), h: round(Math.abs(b[1] - a[1])) }
  }
  if (kind === 'circle') {
    const center = point('center')
    const end = one(item, 'end') && point('end')
    return { t: 'circle', x: center[0], y: center[1], r: round(end ? Math.hypot(end[0] - center[0], end[1] - center[1]) : numbers(one(item, 'radius'))[0]) }
  }
  return null
}

function symbolPin(item) {
  const [x, y, angle = 0] = numbers(one(item, 'at'))
  const length = numbers(one(item, 'length'))[0] || 0
  const end = [x + length * Math.round(Math.cos(angle * Math.PI / 180)), -(y + length * Math.round(Math.sin(angle * Math.PI / 180)))]
  return { pin: { num: one(item, 'number')?.[1] || '', name: one(item, 'name')?.[1] || '', x, y: round(-y), type: item[1] }, lead: { t: 'line', pts: [[x, round(-y)], end.map(round)] } }
}

export function symbolDef(symbols, name, seen = new Set()) {
  const node = symbols.find(item => item[1] === name)
  if (!node || seen.has(name)) return null
  seen.add(name)
  const parent = one(node, 'extends')?.[1]
  const base = parent ? symbolDef(symbols, parent, seen) : null
  const meta = {
    kind: 'symbol',
    name,
    prefix: (property(node, 'Reference') || base?.prefix || 'U').replace(/[^A-Za-z]/g, '') || 'U',
    footprint: property(node, 'Footprint') ? `kicad:${property(node, 'Footprint')}` : base?.footprint || '',
    desc: property(node, 'Description') || property(node, 'ki_description') || base?.desc || ''
  }
  if (base) return { ...base, ...meta }
  const units = all(node, 'symbol').map(unit => ({ unit, number: Number(unit[1].split('_').at(-2)), style: Number(unit[1].split('_').at(-1)) })).filter(item => item.style < 2)
  const count = Math.max(1, ...units.map(item => item.number))
  const pins = []
  const draw = []
  let offset = 0
  for (let number = 1; number <= count; number++) {
    const members = units.filter(item => item.number === number || (item.number === 0 && number === 1))
    const found = members.flatMap(({ unit }) => all(unit, 'pin').map(symbolPin))
    const shapes = [...members.flatMap(({ unit }) => unit.filter(Array.isArray).map(item => item[0] === 'pin' ? null : shape(item, -1))).filter(Boolean), ...found.map(item => item.lead)]
    const heights = [...shapes.flatMap(item => item.pts?.map(point => point[1]) || [item.y - (item.r || 0), item.y + (item.h || item.r || 0)])]
    const move = number > 1 && heights.length ? offset - Math.min(...heights) : 0
    const shift = point => [point[0], round(point[1] + move)]
    pins.push(...found.map(item => ({ ...item.pin, y: round(item.pin.y + move) })))
    draw.push(...shapes.map(item => item.pts ? { ...item, pts: item.pts.map(shift) } : { ...item, y: round(item.y + move) }))
    offset = (heights.length ? Math.max(...heights) + move : offset) + 5.08
  }
  return { ...meta, pins, draw }
}

export function symbolsIn(text) {
  return all(parse(text), 'symbol')
}

export function footprintDef(text, name) {
  const node = parse(text)
  const pads = all(node, 'pad').map(item => {
    const [x, y, angle = 0] = numbers(one(item, 'at'))
    let [w, h] = numbers(one(item, 'size'))
    if (Math.abs(angle) % 180 === 90) [w, h] = [h, w]
    const hole = one(item, 'drill')?.slice(1).filter(value => typeof value === 'string').map(Number).filter(Number.isFinite) || []
    const drill = hole.length ? Math.min(...hole) : 0
    const slot = hole.length > 1 && hole[0] !== hole[1] && (Math.abs(angle) % 180 === 90 ? [hole[1], hole[0]] : hole)
    const pad = { num: String(item[1]), x, y, w, h, shape: item[3] === 'circle' ? 'circle' : item[3] === 'oval' ? 'oval' : 'rect' }
    return drill ? { ...pad, drill, ...(slot && { slot }) } : pad
  })
  const draw = node.filter(item => Array.isArray(item) && /^fp_(line|rect|circle|arc|poly)$/.test(item[0]) && one(item, 'layer')?.[1] === 'F.SilkS').map(item => shape(item, 1)).filter(Boolean)
  return { kind: 'footprint', name, desc: one(node, 'descr')?.[1] || '', pads, draw }
}
