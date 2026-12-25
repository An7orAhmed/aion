import { hasSymbol, symbolPath } from './symbols.js'

export const STROKES = ['pencil', 'brush', 'marker']
export const LINES = ['line', 'arrow']
export const BOXES = ['rect', 'ellipse', 'triangle', 'diamond']
export const FONT = 'ui-sans-serif, -apple-system, system-ui, sans-serif'
export const LINE_HEIGHT = 1.25
export const PAPERS = { white: '#ffffff', dark: '#15161a', none: '' }

const TYPES = new Set([...STROKES, ...LINES, ...BOXES, 'symbol', 'text', 'image'])
const FILLS = new Set(['none', 'soft', 'solid'])
const DATA_ID = 'aion-sketch'
const OLD_DATA_ID = 'agent-hub-sketch'
const MAX_SHAPES = 5000
const round = n => Math.round(n * 100) / 100
const escapeXml = text => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

let sequence = 0
export const newId = () => `${Date.now().toString(36)}${(++sequence).toString(36)}`

export const isStroke = shape => STROKES.includes(shape.type)
export const isLine = shape => LINES.includes(shape.type)

export const boxFrom = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) })

export function boundsOf(shape) {
  if (isLine(shape)) return boxFrom({ x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 })
  if (!isStroke(shape)) return { x: shape.x, y: shape.y, w: shape.w, h: shape.h }
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const [x, y] of shape.points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return { x: left, y: top, w: right - left, h: bottom - top }
}

export function unionBounds(shapes, withInk = false) {
  if (!shapes.length) return null
  const boxes = shapes.map(shape => {
    const box = boundsOf(shape)
    const ink = !withInk || ['text', 'image'].includes(shape.type) ? 0 : shape.type === 'arrow' ? headSize(shape) : shape.width
    return { left: box.x - ink, top: box.y - ink, right: box.x + box.w + ink, bottom: box.y + box.h + ink }
  })
  const x = Math.min(...boxes.map(box => box.left))
  const y = Math.min(...boxes.map(box => box.top))
  return { x, y, w: Math.max(...boxes.map(box => box.right)) - x, h: Math.max(...boxes.map(box => box.bottom)) - y }
}

const mapPoints = (shape, fx, fy) => {
  if (isStroke(shape)) return { ...shape, points: shape.points.map(([x, y, pressure]) => [fx(x), fy(y), pressure]) }
  if (isLine(shape)) return { ...shape, x1: fx(shape.x1), y1: fy(shape.y1), x2: fx(shape.x2), y2: fy(shape.y2) }
  const x = fx(shape.x)
  const y = fy(shape.y)
  return { ...shape, x, y, w: fx(shape.x + shape.w) - x, h: fy(shape.y + shape.h) - y }
}

export const moveShape = (shape, dx, dy) => mapPoints(shape, x => x + dx, y => y + dy)

export function scaleShape(shape, from, to) {
  const sx = from.w ? to.w / from.w : 1
  const sy = from.h ? to.h / from.h : 1
  const scaled = mapPoints(shape, x => to.x + (x - from.x) * sx, y => to.y + (y - from.y) * sy)
  return shape.type === 'text' ? { ...scaled, size: shape.size * sy } : scaled
}

const segmentDistance = (point, ax, ay, bx, by) => {
  const length = (bx - ax) ** 2 + (by - ay) ** 2
  const t = length ? Math.max(0, Math.min(1, ((point.x - ax) * (bx - ax) + (point.y - ay) * (by - ay)) / length)) : 0
  return Math.hypot(point.x - ax - t * (bx - ax), point.y - ay - t * (by - ay))
}

