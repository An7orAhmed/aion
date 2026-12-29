import { add, clamp, cross, dot, joinBounds, randomFrom, scaled, sub, unit } from './math.js'
import { sizeOf } from './spec.js'

export const STRIDE = 11
const ROUND_STEPS = 4
const AROUND = 56
const SHARP = 0.8
const INK_HEIGHT = 150
const INK_WIDE = 1500

const corner = (list, p, n, uv = [-1, -1], color = [1, 1, 1]) => list.push(p[0], p[1], p[2], n[0], n[1], n[2], uv[0], uv[1], color[0], color[1], color[2])
const quad = (list, a, b, c, d) => {
  for (const item of [a, b, c, a, c, d]) corner(list, ...item)
}

function roundedBox([w, h, d], round) {
  const half = [w / 2, h / 2, d / 2]
  const r = clamp(round, 0.0001, Math.min(...half) * 0.999)
  const list = []
  const edges = half.map(side => {
    const arc = Array.from({ length: ROUND_STEPS + 1 }, (_, i) => side - r + r * Math.tan(i / ROUND_STEPS * Math.PI / 4))
    return [...arc.map(value => -value).reverse(), ...arc]
  })
  for (let axis = 0; axis < 3; axis++) {
    const [u, v] = [(axis + 1) % 3, (axis + 2) % 3]
    for (const side of [-1, 1]) {
      const at = (i, j) => {
        const p = [0, 0, 0]
        p[axis] = side * half[axis]
        p[u] = edges[u][i]
        p[v] = edges[v][j]
        const inner = p.map((value, k) => clamp(value, -(half[k] - r), half[k] - r))
        const n = unit(sub(p, inner))
        const point = add(inner, scaled(n, r))
        return [point, n, axis === 2 && side > 0 ? [point[0] / w + 0.5, point[1] / h + 0.5] : undefined]
      }
      for (let i = 0; i < edges[u].length - 1; i++) for (let j = 0; j < edges[v].length - 1; j++) quad(list, at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1))
    }
  }
  return list
}

function revolve(profile, around = AROUND) {
  const list = []
  const points = profile.filter((point, i) => !i || Math.hypot(point[0] - profile[i - 1][0], point[1] - profile[i - 1][1]) > 1e-7)
  const normals = points.slice(1).map((point, i) => unit([point[1] - points[i][1], -(point[0] - points[i][0]), 0]))
  const joined = (i, k) => normals[k] && dot(normals[i], normals[k]) > SHARP ? unit(add(normals[i], normals[k])) : normals[i]
  const spun = ([x, y], n, turn) => [[x * Math.cos(turn), y, x * Math.sin(turn)], [n[0] * Math.cos(turn), n[1], n[0] * Math.sin(turn)]]
  for (let i = 0; i < normals.length; i++) {
    const [low, high] = [joined(i, i - 1), joined(i, i + 1)]
    for (let s = 0; s < around; s++) {
      const [a, b] = [s, s + 1].map(step => step / around * 2 * Math.PI)
      quad(list, spun(points[i], low, a), spun(points[i], low, b), spun(points[i + 1], high, b), spun(points[i + 1], high, a))
    }
  }
  return list
}

const arcOf = (x, y, r, from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => {
  const turn = from + (to - from) * i / steps
  return [x + r * Math.cos(turn), y + r * Math.sin(turn)]
})
const QUARTER = Math.PI / 2
const ballProfile = steps => arcOf(0, 0, 0.5, -QUARTER, QUARTER, steps).map(([x, y]) => [Math.max(0, x), y])

function drum(wide, tall, round, top = 1) {
  const [low, high] = [wide / 2, wide / 2 * top]
  const r = clamp(round, 0.0001, Math.min(low, tall / 2) * 0.98)
  const tip = high > r ? arcOf(high - r, tall - r, r, 0, QUARTER, ROUND_STEPS) : [[high, tall]]
  return [[0, 0], ...arcOf(low - r, r, r, -QUARTER, 0, ROUND_STEPS), ...tip, [0, tall]]
}

function donut(thick) {
  const list = []
  const [ring, r] = [0.5 - thick / 2, thick / 2]
  const at = (a, b) => [[(ring + r * Math.cos(b)) * Math.cos(a), r * Math.sin(b), (ring + r * Math.cos(b)) * Math.sin(a)], [Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a)]]
  const step = (i, count) => i / count * 2 * Math.PI
  for (let i = 0; i < 72; i++) for (let j = 0; j < 24; j++) quad(list, at(step(i, 72), step(j, 24)), at(step(i + 1, 72), step(j, 24)), at(step(i + 1, 72), step(j + 1, 24)), at(step(i, 72), step(j + 1, 24)))
  return list
}

