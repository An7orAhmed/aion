const CREASE = Math.cos(40 * Math.PI / 180)
const SHARP = Math.cos(32 * Math.PI / 180)
const WORDS = 12
const TREAD = 0.5
const FILLET = 2.5
const SHALLOW = 1.25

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

function faceNormals({ positions, triangles }) {
  const count = triangles.length / 3
  const normals = new Float32Array(count * 3)
  const lengths = new Float32Array(count)
  for (let t = 0; t < count; t++) {
    const a = triangles[t * 3] * 3, b = triangles[t * 3 + 1] * 3, c = triangles[t * 3 + 2] * 3
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2]
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2]
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    normals[t * 3] = nx
    normals[t * 3 + 1] = ny
    normals[t * 3 + 2] = nz
    lengths[t] = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
  }
  return { normals, lengths }
}

function trianglesAround(triangles, vertexCount) {
  const starts = new Uint32Array(vertexCount + 1)
  for (let i = 0; i < triangles.length; i++) starts[triangles[i] + 1]++
  for (let i = 1; i <= vertexCount; i++) starts[i] += starts[i - 1]
  const cursor = starts.slice()
  const around = new Uint32Array(triangles.length)
  for (let i = 0; i < triangles.length; i++) around[cursor[triangles[i]]++] = (i / 3) | 0
  return { starts, around }
}

function sharpEdges({ positions, triangles }, { normals, lengths }, { starts, around }) {
  const lines = []
  for (let t = 0; t < triangles.length / 3; t++) {
    for (let k = 0; k < 3; k++) {
      const from = triangles[t * 3 + k], to = triangles[t * 3 + (k + 1) % 3]
      if (from > to) continue
      for (let i = starts[from]; i < starts[from + 1]; i++) {
        const other = around[i]
        const at = other * 3
        if (other === t || (triangles[at] !== to && triangles[at + 1] !== to && triangles[at + 2] !== to)) continue
        const cosine = normals[t * 3] * normals[at] + normals[t * 3 + 1] * normals[at + 1] + normals[t * 3 + 2] * normals[at + 2]
        if (cosine < SHARP * lengths[t] * lengths[other]) for (const vertex of [from, to]) lines.push(positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2])
        break
      }
    }
  }
  return Float32Array.from(lines)
}

export function shadeMesh(mesh, color, codeOf, surface = [0, 0.62]) {
  const { positions, triangles, owners } = mesh
  const faces = faceNormals(mesh)
  const ring = trianglesAround(triangles, positions.length / 3)
  const { normals, lengths } = faces
  const { starts, around } = ring
  const vertices = new Float32Array(triangles.length * WORDS)
  const codes = new Map()
  let to = 0
  for (let t = 0; t < triangles.length / 3; t++) {
    const nx = normals[t * 3], ny = normals[t * 3 + 1], nz = normals[t * 3 + 2]
    const owner = owners[t]
    if (!codes.has(owner)) codes.set(owner, codeOf(owner))
    const code = codes.get(owner)
    const limit = CREASE * lengths[t]
    for (let k = 0; k < 3; k++, to += WORDS) {
      const vertex = triangles[t * 3 + k]
      let x = 0, y = 0, z = 0
      for (let i = starts[vertex]; i < starts[vertex + 1]; i++) {
        const other = around[i] * 3
        const ox = normals[other], oy = normals[other + 1], oz = normals[other + 2]
        if (nx * ox + ny * oy + nz * oz < limit * lengths[around[i]]) continue
        x += ox
        y += oy
        z += oz
      }
      const size = Math.sqrt(x * x + y * y + z * z) || 1
      vertices[to] = positions[vertex * 3]
      vertices[to + 1] = positions[vertex * 3 + 1]
      vertices[to + 2] = positions[vertex * 3 + 2]
      vertices[to + 3] = x / size
      vertices[to + 4] = y / size
      vertices[to + 5] = z / size
      vertices[to + 6] = color[0]
      vertices[to + 7] = color[1]
      vertices[to + 8] = color[2]
      vertices[to + 9] = surface[0]
      vertices[to + 10] = surface[1]
      vertices[to + 11] = code
    }
  }
  return { vertices, edges: sharpEdges(mesh, faces, ring) }
}

export const rgbOf = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)

export const boundsOf = positions => {
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k])
      max[k] = Math.max(max[k], positions[i + k])
    }
  }
  return { min, max }
}

export function moveMesh(mesh, m) {
  if (!m) return mesh
  const { positions: p } = mesh
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2]
    for (let k = 0; k < 3; k++) p[i + k] = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]
  }
  return mesh
}

export function forPrint(part) {
  const mesh = meshOf(part.solid)
  if (part.id === 'lid' || part.flip) {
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
    if (top < SHALLOW) continue
    const [ux, uy, uz] = [positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]]
    const [vx, vy, vz] = [positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const size = Math.hypot(...n)
    if (top < FILLET && n[2] > -0.999 * size) continue
    if (size / Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(vx - ux, vy - uy, vz - uz)) < TREAD && n[2] < -0.999 * size) continue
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
