import { edgeSteps, regular, roundedRect, segments } from './solids.js'
import { fitRings, pathRings } from './svgpath.js'

const CORNER_CUT = 1 - Math.SQRT1_2
const PART_CLEARANCE = 1.5
const MIN_LIFT = 3
export const EDGE_REACH = 8

const ALONG = {
  front: ([x, y]) => [x, -y],
  back: ([x, y]) => [x, y],
  right: ([x, y]) => [y, x],
  left: ([x, y]) => [y, -x]
}
const AXES = {
  front: [[1, 0, 0], [0, 0, 1], [0, -1, 0]],
  back: [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  right: [[0, 1, 0], [0, 0, 1], [1, 0, 0]],
  left: [[0, -1, 0], [0, 0, 1], [-1, 0, 0]],
  top: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  bottom: [[-1, 0, 0], [0, 1, 0], [0, 0, -1]]
}
export const axesOfFace = face => AXES[face]

const boundsOf = rings => rings.flat().reduce(([x0, y0, x1, y1], [x, y]) => [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)], [Infinity, Infinity, -Infinity, -Infinity])

const surfaceAt = (ring, along) => {
  let best = -Infinity
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]]
    const [low, high] = a[0] < b[0] ? [a, b] : [b, a]
    if (along < low[0] || along > high[0]) continue
    const t = high[0] === low[0] ? 1 : (along - low[0]) / (high[0] - low[0])
    best = Math.max(best, low[1] + (high[1] - low[1]) * t, high[0] === low[0] ? low[1] : -Infinity)
  }
  return best
}

function outlines(shell, board, kit, lean) {
  const { gap, room, wall, corner } = shell
  if (shell.outline === 'path') {
    const outer = kit.section(fitRings(pathRings(shell.path || ''), null))
    return { outer, inner: kit.grow(outer, -wall, 'Round') }
  }
  if (shell.outline === 'board' && board) {
    const inner = kit.grow(kit.section([board.ring]), gap + lean, 'Round')
    return { outer: kit.grow(inner, wall, 'Round'), inner }
  }
  const [w, d] = board ? [board.w + 2 * gap + room[0] + room[1], board.h + 2 * gap + room[2] + room[3]] : shell.inside
  const [cx, cy] = board ? [(room[1] - room[0]) / 2, (room[3] - room[2]) / 2] : [0, 0]
  if (shell.outline === 'round') {
    const spread = board ? Math.SQRT2 : 1
    const [rx, ry] = [w / 2 * spread + lean, d / 2 * spread + lean]
    const ring = extra => regular(segments(Math.max(rx, ry) + extra), rx + extra, ry + extra, 0, [cx, cy])
    return { outer: kit.section([ring(wall)]), inner: kit.section([ring(0)]) }
  }
  const innerCorner = Math.max(0, Math.min(corner, Math.min(w, d) / 2 + wall) - wall)
  const extra = lean + (board ? Math.max(0, innerCorner * CORNER_CUT + 0.2 - gap) : 0)
  const ring = more => roundedRect(cx, cy, w + 2 * (extra + more), d + 2 * (extra + more), more ? corner : innerCorner)
  return { outer: kit.section([ring(wall)]), inner: kit.section([ring(0)]) }
}

export function createLayout(shell, board, kit) {
  const over = board ? Math.max(0, ...board.parts.map(part => part.max[2] - board.t)) : 0
  const under = board ? Math.max(0, ...board.parts.map(part => -part.min[2])) : 0
  const lift = board ? shell.lift ?? Math.max(MIN_LIFT, Math.ceil((under + PART_CLEARANCE) * 2) / 2) : 0
  const boardZ = shell.floor + lift
  const boardTop = boardZ + (board?.t || 0)
  const natural = board ? boardTop + over + shell.head + shell.roof : shell.floor + shell.inside[2] + shell.roof
  const height = Math.max(shell.floor + shell.roof + 1, shell.height ?? Math.ceil(natural * 2) / 2)
  const roofZ = height - shell.roof
  const slope = Math.tan(shell.taper * Math.PI / 180)
  const { outer, inner } = outlines(shell, board, kit, slope * boardTop)
  const outerRings = outer.toPolygons()
  const innerRings = inner.toPolygons()
  if (!outerRings.length || !innerRings.length) throw new Error('The walls leave no room inside')
  const bounds = boundsOf(outerRings)
  const reach = Math.min(bounds[2] - bounds[0], bounds[3] - bounds[1]) / 2
  const edge = Math.max(0, Math.min(shell.edge, height / 2 - 0.05, reach * 0.95 - slope * height))
  const connectors = board ? board.parts.filter(part => part.kind === 'connector' && part.side === 'F' && part.gap <= EDGE_REACH).map(part => part.max[2] - board.t) : []
  const natureSplit = !board ? height * 0.6 : boardTop + (connectors.length ? Math.min(...connectors) / 2 : Math.min(4, (roofZ - boardTop) / 2))
  const split = Math.max(shell.floor + 0.5, Math.min(shell.split ?? natureSplit, roofZ - shell.lip - 0.5))

  const levels = (low, high, size) => {
    const steps = edgeSteps(size, shell.edgeStyle)
    const lean = z => -z * slope
    return [...steps.map(([z, inset]) => ({ z: low + z, d: lean(low + z) - inset })), ...[...steps].reverse().map(([z, inset]) => ({ z: high - z, d: lean(high - z) - inset }))]
  }

  const faceAt = (face, [u, v], halfWidth = 0) => {
    if (face === 'top') return { axes: AXES.top, origin: [u, v, height], skin: 0, wall: shell.roof }
    if (face === 'bottom') return { axes: AXES.bottom, origin: [u, v, 0], skin: 0, wall: shell.floor }
    const turned = ring => ring.map(ALONG[face])
    const [outside, insideRing] = [outerRings.map(turned), innerRings.map(turned)]
    const samples = Array.from({ length: 9 }, (_, i) => u + halfWidth * (i / 4 - 1))
    const hits = rings => samples.map(at => Math.max(...rings.map(ring => surfaceAt(ring, at)))).filter(Number.isFinite)
    const outs = hits(outside)
    const shift = v * slope
    const zero = (outs.length ? Math.max(...outs) : 0) - shift
    const ins = hits(insideRing)
    const skin = outs.length ? zero + shift - Math.min(...outs) : 0
    const wall = Math.max(shell.wall, ins.length ? zero + shift - Math.min(...ins) : skin + shell.wall)
    const origin = { front: [u, -zero, v], back: [u, zero, v], right: [zero, u, v], left: [-zero, u, v] }[face]
    return { axes: AXES[face], origin, skin, wall, missed: !outs.length }
  }

  return {
    shell, height, roofZ, boardZ, boardTop, split, edge, slope, lift, over, under, bounds, outer, inner, outerRings, innerRings, faceAt,
    center: [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2],
    outerLevels: () => levels(0, height, edge),
    innerLevels: () => levels(shell.floor, roofZ, Math.min(Math.max(0, edge - Math.min(shell.wall, shell.floor, shell.roof)), (roofZ - shell.floor) / 2 - 0.05))
  }
}