function stone(seed) {
  const random = randomFrom(seed)
  const waves = Array.from({ length: 14 }, (_, i) => ({ dir: unit([random() - 0.5, random() - 0.5, random() - 0.5]), pace: 2 + i * 0.75, phase: random() * 6.28, power: 0.16 / (1 + i * 0.45) }))
  const place = (a, b) => {
    const dir = [Math.cos(b) * Math.cos(a), Math.sin(b), Math.cos(b) * Math.sin(a)]
    return scaled(dir, 0.5 * (1 + waves.reduce((sum, { dir: way, pace, phase, power }) => sum + power * Math.sin(dot(dir, way) * pace + phase), 0)))
  }
  const at = (a, b) => {
    const e = 0.02
    const safe = clamp(b, -QUARTER + 0.03, QUARTER - 0.03)
    const n = unit(cross(sub(place(a, safe + e), place(a, safe - e)), sub(place(a + e, safe), place(a - e, safe))))
    const point = place(a, b)
    return [point, dot(n, point) < 0 ? scaled(n, -1) : n]
  }
  const [wide, tall] = [40, 22]
  const list = []
  const grid = Array.from({ length: wide + 1 }, (_, i) => Array.from({ length: tall + 1 }, (_, j) => at(i % wide / wide * 2 * Math.PI, (j / tall - 0.5) * Math.PI)))
  for (let i = 0; i < wide; i++) for (let j = 0; j < tall; j++) quad(list, grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])
  return list
}

function pipe(points, thick) {
  const list = []
  const bent = points.length < 3 ? points : points.slice(0, -1).flatMap((point, i) => Array.from({ length: 10 }, (_, s) => {
    const [a, b, c, d] = [points[Math.max(0, i - 1)], point, points[i + 1], points[Math.min(points.length - 1, i + 2)]]
    const u = s / 10
    return b.map((value, k) => 0.5 * (2 * value + (c[k] - a[k]) * u + (2 * a[k] - 5 * value + 4 * c[k] - d[k]) * u * u + (3 * value - a[k] - 3 * c[k] + d[k]) * u * u * u))
  })).concat([points.at(-1)])
  let side = null
  const rings = bent.map((point, i) => {
    const along = unit(sub(bent[Math.min(bent.length - 1, i + 1)], bent[Math.max(0, i - 1)]))
    const guess = side || (Math.abs(along[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0])
    side = unit(sub(guess, scaled(along, dot(guess, along))))
    const other = cross(along, side)
    return Array.from({ length: 21 }, (_, s) => {
      const turn = s / 20 * 2 * Math.PI
      const n = add(scaled(side, Math.cos(turn)), scaled(other, Math.sin(turn)))
      return [add(point, scaled(n, thick / 2)), n]
    })
  })
  for (let i = 0; i < rings.length - 1; i++) for (let s = 0; s < 20; s++) quad(list, rings[i][s], rings[i + 1][s], rings[i + 1][s + 1], rings[i][s + 1])
  for (const [i, way] of [[0, -1], [rings.length - 1, 1]]) {
    const next = bent[i - way] || bent[i]
    const n = unit(sub(bent[i], next))
    for (let s = 0; s < 20; s++) for (const p of [bent[i], rings[i][s][0], rings[i][s + 1][0]]) corner(list, p, n)
  }
  return list
}

function panelPath(wide, tall, radius) {
  const r = clamp(radius, 0, Math.min(wide, tall) / 2 * 0.999)
  const path = new Path2D()
  path.roundRect(0, 0, wide, tall, r)
  return path
}

function inkOf(draw, wide, tall) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(wide) + 4
  canvas.height = Math.ceil(tall) + 4
  const pen = canvas.getContext('2d', { willReadFrequently: true })
  pen.translate(2, 2)
  draw(pen)
  const { data } = pen.getImageData(0, 0, canvas.width, canvas.height)
  const ink = new Float32Array(canvas.width * canvas.height)
  for (let i = 0; i < ink.length; i++) ink[i] = data[i * 4 + 3] / 255
  return { ink, wide: canvas.width, tall: canvas.height }
}

