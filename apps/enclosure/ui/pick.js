import { applyMatrix } from '../shared/solids.js'

const WORDS = 12

function hitBox({ origin, direction }, min, max) {
  let [enter, leave] = [-Infinity, Infinity]
  for (let k = 0; k < 3; k++) {
    const slope = direction[k] || 1e-12
    const [a, b] = [(min[k] - origin[k]) / slope, (max[k] - origin[k]) / slope]
    enter = Math.max(enter, Math.min(a, b))
    leave = Math.min(leave, Math.max(a, b))
  }
  return enter <= leave && leave > 0 ? Math.max(enter, 0) : Infinity
}

export function pickMesh(ray, part, offset, clip) {
  const [ox, oy, oz] = ray.origin.map((value, k) => value - offset[k])
  const [dx, dy, dz] = ray.direction
  if (hitBox({ origin: [ox, oy, oz], direction: ray.direction }, part.min, part.max) === Infinity) return null
  const v = part.vertices
  let best = null
  let distance = Infinity
  for (let i = 0; i < v.length; i += WORDS * 3) {
    const [j, k] = [i + WORDS, i + WORDS * 2]
    const e1x = v[j] - v[i], e1y = v[j + 1] - v[i + 1], e1z = v[j + 2] - v[i + 2]
    const e2x = v[k] - v[i], e2y = v[k + 1] - v[i + 1], e2z = v[k + 2] - v[i + 2]
    const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x
    const det = e1x * px + e1y * py + e1z * pz
    if (Math.abs(det) < 1e-12) continue
    const tx = ox - v[i], ty = oy - v[i + 1], tz = oz - v[i + 2]
    const u = (tx * px + ty * py + tz * pz) / det
    if (u < 0 || u > 1) continue
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x
    const w = (dx * qx + dy * qy + dz * qz) / det
    if (w < 0 || u + w > 1) continue
    const t = (e2x * qx + e2y * qy + e2z * qz) / det
    if (t <= 0 || t >= distance) continue
    const point = [ox + dx * t, oy + dy * t, oz + dz * t]
    if (clip && (point[0] + offset[0]) * clip[0] + (point[1] + offset[1]) * clip[1] + (point[2] + offset[2]) * clip[2] > clip[3]) continue
    distance = t
    const normal = [e1y * e2z - e1z * e2y, e1z * e2x - e1x * e2z, e1x * e2y - e1y * e2x]
    const size = Math.hypot(...normal) || 1
    best = { distance, point, normal: normal.map(value => value / size), code: v[i + 11], corners: [i, j, k].map(at => [v[at], v[at + 1], v[at + 2]]) }
  }
  return best && { ...best, part }
}

export function pickBoard(ray, parts, offset) {
  const origin = ray.origin.map((value, k) => value - offset[k])
  let best = null
  for (const part of parts) {
    const distance = hitBox({ origin, direction: ray.direction }, part.min, part.max)
    if (distance < (best?.distance ?? Infinity)) best = { distance, board: part }
  }
  return best
}

export const axisOf = (matrix, k) => matrix.slice(k * 4, k * 4 + 3)
export const pointIn = (matrix, local) => applyMatrix(matrix, local)

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

export function onPlane(ray, origin, normal) {
  const slope = dot(ray.direction, normal)
  if (Math.abs(slope) < 0.03) return null
  const t = dot(origin.map((value, k) => value - ray.origin[k]), normal) / slope
  return t > 0 ? ray.origin.map((value, k) => value + ray.direction[k] * t) : null
}

export function alongAxis(ray, origin, axis) {
  const between = origin.map((value, k) => value - ray.origin[k])
  const [b, d, e] = [dot(axis, ray.direction), dot(axis, between), dot(ray.direction, between)]
  const scale = 1 - b * b
  return Math.abs(scale) < 0.001 ? null : (b * e - d) / scale
}
