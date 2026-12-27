import { pinsOf } from './core.js'
import { outlinePolygon, pointInPolygon } from './geometry.js'
import { show } from './signals.js'

const GRAVITY = 9.80665
const INCH = 25.4
const FR4 = { modulus: 22e9, poisson: 0.15, density: 1850 }
const COPPER = 8960
const SOFTENS = 0.001
const DEGREE = 12
const CELLS = 72
const STIFF = 1e5
const POURED = 0.8
const SPARSE = 0.2
const PART_DENSITY = 2000
const PART_HEIGHT = 3
const BIG = 400
const CLOSE = 0.7
const MIN_SHARE = 0.1
const HOLE = /mount|hole/i
const KINDS = [[/bga/i, 1.75], [/qfn|dfn|lcc|lga|wroom|wrover|esp-|castell|supermini/i, 2.25], [/dip|pga|sip|tht/i, 1]]
const SIMPLE = /^(R|C|D|L|F|FB|W|JP)\d/i

export const MOUNTS = ['holes', 'edges']
export const isHole = part => /^(H|MH)\d/i.test(part.ref) && HOLE.test(part.footprint || '') || /mountinghole/i.test(part.footprint || '')

function legendre(x) {
  const [value, slope, bend] = [[1, x], [0, 1], [0, 0]]
  for (let n = 1; n < DEGREE; n++) {
    value.push(((2 * n + 1) * x * value[n] - n * value[n - 1]) / (n + 1))
    slope.push(slope[n - 1] + (2 * n + 1) * value[n])
    bend.push(bend[n - 1] + (2 * n + 1) * slope[n])
  }
  return { value, slope, bend }
}

const TERMS = Array.from({ length: DEGREE + 1 }, (_, i) => Array.from({ length: DEGREE + 1 - i }, (_, j) => [i, j])).flat()

function cholesky(matrix, size) {
  const lower = new Float64Array(matrix)
  for (let column = 0; column < size; column++) for (let row = column; row < size; row++) {
    let sum = lower[row * size + column]
    for (let k = 0; k < column; k++) sum -= lower[row * size + k] * lower[column * size + k]
    if (row === column) {
      if (!(sum > 0)) return null
      lower[row * size + row] = Math.sqrt(sum)
    } else lower[row * size + column] = sum / lower[column * size + column]
  }
  return target => {
    const out = Float64Array.from(target)
    for (let row = 0; row < size; row++) {
      for (let k = 0; k < row; k++) out[row] -= lower[row * size + k] * out[k]
      out[row] /= lower[row * size + row]
    }
    for (let row = size - 1; row >= 0; row--) {
      for (let k = row + 1; k < size; k++) out[row] -= lower[k * size + row] * out[k]
      out[row] /= lower[row * size + row]
    }
    return out
  }
}

