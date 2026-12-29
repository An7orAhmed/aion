export const RAD = Math.PI / 180
export const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value))
export const mix = (a, b, k) => a + (b - a) * k
export const mixAll = (a, b, k) => a.map((value, i) => mix(value, b[i], k))
export const smooth = k => k * k * (3 - 2 * k)
export const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scaled = (a, k) => [a[0] * k, a[1] * k, a[2] * k]
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
export const unit = a => scaled(a, 1 / (Math.hypot(...a) || 1))
export const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

export const EASES = {
  smooth,
  linear: k => k,
  in: k => k * k * k,
  out: k => 1 - (1 - k) ** 3,
  back: k => 1 + 2.7 * (k - 1) ** 3 + 1.7 * (k - 1) ** 2,
  bounce: k => {
    const [power, part] = [7.5625, 2.75]
    if (k < 1 / part) return power * k * k
    if (k < 2 / part) return power * (k - 1.5 / part) ** 2 + 0.75
    if (k < 2.5 / part) return power * (k - 2.25 / part) ** 2 + 0.9375
    return power * (k - 2.625 / part) ** 2 + 0.984375
  }
}

export function times(a, b) {
  const out = new Array(16)
  for (let column = 0; column < 16; column += 4) {
    for (let row = 0; row < 4; row++) out[column + row] = a[row] * b[column] + a[row + 4] * b[column + 1] + a[row + 8] * b[column + 2] + a[row + 12] * b[column + 3]
  }
  return out
}

export const apply = (m, [x, y, z]) => [m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13], m[2] * x + m[6] * y + m[10] * z + m[14]]

export function placed(at, turn = [0, 0, 0], size = [1, 1, 1]) {
  const [cx, cy, cz] = turn.map(value => Math.cos(value * RAD))
  const [sx, sy, sz] = turn.map(value => Math.sin(value * RAD))
  return [
    (cy * cz + sy * sx * sz) * size[0], cx * sz * size[0], (cy * sx * sz - sy * cz) * size[0], 0,
    (sy * sx * cz - cy * sz) * size[1], cx * cz * size[1], (sy * sz + cy * sx * cz) * size[1], 0,
    sy * cx * size[2], -sx * size[2], cy * cx * size[2], 0,
    at[0], at[1], at[2], 1
  ]
}

export function lookFrom(eye, target, roll = 0) {
  const back = unit(sub(eye, target))
  const level = unit(cross(Math.abs(back[1]) > 0.9995 ? [0, 0, -1] : [0, 1, 0], back))
  const above = cross(back, level)
  const [c, s] = [Math.cos(roll * RAD), Math.sin(roll * RAD)]
  const right = add(scaled(level, c), scaled(above, s))
  const up = cross(back, right)
  return { eye, right, up, back, matrix: [right[0], up[0], back[0], 0, right[1], up[1], back[1], 0, right[2], up[2], back[2], 0, -dot(right, eye), -dot(up, eye), -dot(back, eye), 1] }
}

export const perspective = (tangent, aspect, near, far, shift = [0, 0]) => [1 / (tangent * aspect), 0, 0, 0, 0, 1 / tangent, 0, 0, -shift[0], -shift[1], (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]
export const flatView = (reach, depth) => [1 / reach, 0, 0, 0, 0, 1 / reach, 0, 0, 0, 0, -1 / depth, 0, 0, 0, 0, 1]

export function randomFrom(seed) {
  let state = seed >>> 0
  return () => {
    state = state + 0x6d2b79f5 >>> 0
    let k = Math.imul(state ^ state >>> 15, 1 | state)
    k = k + Math.imul(k ^ k >>> 7, 61 | k) ^ k
    return ((k ^ k >>> 14) >>> 0) / 4294967296
  }
}

export function seedOf(text) {
  let seed = 2166136261
  for (const char of String(text)) seed = Math.imul(seed ^ char.codePointAt(0), 16777619)
  return seed >>> 0
}

export function halton(index, base) {
  let [sum, part] = [0, 1 / base]
  for (let i = index; i > 0; i = Math.floor(i / base)) {
    sum += part * (i % base)
    part /= base
  }
  return sum
}

export const onDisc = (a, b) => [Math.sqrt(a) * Math.cos(b * 2 * Math.PI), Math.sqrt(a) * Math.sin(b * 2 * Math.PI)]

export function joinBounds(list) {
  const [low, high] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (const [min, max] of list) {
    for (let i = 0; i < 3; i++) {
      low[i] = Math.min(low[i], min[i])
      high[i] = Math.max(high[i], max[i])
    }
  }
  return low[0] <= high[0] ? [low, high] : [[-0.5, 0, -0.5], [0.5, 1, 0.5]]
}

export const cornersOf = ([min, max]) => Array.from({ length: 8 }, (_, i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]])

export function movedBounds(matrix, bounds) {
  const points = cornersOf(bounds).map(point => apply(matrix, point))
  return joinBounds(points.map(point => [point, point]))
}
