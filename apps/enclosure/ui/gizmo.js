import { TANGENT } from './orbit.js'

export const AXIS_COLORS = ['#e5484d', '#2fa567', '#3e7bfa']
const NAMES = 'XYZ'
const FROM = 16
const REACH = 72
const HEAD = 11
const RING = 58
const STEPS = 48
const FLAT = 0.16

const add = (a, b, scale) => a.map((value, k) => value + b[k] * scale)
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

const perPixel = (orbit, canvas, point) => {
  const { eye, back } = orbit.camera()
  const depth = Math.max(1, dot(eye.map((value, k) => value - point[k]), back))
  return 2 * TANGENT * depth / Math.max(1, canvas.clientHeight)
}

function arrow(orbit, origin, { dir, color, index }, unit) {
  const [from, to] = [orbit.project(origin), orbit.project(add(origin, dir, unit * REACH))]
  if (!from || !to) return ''
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
  const size = Math.hypot(dx, dy)
  if (size < REACH * FLAT) return ''
  const [ux, uy] = [dx / size, dy / size]
  const start = [from[0] + ux * Math.min(FROM, size * 0.4), from[1] + uy * Math.min(FROM, size * 0.4)]
  const point = (along, aside) => `${(to[0] + ux * along - uy * aside).toFixed(1)},${(to[1] + uy * along + ux * aside).toFixed(1)}`
  const line = `x1="${start[0].toFixed(1)}" y1="${start[1].toFixed(1)}" x2="${to[0].toFixed(1)}" y2="${to[1].toFixed(1)}"`
  return `<g class="cs-axis" data-grab="axis${index}" style="--axis:${AXIS_COLORS[color]}"><title>Move ${NAMES[color]}</title><line class="hit" ${line}/><line ${line}/><polygon points="${point(HEAD, 0)} ${point(-2, 6)} ${point(-2, -6)}"/><text x="${(to[0] + ux * 21).toFixed(1)}" y="${(to[1] + uy * 21).toFixed(1)}">${NAMES[color]}</text></g>`
}

function ring(orbit, origin, { dir, color, index }, unit) {
  const side = Math.abs(dir[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1]
  const u = cross(dir, side)
  const length = Math.hypot(...u)
  const right = u.map(value => value / length)
  const up = cross(dir, right)
  const { eye } = orbit.camera()
  const toEye = eye.map((value, k) => value - origin[k])
  const isFacing = Math.abs(dot(toEye, dir)) / Math.hypot(...toEye) > 0.95
  let path = ''
  let isOpen = false
  for (let i = 0; i <= STEPS; i++) {
    const angle = i / STEPS * Math.PI * 2
    const spoke = right.map((value, k) => value * Math.cos(angle) + up[k] * Math.sin(angle))
    const at = isFacing || dot(spoke, toEye) >= 0 ? orbit.project(add(origin, spoke, unit * RING)) : null
    if (at) path += `${isOpen ? 'L' : 'M'}${at[0].toFixed(1)} ${at[1].toFixed(1)}`
    isOpen = Boolean(at)
  }
  return path && `<g class="cs-axis" data-grab="ring${index}" style="--axis:${AXIS_COLORS[color]}"><title>Turn ${NAMES[color]}</title><path class="hit" d="${path}"/><path d="${path}"/></g>`
}

export function gizmoSvg(orbit, canvas, { origin, pivot, axes, rings }, mode) {
  const [at, list, draw] = mode === 'turn' ? [pivot, rings, ring] : [origin, axes, arrow]
  const unit = perPixel(orbit, canvas, at)
  return list.map(axis => draw(orbit, at, axis, unit)).join('')
}

const DEGREE = Math.PI / 180

export function eulerOf([x, y, z]) {
  const tilt = Math.asin(Math.max(-1, Math.min(1, -x[2])))
  const isLocked = Math.abs(x[2]) > 0.99999
  const angles = isLocked ? [Math.atan2(-z[1], y[1]), tilt, 0] : [Math.atan2(y[2], z[2]), tilt, Math.atan2(x[1], x[0])]
  return angles.map(angle => Math.round(angle / DEGREE * 100) / 100 + 0)
}

export function spinAxes(axes, k, degrees) {
  const [c, s] = [Math.cos(degrees * DEGREE), Math.sin(degrees * DEGREE)]
  const [i, j] = [(k + 1) % 3, (k + 2) % 3]
  return axes.map(axis => {
    const next = [...axis]
    next[i] = axis[i] * c - axis[j] * s
    next[j] = axis[i] * s + axis[j] * c
    return next
  })
}

export const angleAround = (from, to, axis) => Math.atan2(dot(cross(from, to), axis), dot(from, to)) / DEGREE