export function plateMode({ outline, rigidity, poisson, areaMass, masses = [], supports }) {
  const { x, y, w, h } = outline
  const size = TERMS.length
  const [stiffness, inertia] = [new Float64Array(size * size), new Float64Array(size * size)]
  const [sx, sy] = [2000 / w, 2000 / h]
  const shape = (px, py) => {
    const [across, along] = [legendre(2 * (px - x) / w - 1), legendre(2 * (py - y) / h - 1)]
    return { across, along, value: TERMS.map(([i, j]) => across.value[i] * along.value[j]) }
  }
  const addOuter = (matrix, one, other, weight) => {
    for (let row = 0; row < size; row++) {
      const part = one[row] * weight
      if (part) for (let column = 0; column <= row; column++) matrix[row * size + column] += part * other[column]
    }
  }
  const polygon = outlinePolygon(outline)
  const [stepX, stepY] = [w / CELLS, h / CELLS]
  const cell = stepX * stepY / 1e6
  for (let row = 0; row < CELLS; row++) for (let column = 0; column < CELLS; column++) {
    const at = [x + (column + 0.5) * stepX, y + (row + 0.5) * stepY]
    if (!pointInPolygon(at, polygon)) continue
    const { across, along, value } = shape(...at)
    const xx = TERMS.map(([i, j]) => across.bend[i] * along.value[j] * sx * sx)
    const yy = TERMS.map(([i, j]) => across.value[i] * along.bend[j] * sy * sy)
    const xy = TERMS.map(([i, j]) => across.slope[i] * along.slope[j] * sx * sy)
    const sum = xx.map((item, index) => item + yy[index])
    addOuter(stiffness, sum, sum, rigidity * poisson * cell)
    for (const part of [xx, yy]) addOuter(stiffness, part, part, rigidity * (1 - poisson) * cell)
    addOuter(stiffness, xy, xy, 2 * rigidity * (1 - poisson) * cell)
    addOuter(inertia, value, value, areaMass * cell)
  }
  for (const { at, kg } of masses) {
    const { value } = shape(...at)
    addOuter(inertia, value, value, kg)
  }
  const spring = STIFF * rigidity / (Math.min(w, h) / 1000) ** 2
  for (const at of supports) {
    const { value } = shape(...at)
    addOuter(stiffness, value, value, spring)
  }
  for (const matrix of [stiffness, inertia]) for (let row = 0; row < size; row++) for (let column = 0; column < row; column++) matrix[column * size + row] = matrix[row * size + column]
  const solve = cholesky(stiffness, size)
  if (!solve) return null
  const times = vector => Float64Array.from({ length: size }, (_, row) => {
    let sum = 0
    for (let k = 0; k < size; k++) sum += inertia[row * size + k] * vector[k]
    return sum
  })
  let vector = Float64Array.from({ length: size }, (_, index) => 1 / (1 + index))
  let before = 0
  for (let round = 0; round < 400; round++) {
    const next = solve(times(vector))
    const image = times(next)
    const norm = Math.sqrt(next.reduce((sum, value, index) => sum + value * image[index], 0))
    vector = next.map(value => value / norm)
    if (Math.abs(norm - before) < 1e-10 * norm) break
    before = norm
  }
  const bent = solve(times(vector))
  const image = times(vector)
  const squared = 1 / bent.reduce((sum, value, index) => sum + value * image[index], 0)
  const moved = (px, py) => Math.abs(shape(px, py).value.reduce((sum, value, index) => sum + value * vector[index], 0))
  let most = 0
  for (let row = 0; row <= 40; row++) for (let column = 0; column <= 40; column++) {
    const at = [x + column / 40 * w, y + row / 40 * h]
    if (row % 40 === 0 || column % 40 === 0 || pointInPolygon(at, polygon)) most = Math.max(most, moved(...at))
  }
  return { hertz: Math.sqrt(squared) / 2 / Math.PI, share: (px, py) => moved(px, py) / most }
}

export function boardMotion(hertz, { psd = 0, sine = 0 }) {
  const gain = Math.sqrt(hertz)
  const random = 3 * Math.sqrt(Math.PI / 2 * hertz * gain * psd)
  const g = Math.max(random, sine * gain)
  return { g, mm: g * GRAVITY / (2 * Math.PI * hertz) ** 2 * 1000 }
}

export const allowedMotion = ({ board, thickness, length, kind, share }) => 0.00022 * (board / INCH) / (kind * (thickness / INCH) * share * Math.sqrt(length / INCH)) * INCH

function bodyOf(pcb, part) {
  const pads = pinsOf(pcb, part)
  if (!pads.length) return null
  const turned = Math.abs((part.rot || 0) % 180) === 90
  const reach = (axis, sign) => Math.max(...pads.map(pad => sign * pad[axis] + (axis === 'x' === turned ? pad.h : pad.w) / 2))
  const [w, h] = [reach('x', 1) + reach('x', -1), reach('y', 1) + reach('y', -1)]
  return { w, h, at: [(reach('x', 1) - reach('x', -1)) / 2, (reach('y', 1) - reach('y', -1)) / 2] }
}

const kindOf = part => SIMPLE.test(part.ref) ? 0.75 : KINDS.find(([match]) => match.test(part.footprint || ''))?.[1] || 1.26

function supportsOf(pcb, bodies, mount) {
  if (mount !== 'edges') return pcb.parts.filter(isHole).map(part => bodies.get(part.id)?.at || [part.x, part.y])
  const polygon = outlinePolygon(pcb.outline)
  return polygon.flatMap(([ax, ay], index) => {
    const [bx, by] = polygon[(index + 1) % polygon.length]
    const count = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 5))
    return Array.from({ length: count }, (_, part) => [ax + (bx - ax) * part / count, ay + (by - ay) * part / count])
  })
}

const isLine = points => points.length < 3 || points.every(([x, y]) => {
  const [[ax, ay], [bx, by]] = [points[0], points.reduce((far, point) => Math.hypot(point[0] - points[0][0], point[1] - points[0][1]) > Math.hypot(far[0] - points[0][0], far[1] - points[0][1]) ? point : far)]
  return Math.abs((bx - ax) * (y - ay) - (by - ay) * (x - ax)) < 5 * Math.hypot(bx - ax, by - ay)
})