function solidOf({ ink, wide, tall }, unitSize, depth, bevel) {
  const list = []
  const at = (x, y) => x < 0 || y < 0 || x >= wide || y >= tall ? 0 : ink[y * wide + x]
  const slope = (x, y) => {
    const [i, j] = [Math.round(x), Math.round(y)]
    let [gx, gy] = [0, 0]
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) {
      const value = at(i + a, j + b) / (1 + a * a + b * b)
      gx += a * value
      gy += b * value
    }
    return unit([-gx, gy, 0])
  }
  const flat = ([x, y]) => [x * unitSize, -y * unitSize, 0]
  const face = points => {
    for (let i = 1; i < points.length - 1; i++) {
      for (const [z, n] of [[depth, 1], [0, -1]]) for (const p of [points[0], points[i], points[i + 1]]) corner(list, [p[0] * unitSize, -p[1] * unitSize, z], [0, 0, n], n > 0 ? [p[0], p[1]] : undefined)
    }
  }
  const wall = (a, b) => {
    const rows = [a, b].map(point => {
      const n = slope(...point)
      const base = flat(point)
      const out = add(base, scaled(n, bevel))
      const place = (from, z) => [from[0], from[1], z]
      return [[place(base, 0), unit([n[0], n[1], -1])], [place(out, bevel), n], [place(out, depth - bevel), n], [place(base, depth), unit([n[0], n[1], 1])]]
    })
    for (let i = 0; i < 3; i++) quad(list, rows[0][i], rows[1][i], rows[1][i + 1], rows[0][i + 1])
  }
  for (let y = 0; y < tall - 1; y++) {
    let run = -1
    for (let x = 0; x < wide; x++) {
      const values = x < wide - 1 ? [at(x, y), at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)] : [0, 0, 0, 0]
      const inside = values.filter(value => value > 0.5).length
      if (inside === 4) {
        if (run < 0) run = x
        continue
      }
      if (run >= 0) face([[run, y], [x, y], [x, y + 1], [run, y + 1]])
      run = -1
      if (!inside) continue
      const spots = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]]
      const shape = []
      const cuts = []
      for (let i = 0; i < 4; i++) {
        const k = (i + 1) % 4
        if (values[i] > 0.5) shape.push(spots[i])
        if (values[i] > 0.5 === values[k] > 0.5) continue
        const part = (0.5 - values[i]) / (values[k] - values[i])
        const cut = [spots[i][0] + (spots[k][0] - spots[i][0]) * part, spots[i][1] + (spots[k][1] - spots[i][1]) * part]
        shape.push(cut)
        cuts.push(cut)
      }
      face(shape)
      for (let i = 0; i + 1 < cuts.length; i += 2) wall(cuts[i], cuts[i + 1])
    }
  }
  return list
}

function lettering(text, font) {
  const css = `700 ${INK_HEIGHT}px ${font ? `"${font.replace(/["\\]/g, '')}", ` : ''}"Avenir Next", "Kohinoor Bangla", system-ui, sans-serif`
  const ruler = document.createElement('canvas').getContext('2d')
  ruler.font = css
  const { width, actualBoundingBoxAscent: up, actualBoundingBoxDescent: down, actualBoundingBoxLeft: left, actualBoundingBoxRight: right } = ruler.measureText(text)
  const small = Math.min(1, INK_WIDE / width)
  return inkOf(pen => {
    pen.scale(small, small)
    pen.font = css
    pen.fillText(text, left, up)
  }, (left + right) * small, (up + down) * small)
}

function cutOut(path) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  line.setAttribute('d', path)
  svg.append(line)
  document.body.append(svg)
  const { x, y, width, height } = line.getBBox()
  svg.remove()
  if (!(width > 0 && height > 0)) throw new Error('An SVG path has no area')
  const zoom = 420 / Math.max(width, height)
  return inkOf(pen => {
    pen.scale(zoom, zoom)
    pen.translate(-x, -y)
    pen.fill(new Path2D(path))
  }, width * zoom, height * zoom)
}

function boundsOfList(list) {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (let i = 0; i < list.length; i += STRIDE) {
    for (let k = 0; k < 3; k++) {
      low[k] = Math.min(low[k], list[i + k])
      high[k] = Math.max(high[k], list[i + k])
    }
  }
  return [low, high]
}