export function hits(shape, point, reach) {
  const near = reach + (shape.width || 0) / 2
  if (isLine(shape)) return segmentDistance(point, shape.x1, shape.y1, shape.x2, shape.y2) <= near
  if (isStroke(shape)) {
    return shape.points.some(([x, y], i) => {
      const [px, py] = shape.points[i - 1] || [x, y]
      return segmentDistance(point, px, py, x, y) <= near
    })
  }
  const { x, y, w, h } = shape
  if (point.x < x - near || point.x > x + w + near || point.y < y - near || point.y > y + h + near) return false
  if (!BOXES.includes(shape.type) || shape.fill !== 'none') return true
  if (shape.type === 'ellipse') {
    const reachX = (point.x - x - w / 2) / (w / 2 || 1)
    const reachY = (point.y - y - h / 2) / (h / 2 || 1)
    return Math.abs(Math.hypot(reachX, reachY) - 1) * Math.min(w, h) / 2 <= near
  }
  const corners = cornersOf(shape)
  return corners.some(([ax, ay], i) => segmentDistance(point, ax, ay, ...corners[(i + 1) % corners.length]) <= near)
}

function cornersOf({ type, x, y, w, h }) {
  if (type === 'triangle') return [[x + w / 2, y], [x + w, y + h], [x, y + h]]
  if (type === 'diamond') return [[x + w / 2, y], [x + w, y + h / 2], [x + w / 2, y + h], [x, y + h / 2]]
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
}

const smoothPath = points => {
  const [first] = points
  if (points.length < 3) {
    const last = points.at(-1)
    return `M${round(first[0])} ${round(first[1])}L${round(last[0] + (points.length === 1 ? 0.01 : 0))} ${round(last[1])}`
  }
  let path = `M${round(first[0])} ${round(first[1])}`
  for (let i = 1; i < points.length - 1; i++) {
    const [x, y] = points[i]
    const [nextX, nextY] = points[i + 1]
    path += `Q${round(x)} ${round(y)} ${round((x + nextX) / 2)} ${round((y + nextY) / 2)}`
  }
  const last = points.at(-1)
  return `${path}L${round(last[0])} ${round(last[1])}`
}

function brushPath({ points, width }) {
  if (points.length < 2) return ''
  const left = []
  const right = []
  points.forEach(([x, y, pressure], i) => {
    const [ax, ay] = points[Math.max(0, i - 1)]
    const [bx, by] = points[Math.min(points.length - 1, i + 1)]
    const length = Math.hypot(bx - ax, by - ay) || 1
    const taper = Math.min(1, (i + 1) / 6, (points.length - i) / 6)
    const half = Math.max(0.3, width * pressure * taper / 2)
    const nx = -(by - ay) / length * half
    const ny = (bx - ax) / length * half
    left.push([x + nx, y + ny])
    right.unshift([x - nx, y - ny])
  })
  return `${smoothPath(left)}${smoothPath(right).replace('M', 'L')}Z`
}

const headSize = shape => 8 + shape.width * 2.5

function arrowHead(shape) {
  const angle = Math.atan2(shape.y2 - shape.y1, shape.x2 - shape.x1)
  const wing = side => `${round(shape.x2 - headSize(shape) * Math.cos(angle + side))} ${round(shape.y2 - headSize(shape) * Math.sin(angle + side))}`
  return `M${wing(0.5)}L${round(shape.x2)} ${round(shape.y2)}L${wing(-0.5)}`
}

const fillAttrs = ({ fill, color }) => fill === 'none' ? 'fill="none"' : `fill="${color}" fill-opacity="${fill === 'soft' ? 0.18 : 1}"`