export function checkVibration(pcb, { stackup, pours }, environment) {
  const { psd, sine, mount = 'holes', temps } = environment
  if (psd === undefined && sine === undefined) return { rows: null, issues: [], missing: ['No vibration set. Use env <pcb> --psd 0.04 in g²/Hz or --sine 5 in g, 0 for a place that stands still'] }
  if (!(psd > 0 || sine > 0)) return { rows: null, issues: [], missing: [] }
  const [issues, missing] = [[], []]
  const bodies = new Map(pcb.parts.map(part => [part.id, bodyOf(pcb, part)]).filter(([, body]) => body))
  const supports = supportsOf(pcb, bodies, mount)
  if (isLine(supports)) return { rows: null, issues, missing: ['Vibration needs 3 mounting holes or more that are not in one line, or env <pcb> --mount edges for a board in rails'] }
  const parts = pcb.parts.filter(part => !isHole(part) && bodies.has(part.id)).map(part => ({ part, body: bodies.get(part.id) }))
  const heavy = parts.filter(({ part, body }) => !(part.grams > 0) && body.w * body.h > BIG).map(({ part }) => part.ref)
  if (heavy.length) missing.push(`Weight of big parts is a guess: ${heavy.join(' ')}. Use weight <pcb> U1 12 in grams`)
  const thickness = stackup.height
  const poured = new Set(pours.map(({ pour }) => pour.layer))
  const areaMass = FR4.density * stackup.gaps.reduce((sum, { h }) => sum + h, 0) / 1000 + stackup.layers.reduce((sum, { name, t }) => sum + COPPER * t / 1000 * (poured.has(name) ? POURED : SPARSE), 0)
  const masses = parts.map(({ part, body }) => ({ at: body.at, kg: part.grams > 0 ? part.grams / 1000 : body.w * body.h * PART_HEIGHT * PART_DENSITY / 1e9 }))
  const mode = plateMode({ outline: pcb.outline, rigidity: FR4.modulus * (thickness / 1000) ** 3 / 12 / (1 - FR4.poisson ** 2), poisson: FR4.poisson, areaMass, masses, supports })
  if (!mode) return { rows: null, issues, missing: [...missing, 'Vibration cannot be solved with these mounting holes'] }
  const setups = temps.map(celsius => {
    const hertz = mode.hertz * Math.sqrt(1 - SOFTENS * (celsius - 25))
    return { celsius, hertz, ...boardMotion(hertz, { psd, sine }) }
  })
  const worst = setups.reduce((bad, setup) => setup.mm > bad.mm ? setup : bad)
  const loads = parts.map(({ part, body }) => {
    const isWide = body.w >= body.h
    const allowed = allowedMotion({ board: isWide ? pcb.outline.w : pcb.outline.h, thickness, length: Math.max(body.w, body.h), kind: kindOf(part), share: Math.max(MIN_SHARE, mode.share(...body.at)) })
    return { part, allowed, use: worst.mm / allowed }
  }).sort((a, b) => b.use - a.use)
  for (const [level, list] of [['error', loads.filter(({ use }) => use > 1)], ['warn', loads.filter(({ use }) => use > CLOSE && use <= 1)]]) if (list.length) {
    const [{ part, allowed }, ...rest] = list
    issues.push({ level, text: `Vibration ${part.ref}: the board moves ${worst.mm.toFixed(2)}mm at ${Math.round(worst.hertz)}Hz and ${worst.celsius}°C, limit ${allowed.toFixed(2)}mm there${rest.length ? `, ${rest.length} more parts: ${rest.slice(0, 6).map(item => item.part.ref).join(' ')}` : ''}, add a mounting hole near it or use a thicker board`, ids: list.map(item => item.part.id) })
  }
  return { rows: { Hz: Object.fromEntries(setups.map(({ celsius, hertz }) => [`${celsius}°C`, Math.round(hertz)])), g: show(worst.g), mm: Math.round(worst.mm * 1000) / 1000, supports: mount === 'edges' ? 'edges' : `${supports.length} holes`, closest: loads.slice(0, 3).map(({ part, use }) => ({ part: part.ref, 'use %': Math.round(use * 100) })) }, issues, missing }
}
