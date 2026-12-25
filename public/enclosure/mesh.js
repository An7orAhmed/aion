const CREASE = Math.cos(40 * Math.PI / 180)
const WORDS = 12
const FILLET = 2.5

export function meshOf(solid) {
  const mesh = solid.getMesh()
  const { numProp, vertProperties, triVerts, mergeFromVert, mergeToVert, runIndex, runOriginalID } = mesh
  const count = vertProperties.length / numProp
  const positions = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) positions[i * 3 + k] = vertProperties[i * numProp + k]
  const triangles = Uint32Array.from(triVerts)
  if (mergeFromVert?.length) {
    const target = Uint32Array.from({ length: count }, (_, i) => i)
    mergeFromVert.forEach((from, i) => (target[from] = mergeToVert[i]))
    for (let i = 0; i < triangles.length; i++) triangles[i] = target[triangles[i]]
  }
  const owners = new Uint32Array(triangles.length / 3)
  for (let run = 0; run < runOriginalID.length; run++) owners.fill(runOriginalID[run], runIndex[run] / 3, runIndex[run + 1] / 3)
  return { positions, triangles, owners }
}

export function shadeMesh({ positions, triangles, owners }, color, idOf, surface = [0, 0.62]) {
  const count = triangles.length / 3
  const normals = new Float32Array(count * 3)
  const starts = new Uint32Array(positions.length / 3 + 1)
  for (let t = 0; t < count; t++) {
    const [a, b, c] = [0, 1, 2].map(k => triangles[t * 3 + k] * 3)
    const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]]
    const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]]
    normals[t * 3] = uy * vz - uz * vy
    normals[t * 3 + 1] = uz * vx - ux * vz
    normals[t * 3 + 2] = ux * vy - uy * vx
    for (let k = 0; k < 3; k++) starts[triangles[t * 3 + k] + 1]++
  }
  for (let i = 1; i < starts.length; i++) starts[i] += starts[i - 1]
  const cursor = starts.slice()
  const around = new Uint32Array(triangles.length)
  for (let i = 0; i < triangles.length; i++) around[cursor[triangles[i]]++] = Math.floor(i / 3)
  const lengths = Float32Array.from({ length: count }, (_, t) => Math.hypot(normals[t * 3], normals[t * 3 + 1], normals[t * 3 + 2]) || 1)
  const out = new Float32Array(triangles.length * WORDS)
  for (let t = 0; t < count; t++) {
    const [nx, ny, nz] = [normals[t * 3], normals[t * 3 + 1], normals[t * 3 + 2]]
    const id = idOf(owners[t])
    for (let k = 0; k < 3; k++) {
      const vertex = triangles[t * 3 + k]
      let [x, y, z] = [0, 0, 0]
      for (let i = starts[vertex]; i < starts[vertex + 1]; i++) {
        const other = around[i]
        const [ox, oy, oz] = [normals[other * 3], normals[other * 3 + 1], normals[other * 3 + 2]]
        if (nx * ox + ny * oy + nz * oz < CREASE * lengths[t] * lengths[other]) continue
        x += ox
        y += oy
        z += oz
      }
      const size = Math.hypot(x, y, z) || 1
      const to = (t * 3 + k) * WORDS
      out[to] = positions[vertex * 3]
      out[to + 1] = positions[vertex * 3 + 1]
      out[to + 2] = positions[vertex * 3 + 2]
      out[to + 3] = x / size
      out[to + 4] = y / size
      out[to + 5] = z / size
      out.set(color, to + 6)
      out.set(surface, to + 9)
      out[to + 11] = id
    }
  }
  return out
}

export const rgbOf = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)

const boundsOf = positions => {
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k])
      max[k] = Math.max(max[k], positions[i + k])
    }
  }
  return { min, max }
}

export function forPrint(part) {
  const mesh = meshOf(part.solid)
  if (part.id === 'lid') {
    for (let i = 0; i < mesh.positions.length; i += 3) {
      mesh.positions[i + 1] *= -1
      mesh.positions[i + 2] *= -1
    }
  }
  const { min, max } = boundsOf(mesh.positions)
  const middle = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, min[2]]
  for (let i = 0; i < mesh.positions.length; i++) mesh.positions[i] -= middle[i % 3]
  return { id: part.id, name: part.name, color: part.color, ...mesh, size: max.map((value, k) => value - min[k]) }
}

export function overhangArea({ positions, triangles }) {
  let area = 0
  for (let i = 0; i < triangles.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => triangles[i + k] * 3)
    const top = Math.max(positions[a + 2], positions[b + 2], positions[c + 2])
    if (top < 0.05) continue
    const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]]
    const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const size = Math.hypot(...n)
    if (top < FILLET && n[2] > -0.999 * size) continue
    if (n[2] < -0.72 * size) area += size / 2
  }
  return area
}

export function plate(prints, [bedW]) {
  const gap = 6
  let [x, y, row] = [0, 0, 0]
  return prints.map(print => {
    const [w, h] = print.size
    if (x && x + w > bedW) [x, y, row] = [0, y + row + gap, 0]
    const spot = [x + w / 2, y + h / 2]
    x += w + gap
    row = Math.max(row, h)
    return { ...print, spot }
  })
}

export function toStl({ positions, triangles }) {
  const out = new DataView(new ArrayBuffer(84 + triangles.length / 3 * 50))
  out.setUint32(80, triangles.length / 3, true)
  for (let t = 0; t < triangles.length / 3; t++) {
    const base = 84 + t * 50
    const [a, b, c] = [0, 1, 2].map(k => positions.subarray(triangles[t * 3 + k] * 3, triangles[t * 3 + k] * 3 + 3))
    const [u, v] = [b, c].map(point => [0, 1, 2].map(k => point[k] - a[k]))
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
    const size = Math.hypot(...n) || 1
    ;[n.map(value => value / size), a, b, c].forEach((point, row) => {
      for (let k = 0; k < 3; k++) out.setFloat32(base + row * 12 + k * 4, point[k], true)
    })
  }
  return new Uint8Array(out.buffer)
}

export function readStl(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = bytes.length >= 84 ? view.getUint32(80, true) : 0
  let corners
  if (count && bytes.length >= 84 + count * 50) {
    corners = new Float32Array(count * 9)
    for (let t = 0; t < count; t++) for (let k = 0; k < 9; k++) corners[t * 9 + k] = view.getFloat32(84 + t * 50 + 12 + k * 4, true)
  } else {
    const text = new TextDecoder().decode(bytes)
    corners = Float32Array.from([...text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].flatMap(match => match.slice(1, 4).map(Number)))
  }
  if (!corners.length || corners.length % 9) return { error: 'Not a readable STL file' }
  const slots = new Map()
  const points = []
  const index = new Uint32Array(corners.length / 3)
  for (let i = 0; i < index.length; i++) {
    const point = corners.subarray(i * 3, i * 3 + 3)
    const key = point.join()
    if (!slots.has(key)) {
      slots.set(key, points.length / 3)
      points.push(...point)
    }
    index[i] = slots.get(key)
  }
  const triVerts = []
  for (let i = 0; i < index.length; i += 3) if (index[i] !== index[i + 1] && index[i + 1] !== index[i + 2] && index[i] !== index[i + 2]) triVerts.push(index[i], index[i + 1], index[i + 2])
  return { numProp: 3, vertProperties: Float32Array.from(points), triVerts: Uint32Array.from(triVerts) }
}