export function shapeSvg(shape) {
  const { type, color, width } = shape
  const ink = `stroke="${color}" stroke-width="${round(width || 0)}" stroke-linecap="round" stroke-linejoin="round"`
  if (type === 'brush' && shape.points.length > 1) return `<path d="${brushPath(shape)}" fill="${color}"/>`
  if (isStroke(shape)) return `<path d="${smoothPath(shape.points)}" fill="none" ${ink}${type === 'marker' ? ' stroke-opacity=".38"' : ''}/>`
  if (isLine(shape)) return `<path d="M${round(shape.x1)} ${round(shape.y1)}L${round(shape.x2)} ${round(shape.y2)}${type === 'arrow' ? arrowHead(shape) : ''}" fill="none" ${ink}/>`
  const { x, y, w, h } = shape
  if (type === 'rect') return `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" ${fillAttrs(shape)} ${ink}/>`
  if (type === 'ellipse') return `<ellipse cx="${round(x + w / 2)}" cy="${round(y + h / 2)}" rx="${round(w / 2)}" ry="${round(h / 2)}" ${fillAttrs(shape)} ${ink}/>`
  if (BOXES.includes(type)) return `<path d="M${cornersOf(shape).map(corner => corner.map(round).join(' ')).join('L')}Z" ${fillAttrs(shape)} ${ink}/>`
  if (type === 'symbol') {
    const scale = Math.sqrt(Math.abs(w * h)) / 24 || 1
    return `<g transform="translate(${round(x)} ${round(y)}) scale(${w / 24} ${h / 24})" color="${color}" fill="none" stroke="${color}" stroke-width="${round(width / scale)}" stroke-linecap="round" stroke-linejoin="round">${symbolPath(shape.name)}</g>`
  }
  if (type === 'text') {
    const lines = shape.text.split('\n').map((line, i) => `<tspan x="${round(x)}" y="${round(y + shape.size * (i * LINE_HEIGHT + 0.95))}">${escapeXml(line) || ' '}</tspan>`).join('')
    return `<text font-family="${FONT}" font-size="${round(shape.size)}" fill="${color}" style="white-space:pre">${lines}</text>`
  }
  return `<image x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" preserveAspectRatio="none" href="${escapeXml(shape.href)}"/>`
}

export function sketchSvg(shapes, { paper = 'white', padding = 24, editable = true } = {}) {
  const box = unionBounds(shapes, true) || { x: 0, y: 0, w: 1, h: 1 }
  const x = Math.floor(box.x - padding)
  const y = Math.floor(box.y - padding)
  const width = Math.ceil(box.w + padding * 2)
  const height = Math.ceil(box.h + padding * 2)
  const data = editable ? `<metadata id="${DATA_ID}">${escapeXml(JSON.stringify({ paper, shapes }))}</metadata>` : ''
  const back = PAPERS[paper] ? `<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${PAPERS[paper]}"/>` : ''
  return { width, height, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${width} ${height}" width="${width}" height="${height}">${data}${back}${shapes.map(shapeSvg).join('')}</svg>` }
}

const isNumber = value => typeof value === 'number' && Number.isFinite(value)
const positive = (value, fallback) => isNumber(value) && value > 0 ? value : fallback

function cleanShape(raw) {
  if (!raw || !TYPES.has(raw.type)) return null
  const shape = {
    id: newId(),
    type: raw.type,
    color: /^#[\da-f]{6}$/i.test(raw.color) ? raw.color : '#111111',
    width: positive(raw.width, 3)
  }
  if (isStroke(shape)) {
    const points = (Array.isArray(raw.points) ? raw.points : []).filter(point => Array.isArray(point) && isNumber(point[0]) && isNumber(point[1]))
    return points.length ? { ...shape, points: points.map(([x, y, pressure]) => [x, y, positive(pressure, 1)]) } : null
  }
  const keys = isLine(shape) ? ['x1', 'y1', 'x2', 'y2'] : ['x', 'y', 'w', 'h']
  if (!keys.every(key => isNumber(raw[key]))) return null
  for (const key of keys) shape[key] = raw[key]
  if (BOXES.includes(shape.type)) return { ...shape, fill: FILLS.has(raw.fill) ? raw.fill : 'none' }
  if (shape.type === 'symbol') return hasSymbol(raw.name) ? { ...shape, name: raw.name } : null
  if (shape.type === 'text') return { ...shape, text: String(raw.text || ''), size: positive(raw.size, 20) }
  if (shape.type === 'image') return /^data:image\//.test(raw.href) ? { ...shape, href: raw.href } : null
  return shape
}

export function cleanSketch(raw) {
  if (!Array.isArray(raw?.shapes)) return null
  return {
    paper: raw.paper in PAPERS ? raw.paper : 'white',
    shapes: raw.shapes.slice(0, MAX_SHAPES).map(cleanShape).filter(Boolean)
  }
}

export function readSketch(svgText) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  const data = (doc.getElementById(DATA_ID) || doc.getElementById(OLD_DATA_ID))?.textContent
  if (!data) return null
  try {
    return cleanSketch(JSON.parse(data))
  } catch {
    return null
  }
}
