import { deflateSync, crc32 } from 'node:zlib'
import { boardFrame, buildBoard } from '../../public/circuit/board3d.js'
import { outlinePolygon } from '../../public/circuit/geometry.js'
import { BOARD_THICKNESS } from '../../public/circuit/mesh3d.js'
import { buildParts } from '../../public/circuit/parts3d.js'
import { boardCenter } from '../../public/enclosure/board.js'
import { meshOf, rgbOf, shadeMesh } from '../../public/enclosure/mesh.js'
import { applyMatrix } from '../../public/enclosure/solids.js'

const WORDS = 12
const OVERSAMPLE = 2
const BACKGROUND = [246, 247, 249]
const CUT_COLOR = [0.93, 0.45, 0.24]
const VIEWS = { iso: [-0.6, 0.6], back: [2.5, 0.6], front: [0, 0.02], left: [-Math.PI / 2, 0.02], right: [Math.PI / 2, 0.02], top: [0, Math.PI / 2], bottom: [Math.PI, -Math.PI / 2], under: [-0.6, -0.6] }
export const VIEW_NAMES = Object.keys(VIEWS)

function axesOf([yaw, pitch]) {
  const [cp, sp, cy, sy] = [Math.cos(pitch), Math.sin(pitch), Math.cos(yaw), Math.sin(yaw)]
  const right = [cy, sy, 0]
  const back = [cp * sy, -cp * cy, sp]
  return { right, back, up: [back[1] * right[2] - back[2] * right[1], back[2] * right[0] - back[0] * right[2], back[0] * right[1] - back[1] * right[0]] }
}

function drawScene(meshes, { view, width, height, section }) {
  const { right, up, back } = axesOf(VIEWS[view])
  const [w, h] = [width * OVERSAMPLE, height * OVERSAMPLE]
  const color = new Uint8Array(w * h * 3)
  for (let i = 0; i < color.length; i++) color[i] = BACKGROUND[i % 3]
  const depth = new Float32Array(w * h).fill(-Infinity)
  const light = [0, 1, 2].map(k => right[k] * -0.4 + up[k] * 0.62 + back[k] * 0.68)
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
  const placed = meshes.map(({ vertices, offset = [0, 0, 0] }) => {
    const count = vertices.length / WORDS
    const points = new Float32Array(count * 5)
    for (let i = 0; i < count; i++) {
      const [at, to] = [i * WORDS, i * 5]
      const [x, y, z] = [vertices[at] + offset[0], vertices[at + 1] + offset[1], vertices[at + 2] + offset[2]]
      const [nx, ny, nz] = [vertices[at + 3], vertices[at + 4], vertices[at + 5]]
      const px = x * right[0] + y * right[1] + z * right[2]
      const py = x * up[0] + y * up[1] + z * up[2]
      const facing = nx * back[0] + ny * back[1] + nz * back[2] < 0 ? -1 : 1
      points[to] = px
      points[to + 1] = py
      points[to + 2] = x * back[0] + y * back[1] + z * back[2]
      points[to + 3] = 0.42 + 0.62 * Math.max(0, facing * (nx * light[0] + ny * light[1] + nz * light[2]))
      points[to + 4] = y
      if (section !== null && y < section) continue
      x0 = Math.min(x0, px)
      x1 = Math.max(x1, px)
      y0 = Math.min(y0, py)
      y1 = Math.max(y1, py)
    }
    return points
  })
  const scale = Math.min(w * 0.9 / (x1 - x0 || 1), h * 0.86 / (y1 - y0 || 1))
  const shiftX = w / 2 - (x0 + x1) / 2 * scale
  const shiftY = h / 2 + (y0 + y1) / 2 * scale
  meshes.forEach(({ vertices, isBoard }, index) => {
    const p = placed[index]
    for (let t = 0; t < p.length / 5; t += 3) {
      const [i, j, k] = [t * 5, t * 5 + 5, t * 5 + 10]
      const ax = p[i] * scale + shiftX, ay = shiftY - p[i + 1] * scale
      const bx = p[j] * scale + shiftX, by = shiftY - p[j + 1] * scale
      const cx = p[k] * scale + shiftX, cy = shiftY - p[k + 1] * scale
      const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
      if (Math.abs(area) < 1e-9) continue
      const isCut = section !== null && !isBoard && area > 0
      const from = t * WORDS + 6
      const [red, green, blue] = (isCut ? CUT_COLOR : [vertices[from], vertices[from + 1], vertices[from + 2]]).map(value => value * 255)
      const top = Math.max(0, Math.floor(Math.min(ay, by, cy))), bottom = Math.min(h - 1, Math.ceil(Math.max(ay, by, cy)))
      for (let y = top; y <= bottom; y++) {
        const row = y + 0.5
        const dy = row - ay
        let low = Infinity, high = -Infinity
        if ((ay <= row) !== (by <= row)) {
          const x = ax + (row - ay) / (by - ay) * (bx - ax)
          low = Math.min(low, x)
          high = Math.max(high, x)
        }
        if ((by <= row) !== (cy <= row)) {
          const x = bx + (row - by) / (cy - by) * (cx - bx)
          low = Math.min(low, x)
          high = Math.max(high, x)
        }
        if ((cy <= row) !== (ay <= row)) {
          const x = cx + (row - cy) / (ay - cy) * (ax - cx)
          low = Math.min(low, x)
          high = Math.max(high, x)
        }
        const end = Math.min(w - 1, Math.ceil(high - 0.5) - 1)
        for (let x = Math.max(0, Math.ceil(low - 0.5)); x <= end; x++) {
          const dx = x + 0.5 - ax
          const v = (dx * (cy - ay) - dy * (cx - ax)) / area
          const n = ((bx - ax) * dy - (by - ay) * dx) / area
          const u = 1 - v - n
          const pixel = y * w + x
          const z = u * p[i + 2] + v * p[j + 2] + n * p[k + 2]
          if (z <= depth[pixel]) continue
          if (section !== null && u * p[i + 4] + v * p[j + 4] + n * p[k + 4] < section) continue
          depth[pixel] = z
          const lit = isCut ? 1 : u * p[i + 3] + v * p[j + 3] + n * p[k + 3]
          color[pixel * 3] = Math.min(255, red * lit)
          color[pixel * 3 + 1] = Math.min(255, green * lit)
          color[pixel * 3 + 2] = Math.min(255, blue * lit)
        }
      }
    }
  })
  const out = new Uint8Array(width * height * 3)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < 3; k++) {
        let sum = 0
        for (let dy = 0; dy < OVERSAMPLE; dy++) for (let dx = 0; dx < OVERSAMPLE; dx++) sum += color[((y * OVERSAMPLE + dy) * w + x * OVERSAMPLE + dx) * 3 + k]
        out[(y * width + x) * 3 + k] = sum / OVERSAMPLE ** 2
      }
    }
  }
  return out
}