function fitted(list, wanted, { keepsPlace = false, hasUv = false } = {}) {
  const [low, high] = boundsOfList(list)
  const size = sub(high, low)
  const scale = size.map((side, i) => wanted?.[i] && side > 1e-9 ? wanted[i] / side : 1)
  const from = keepsPlace ? [0, 0, 0] : [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2]
  const data = new Float32Array(list)
  for (let i = 0; i < data.length; i += STRIDE) {
    if (hasUv && data[i + 6] >= 0) {
      data[i + 6] = clamp((data[i] - low[0]) / size[0])
      data[i + 7] = clamp((data[i + 1] - low[1]) / size[1])
    }
    const n = unit([data[i + 3] / scale[0], data[i + 4] / scale[1], data[i + 5] / scale[2]])
    for (let k = 0; k < 3; k++) {
      data[i + k] = (data[i + k] - from[k]) * scale[k]
      data[i + 3 + k] = n[k]
    }
  }
  return { data, bounds: boundsOfList(data), count: data.length / STRIDE }
}

const evenly = (natural, size) => typeof size === 'number' ? size / natural : null

export function shapeOf(thing, models) {
  const { shape, size, round } = thing
  const sides = sizeOf(size, shape === 'panel' ? [1.6, 0.9, 0.04] : [1, 1, 1])
  const small = Math.min(...sides)
  if (shape === 'box') return fitted(roundedBox(sides, round ?? small * 0.05), sides)
  if (shape === 'sphere') return fitted(revolve(ballProfile(28)), sides)
  if (shape === 'cylinder') return fitted(revolve(drum(sides[0], sides[1], round ?? small * 0.05)), sides)
  if (shape === 'cone') return fitted(revolve(drum(sides[0], sides[1], round ?? small * 0.03, thing.top ?? 0)), sides)
  if (shape === 'capsule') {
    const r = Math.min(sides[0], sides[1]) / 2
    return fitted(revolve([...arcOf(0, r, r, -QUARTER, 0, 12), ...arcOf(0, sides[1] - r, r, 0, QUARTER, 12)].map(([x, y]) => [Math.max(0, x), y])), sides)
  }
  if (shape === 'torus') return fitted(donut(clamp((thing.thick ?? (Array.isArray(size) ? sides[1] : sides[0] * 0.25)) / sides[0], 0.01, 0.49)), Array.isArray(size) ? sides : [sides[0], thing.thick ?? sides[0] * 0.25, sides[0]])
  if (shape === 'rock') return fitted(stone(7), sides)
  if (shape === 'lathe') return fitted(revolve(thing.profile, 72), Array.isArray(size) ? sides : null)
  if (shape === 'tube') return fitted(pipe(thing.path, thing.thick ?? 0.05), null, { keepsPlace: true })
  if (shape === 'panel') {
    const zoom = 420 / Math.max(sides[0], sides[1])
    const [wide, tall] = [sides[0] * zoom, sides[1] * zoom]
    const path = panelPath(wide, tall, (thing.corner ?? Math.min(sides[0], sides[1]) * 0.05) * zoom)
    return fitted(solidOf(inkOf(pen => pen.fill(path), wide, tall), 1 / zoom, sides[2], sides[2] * 0.18), sides, { hasUv: true })
  }
  if (shape === 'text') {
    const ink = lettering(thing.text, thing.font)
    const tall = Array.isArray(size) ? sides[1] : size ?? 1
    const depth = Array.isArray(size) ? sides[2] : thing.thick ?? tall * 0.22
    return fitted(solidOf(ink, tall / (ink.tall - 4), depth, Math.min(depth * 0.2, tall * 0.014)), Array.isArray(size) ? sides : null)
  }
  if (shape === 'extrude') {
    const ink = cutOut(thing.path)
    const [wide, tall] = [ink.wide - 4, ink.tall - 4]
    const zoom = evenly(Math.max(wide, tall), size ?? 1)
    const whole = zoom ? [wide * zoom, tall * zoom, thing.thick ?? size * 0.2] : sides
    return fitted(solidOf(ink, whole[1] / tall, whole[2], Math.min(round ?? whole[2] * 0.06, whole[2] * 0.4)), whole, { hasUv: true })
  }
  if (shape === 'raw') return fitted(models[thing.file], null, { keepsPlace: true })
  const list = models[thing.file]
  const [low, high] = boundsOfList(list)
  const zoom = evenly(Math.max(...sub(high, low)), size ?? 1)
  return fitted(list, zoom ? sub(high, low).map(side => side * zoom) : sides)
}

export const meshKey = thing => JSON.stringify(['shape', 'size', 'round', 'corner', 'top', 'thick', 'profile', 'path', 'text', 'font', 'file'].map(key => thing[key]))
export const wholeOf = list => joinBounds(list)
