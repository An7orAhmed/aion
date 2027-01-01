import { BOARD_THICKNESS } from '../shared/mesh3d.js'

const STRIDE = 10
const LIFT = 0.03
const INNER_ALPHA = 0.5
const DIMMEST = 0.35
const EDGE_CELLS = 3
const LEAST_WIDTH = 0.12
const STOPS = [[0.19, 0.07, 0.23], [0.27, 0.36, 0.89], [0.12, 0.72, 0.9], [0.25, 0.92, 0.52], [0.78, 0.94, 0.2], [0.99, 0.66, 0.13], [0.86, 0.2, 0.04]]
export const FLOW_GAP = 2.2

export function heatColor(share) {
  const at = Math.max(0, Math.min(1, Number.isFinite(share) ? share : 0)) * (STOPS.length - 1)
  const low = Math.min(STOPS.length - 2, Math.floor(at))
  return STOPS[low].map((value, channel) => value + (STOPS[low + 1][channel] - value) * (at - low))
}
export const GRADIENT = `linear-gradient(90deg, ${STOPS.map(stop => `rgb(${stop.map(value => Math.round(value * 255)).join(' ')})`).join(', ')})`

const facesOf = layer => layer === 'F.Cu' ? [[1, 1]] : layer === 'B.Cu' ? [[-1, 1]] : [[1, INNER_ALPHA], [-1, INNER_ALPHA]]

export function createCopperMesh({ tracks, cells }, toBoard) {
  const order = { 'F.Cu': 1, 'B.Cu': 1 }
  const sorted = tracks.map((track, index) => ({ track, index })).sort((a, b) => (order[a.track.layer] || 0) - (order[b.track.layer] || 0))
  const pieces = sorted.flatMap(({ track, index }) => facesOf(track.layer).map(([side, alpha]) => ({ track, index, side, alpha })))
  const areas = cells.flatMap((cell, index) => facesOf(cell.layer).map(([side, alpha]) => ({ cell, index, side, alpha })))
  const data = new Float32Array((pieces.length + areas.length) * 6 * STRIDE)
  const offsets = new Float32Array(tracks.length)
  const lengths = new Float32Array(tracks.length)
  const ends = new Map()
  tracks.forEach((track, index) => {
    const start = ends.get(track.id) || 0
    lengths[index] = start
    ends.set(track.id, start + Math.hypot(track.to[0] - track.from[0], track.to[1] - track.from[1]))
  })
  const put = (at, [x, y], z) => {
    data[at] = x
    data[at + 1] = y
    data[at + 2] = z
  }
  const heightOf = (side, level) => side * (BOARD_THICKNESS / 2 + LIFT * level)
  areas.forEach(({ cell, side }, place) => {
    const [x0, y0] = toBoard([cell.x, cell.y])
    const [x1, y1] = toBoard([cell.x + cell.size, cell.y + cell.size])
    ;[[x0, y0], [x1, y0], [x1, y1], [x0, y0], [x1, y1], [x0, y1]].forEach((point, corner) => put((place * 6 + corner) * STRIDE, point, heightOf(side, 0.5)))
  })
  pieces.forEach(({ track, index, side, alpha }, place) => {
    const [from, to] = [toBoard(track.from), toBoard(track.to)]
    const size = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1
    const half = Math.max(LEAST_WIDTH, track.width) / 2
    const [nx, ny] = [-(to[1] - from[1]) / size * half, (to[0] - from[0]) / size * half]
    const z = heightOf(side, alpha === 1 ? 2 : 1)
    ;[[from, 1], [to, 1], [to, -1], [from, 1], [to, -1], [from, -1]].forEach(([point, way], corner) => {
      const at = ((areas.length + place) * 6 + corner) * STRIDE
      put(at, [point[0] + nx * way, point[1] + ny * way], z)
      data[at + 7] = lengths[index] + (point === to ? size : 0)
    })
  })
  const ink = (at, color, alpha) => {
    data[at + 3] = color[0]
    data[at + 4] = color[1]
    data[at + 5] = color[2]
    data[at + 6] = alpha
  }
  const speeds = new Float32Array(tracks.length)
  return {
    data,
    paint({ trackShare, cellShare, speedOf, trackAlpha = 1 }) {
      areas.forEach(({ cell, index, alpha }, place) => {
        const share = cellShare(index)
        const isKnown = Number.isFinite(share)
        for (let corner = 0; corner < 6; corner++) ink((place * 6 + corner) * STRIDE, heatColor(share), isKnown ? 0.8 * alpha * Math.max(DIMMEST, Math.min(1, cell.area / cell.size ** 2)) : 0)
      })
      for (let index = 0; index < speeds.length; index++) speeds[index] = speedOf ? speedOf(index) : 0
      pieces.forEach(({ index, alpha }, place) => {
        const shares = [trackShare(index, 0), trackShare(index, 1)]
        const colors = shares.map(heatColor)
        ;[0, 1, 1, 0, 1, 0].forEach((end, corner) => {
          const at = ((areas.length + place) * 6 + corner) * STRIDE
          ink(at, colors[end], Number.isFinite(shares[end]) ? alpha * trackAlpha : 0)
          data[at + 9] = speeds[index] ? 1 : 0
        })
      })
    },
    move(seconds) {
      let isMoving = false
      for (let index = 0; index < offsets.length; index++) if (speeds[index]) {
        offsets[index] = (offsets[index] + speeds[index] * seconds) % FLOW_GAP
        isMoving = true
      }
      if (isMoving) pieces.forEach(({ index }, place) => {
        for (let corner = 0; corner < 6; corner++) data[((areas.length + place) * 6 + corner) * STRIDE + 8] = offsets[index]
      })
      return isMoving
    }
  }
}