function png(pixels, width, height) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(width, 0)
  head.writeUInt32BE(height, 4)
  head.set([8, 2, 0, 0, 0], 8)
  const rows = Buffer.alloc((width * 3 + 1) * height)
  for (let y = 0; y < height; y++) rows.set(pixels.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}

function boardMesh(design) {
  const place = boardCenter(design)
  const frame = boardFrame(design.outline)
  const { faces, walls } = buildBoard(design, frame, outlinePolygon(frame))
  const vertices = [...walls]
  for (let i = 0; i < faces.length; i += 6) vertices.push(faces[i], faces[i + 1], faces[i + 2], 0, 0, faces[i + 3], 0.07, 0.42, 0.22, 0, 0.5, -1)
  for (const value of buildParts(design, place).vertices) vertices.push(value)
  return vertices
}

function tileViews(scene, { views, width, height, section = null }) {
  const columns = views.length > 1 ? 2 : 1
  const rows = Math.ceil(views.length / columns)
  const sheet = new Uint8Array(width * columns * height * rows * 3).fill(255)
  views.forEach((view, index) => {
    const tile = drawScene(scene, { view, width, height, section })
    const [column, row] = [index % columns, Math.floor(index / columns)]
    for (let y = 0; y < height; y++) sheet.set(tile.subarray(y * width * 3, (y + 1) * width * 3), ((row * height + y) * width * columns + column * width) * 3)
  })
  return png(sheet, width * columns, height * rows)
}

export const renderBoard = (pcb, { views = ['top', 'iso', 'back', 'bottom'], width = 900, height = 660 } = {}) => tileViews([{ isBoard: true, vertices: boardMesh(pcb) }], { views, width, height })

export function renderCase(built, { pcb, views = ['iso', 'under'], width = 760, height = 560, explode = 0, section = null, hideBoard = false }) {
  const { layout, parts } = built
  const board = pcb && !hideBoard && layout ? { isBoard: true, vertices: boardMesh(pcb), offset: [0, 0, layout.boardZ + BOARD_THICKNESS / 2 + (explode ? layout.height * 0.6 * explode : 0)] } : null
  const meshes = parts.filter(part => !part.off).map(part => {
    const mesh = meshOf(part.solid)
    if (part.matrix) for (let i = 0; i < mesh.positions.length; i += 3) mesh.positions.set(applyMatrix(part.matrix, mesh.positions.subarray(i, i + 3)), i)
    return { vertices: shadeMesh(mesh, rgbOf(part.color), () => 0), offset: [0, 0, part.id === 'lid' && explode ? layout.height * 1.5 * explode : 0] }
  })
  return tileViews([...meshes, ...(board ? [board] : [])], { views, width, height, section })
}
