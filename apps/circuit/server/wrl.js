const UNIT_MM = 2.54
const MAX_TRIANGLES = 60000
const PLASTIC = [0.35, 0.35, 0.37]
const CREASE = 0.7

const tokensOf = text => text.replace(/#[^\n]*/g, '').match(/"(?:\\.|[^"\\])*"|[{}[\]]|[^\s,{}[\]]+/g) || []
const isNumber = token => /^[-+]?(\d|\.\d)/.test(token)

function parseNodes(text) {
  const tokens = tokensOf(text)
  const named = new Map()
  let index = 0
  const node = () => {
    let token = tokens[index++]
    if (token === 'USE') return named.get(tokens[index++])
    let name = ''
    if (token === 'DEF') {
      name = tokens[index++]
      token = tokens[index++]
    }
    const out = { type: token }
    if (name) named.set(name, out)
    index++
    while (index < tokens.length && tokens[index] !== '}') out[tokens[index++]] = value()
    index++
    return out
  }
  const startsNode = () => ['DEF', 'USE'].includes(tokens[index]) || tokens[index + 1] === '{'
  const value = () => {
    if (tokens[index] === '[') {
      index++
      const list = []
      while (index < tokens.length && tokens[index] !== ']') list.push(startsNode() ? node() : tokens[index++])
      index++
      return list.length && list.every(item => typeof item === 'string' && isNumber(item)) ? list.map(Number) : list
    }
    if (startsNode()) return node()
    if (!isNumber(tokens[index])) return tokens[index++]
    const numbers = []
    while (index < tokens.length && isNumber(tokens[index])) numbers.push(Number(tokens[index++]))
    return numbers
  }
  const roots = []
  while (index < tokens.length) {
    if (startsNode()) roots.push(node())
    else index++
  }
  return roots
}

function transformer({ translation = [0, 0, 0], scale = [1, 1, 1], rotation = [0, 0, 1, 0], center = [0, 0, 0] }, outer) {
  const [rx, ry, rz, angle] = rotation
  const size = Math.hypot(rx, ry, rz) || 1
  const [kx, ky, kz] = [rx / size, ry / size, rz / size]
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)]
  return point => {
    const [x, y, z] = point.map((value, axis) => (value - center[axis]) * scale[axis])
    const along = (kx * x + ky * y + kz * z) * (1 - cos)
    return outer([
      x * cos + (ky * z - kz * y) * sin + kx * along + translation[0] + center[0],
      y * cos + (kz * x - kx * z) * sin + ky * along + translation[1] + center[1],
      z * cos + (kx * y - ky * x) * sin + kz * along + translation[2] + center[2]
    ])
  }
}

function facesOf(geometry) {
  const faces = [[]]
  for (const index of geometry.coordIndex || []) index < 0 ? faces.push([]) : faces.at(-1).push(index)
  const isTurned = geometry.ccw === 'FALSE'
  return faces.filter(face => face.length > 2).flatMap(face => face.slice(2).map((last, index) => isTurned ? [face[0], last, face[index + 1]] : [face[0], face[index + 1], last]))
}

function normalOf([a, b, c]) {
  const [u, v] = [b.map((value, axis) => value - a[axis]), c.map((value, axis) => value - a[axis])]
  return [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
}
const unit = vector => {
  const size = Math.hypot(...vector)
  return size ? vector.map(value => value / size) : null
}

function shapeMesh(shape, place) {
  const points = shape.geometry?.coord?.point
  if (shape.geometry?.type !== 'IndexedFaceSet' || !points?.length) return null
  const spots = Array.from({ length: Math.floor(points.length / 3) }, (_, index) => place(points.slice(index * 3, index * 3 + 3)).map(value => value * UNIT_MM))
  const triangles = facesOf(shape.geometry).filter(face => face.every(index => spots[index])).map(face => {
    const area = normalOf(face.map(index => spots[index]))
    return { face, area, flat: unit(area) }
  }).filter(({ flat }) => flat)
  const keyOf = index => spots[index].map(value => Math.round(value * 100)).join()
  const around = new Map()
  for (const triangle of triangles) for (const index of triangle.face) {
    const key = keyOf(index)
    if (!around.has(key)) around.set(key, [])
    around.get(key).push(triangle)
  }
  const color = shape.appearance?.material?.diffuseColor || PLASTIC
  return { color, corners: triangles.flatMap(({ face, flat }) => face.map(index => {
    const near = around.get(keyOf(index)).filter(other => other.flat[0] * flat[0] + other.flat[1] * flat[1] + other.flat[2] * flat[2] > CREASE)
    return { spot: spots[index], normal: unit(near.reduce((sum, { area }) => sum.map((value, axis) => value + area[axis]), [0, 0, 0])) || flat }
  })) }
}

export function wrlMesh(text, name) {
  if (!/^#VRML V2/.test(text)) throw new Error('Only VRML 2 files, export again from your CAD tool')
  const shapes = []
  const walk = (node, place) => {
    if (!node || typeof node !== 'object') return
    if (node.type === 'Shape') return shapes.push(shapeMesh(node, place))
    const inner = node.type === 'Transform' ? transformer(node, place) : place
    for (const child of [node.children || []].flat()) walk(child, inner)
  }
  for (const root of parseNodes(text)) walk(root, point => point)
  const found = shapes.filter(shape => shape?.corners.length)
  const count = found.reduce((sum, shape) => sum + shape.corners.length / 3, 0)
  if (!count) throw new Error('No solid shapes in the file')
  if (count > MAX_TRIANGLES) throw new Error(`${Math.round(count)} triangles, the most is ${MAX_TRIANGLES}`)
  const groups = new Map()
  for (const { color, corners } of found) {
    const tint = color.slice(0, 3).map(value => Math.round(value * 1000) / 1000)
    const key = tint.join()
    if (!groups.has(key)) groups.set(key, { color: tint, pos: [], norm: [], index: [], seen: new Map() })
    const group = groups.get(key)
    for (const { spot, normal } of corners) {
      const values = [...spot, ...normal].map(value => Math.round(value * 100))
      const id = values.join()
      if (!group.seen.has(id)) {
        group.seen.set(id, group.seen.size)
        group.pos.push(...values.slice(0, 3))
        group.norm.push(...values.slice(3))
      }
      group.index.push(group.seen.get(id))
    }
  }
  return { name, groups: [...groups.values()].map(({ seen, ...group }) => group) }
}