export function gridColors({ cols, rows, inside }, values, shareOf) {
  const known = Uint8Array.from({ length: cols * rows }, (_, cell) => inside ? inside[cell] : 1)
  const filled = Float32Array.from(values)
  for (let turn = 0; turn < EDGE_CELLS; turn++) {
    const before = known.slice()
    for (let cell = 0; cell < before.length; cell++) {
      if (before[cell]) continue
      const near = [cell % cols > 0 && cell - 1, cell % cols < cols - 1 && cell + 1, cell - cols, cell + cols].filter(next => next !== false && before[next])
      if (!near.length) continue
      filled[cell] = near.reduce((sum, next) => sum + filled[next], 0) / near.length
      known[cell] = 1
    }
  }
  const colors = new Uint8Array(cols * rows * 4)
  filled.forEach((value, cell) => colors.set([...heatColor(shareOf(value)).map(part => part * 255), 255], cell * 4))
  return colors
}

export function gridMesh({ cols, rows, x, y, dx, dy }, { values, z, shareOf, alpha }, toBoard) {
  const data = new Float32Array(cols * rows * 6 * STRIDE)
  const corner = (column, row) => {
    let [sum, count] = [0, 0]
    for (const [c, r] of [[column - 1, row - 1], [column, row - 1], [column - 1, row], [column, row]]) {
      if (c < 0 || r < 0 || c >= cols || r >= rows) continue
      sum += values[r * cols + c]
      count++
    }
    return shareOf(sum / count)
  }
  let at = 0
  for (let cell = 0; cell < cols * rows; cell++) {
    const [column, row] = [cell % cols, Math.floor(cell / cols)]
    for (const [right, down] of [[0, 0], [1, 0], [1, 1], [0, 0], [1, 1], [0, 1]]) {
      const share = corner(column + right, row + down)
      data.set([...toBoard([x + (column + right) * dx, y + (row + down) * dy]), z, ...heatColor(share), alpha(share), 0, 0, 0], at)
      at += STRIDE
    }
  }
  return data
}
