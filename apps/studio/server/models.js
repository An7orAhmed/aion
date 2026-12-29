import fsp from 'node:fs/promises'
import path from 'node:path'
import { IDENTITY, apply, cross, dot, sub, times, unit } from '../shared/world/math.js'

const MAX_FILE = 60 * 1024 * 1024
const MAX_TRIANGLES = 400000
const SMOOTH = 0.72
const READERS = {
  5120: ['readInt8', 1, 127], 5121: ['readUInt8', 1, 255], 5122: ['readInt16LE', 2, 32767], 5123: ['readUInt16LE', 2, 65535], 5125: ['readUInt32LE', 4, 1], 5126: ['readFloatLE', 4, 1]
}
const WIDE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }

function put(out, points, normals, color) {
  const flat = unit(cross(sub(points[1], points[0]), sub(points[2], points[0])))
  points.forEach((point, i) => out.push(...point, ...(normals?.[i] || flat), -1, -1, ...color))
}

function smoothed(list) {
  const near = new Map()
  const keyOf = i => `${list[i].toFixed(4)},${list[i + 1].toFixed(4)},${list[i + 2].toFixed(4)}`
  for (let i = 0; i < list.length; i += 11) {
    const key = keyOf(i)
    if (!near.has(key)) near.set(key, [])
    near.get(key).push([list[i + 3], list[i + 4], list[i + 5]])
  }
  const out = Float32Array.from(list)
  for (let i = 0; i < list.length; i += 11) {
    const own = [list[i + 3], list[i + 4], list[i + 5]]
    const sum = [0, 0, 0]
    for (const other of near.get(keyOf(i))) if (dot(own, other) > SMOOTH) for (let k = 0; k < 3; k++) sum[k] += other[k]
    out.set(unit(sum), i + 3)
  }
  return out
}

const upright = ([x, y, z]) => [x, z, -y]

function readStl(data) {
  const out = []
  const count = data.length >= 84 ? data.readUInt32LE(80) : 0
  if (data.length === 84 + count * 50) {
    if (count > MAX_TRIANGLES) throw new Error(`has ${count} triangles, up to ${MAX_TRIANGLES}`)
    for (let i = 0; i < count; i++) put(out, [12, 24, 36].map(from => upright([0, 4, 8].map(k => data.readFloatLE(84 + i * 50 + from + k)))), null, [1, 1, 1])
    return smoothed(out)
  }
  const points = [...data.toString('utf8').matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map(([, ...point]) => upright(point.map(Number)))
  for (let i = 0; i + 2 < points.length; i += 3) put(out, points.slice(i, i + 3), null, [1, 1, 1])
  return smoothed(out)
}

function readObj(data) {
  const [points, normals, out] = [[], [], []]
  for (const line of data.toString('utf8').split('\n')) {
    const [word, ...rest] = line.trim().split(/\s+/)
    if (word === 'v') points.push(rest.slice(0, 3).map(Number))
    if (word === 'vn') normals.push(rest.slice(0, 3).map(Number))
    if (word !== 'f') continue
    const corners = rest.map(item => {
      const [p, , n] = item.split('/').map(Number)
      return { point: points.at(p > 0 ? p - 1 : p), normal: n ? normals.at(n > 0 ? n - 1 : n) : null }
    })
    if (corners.some(({ point }) => !point)) throw new Error('has a face without its points')
    for (let i = 1; i < corners.length - 1; i++) {
      const face = [corners[0], corners[i], corners[i + 1]]
      put(out, face.map(({ point }) => point), face.every(({ normal }) => normal) ? face.map(({ normal }) => normal) : null, [1, 1, 1])
    }
    if (out.length > MAX_TRIANGLES * 33) throw new Error(`has more than ${MAX_TRIANGLES} triangles`)
  }
  return normals.length ? Float32Array.from(out) : smoothed(out)
}

function readGlb(data) {
  if (data.readUInt32LE(0) !== 0x46546c67) throw new Error('is not a .glb file')
  const size = data.readUInt32LE(12)
  const doc = JSON.parse(data.toString('utf8', 20, 20 + size))
  const binary = data.subarray(28 + size)
  if ((doc.extensionsRequired || []).some(name => /draco|meshopt/i.test(name))) throw new Error('is compressed, export it without Draco or Meshopt')
  const listOfValues = index => {
    const { bufferView, byteOffset = 0, componentType, count, type, normalized } = doc.accessors[index]
    const view = doc.bufferViews[bufferView]
    const [read, bytes, most] = READERS[componentType]
    const wide = WIDE[type]
    const step = view.byteStride || bytes * wide
    const from = (view.byteOffset || 0) + byteOffset
    return Array.from({ length: count }, (_, i) => Array.from({ length: wide }, (_, k) => binary[read](from + i * step + k * bytes) / (normalized ? most : 1)))
  }
  const out = []
  const matrixOf = ({ matrix, translation: t = [0, 0, 0], rotation: [x, y, z, w] = [0, 0, 0, 1], scale: s = [1, 1, 1] }) => matrix || [
    (1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0,
    2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0,
    2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0,
    ...t, 1
  ]
  const walk = (index, parent, deep) => {
    if (deep > 64) throw new Error('has a loop in its parts')
    const node = doc.nodes[index]
    const m = times(parent, matrixOf(node))
    for (const { attributes, indices, material, mode = 4 } of node.mesh === undefined ? [] : doc.meshes[node.mesh].primitives) {
      if (mode !== 4) continue
      const points = listOfValues(attributes.POSITION).map(point => apply(m, point))
      const turned = attributes.NORMAL === undefined ? null : listOfValues(attributes.NORMAL).map(n => unit(sub(apply(m, n), apply(m, [0, 0, 0]))))
      const tones = attributes.COLOR_0 === undefined ? null : listOfValues(attributes.COLOR_0)
      const color = (doc.materials?.[material]?.pbrMetallicRoughness?.baseColorFactor || [1, 1, 1]).slice(0, 3)
      const order = indices === undefined ? points.map((_, i) => i) : listOfValues(indices).map(([i]) => i)
      if (out.length / 33 + order.length / 3 > MAX_TRIANGLES) throw new Error(`has more than ${MAX_TRIANGLES} triangles`)
      for (let i = 0; i + 2 < order.length; i += 3) {
        const face = order.slice(i, i + 3)
        put(out, face.map(k => points[k]), turned && face.map(k => turned[k]), tones ? color.map((value, k) => value * tones[face[0]][k]) : color)
      }
    }
    for (const child of node.children || []) walk(child, m, deep + 1)
  }
  for (const index of doc.scenes?.[doc.scene || 0]?.nodes || doc.nodes.map((_, i) => i)) walk(index, IDENTITY, 0)
  return Float32Array.from(out)
}

export async function readModel(file) {
  const read = { '.stl': readStl, '.obj': readObj, '.glb': readGlb }[path.extname(file).toLowerCase()]
  if (!read) throw new Error('a model must be .glb, .stl or .obj')
  const stat = await fsp.stat(file).catch(() => null)
  if (!stat?.isFile()) throw new Error('no such file')
  if (stat.size > MAX_FILE) throw new Error('is larger than 60 MB')
  const list = read(await fsp.readFile(file))
  if (!list.length || !list.every(Number.isFinite)) throw new Error('has no usable shape')
  return Buffer.from(list.buffer, list.byteOffset, list.byteLength).toString('base64')
}
