import { ringProbe } from '../../circuit/shared/geometry.js'
import { SCREWS, SCREW_LENGTHS } from './model.js'
import { createLayout } from './layout.js'

const POST_WALL = 1.8
const HEAD_WALL = 1.4
const MIN_SEAT = 2
const REST = 5
const REST_FIT = 0.2
const WALL_BITE = 0.8
const BOARD_AIR = 0.3
const MAX_GROW = 10
const SNAP = { radius: 0.7, out: 0.45, length: 0.22 }

export function pickScrew(shell, holes = []) {
  if (shell.screw !== 'auto') return shell.screw
  if (!holes.length) return 'M3'
  const tightest = Math.min(...holes.map(hole => hole.d))
  return Object.keys(SCREWS).reverse().find(name => SCREWS[name].d <= tightest + 0.05) || 'M2'
}

export const joinOf = (shell, board) => shell.join === 'auto' ? (board?.holes.length >= 3 ? 'board' : 'snap') : shell.join

function chooseLength({ near, far, between, screw }) {
  const deepest = Math.max(MIN_SEAT, near - screw.headHeight)
  for (const length of SCREW_LENGTHS) {
    const least = Math.max(2 * screw.d, length - between - deepest)
    const most = Math.min(far - 1, length - between - MIN_SEAT)
    if (least > most) continue
    const bite = Math.max(least, Math.min(most, 2.5 * screw.d))
    return { length, seat: length - between - bite, bite }
  }
  return null
}

const boreOf = (screw, shell) => shell.thread === 'insert' ? screw.insert : screw.tap

function column(kit, { x, y, near, far, between, screw, shell, fit }) {
  const { seat, bite, length } = chooseLength({ near, far, between, screw })
  const bore = boreOf(screw, shell) / 2
  const headRadius = screw.head / 2
  const headPost = kit.rod(x, y, 0.2, near, headRadius + HEAD_WALL)
  const headHole = kit.union([kit.rod(x, y, -1, near + 1, screw.clear / 2), kit.rod(x, y, -1, near - seat, headRadius)])
  const start = near + between + fit
  const threadPost = kit.rod(x, y, start, near + between + far - 0.2, bore + POST_WALL)
  const threadHole = kit.rod(x, y, start - 1, start + Math.min(far - 1, bite + 1), bore)
  return { headPost, headHole, threadPost, threadHole, length }
}

const reachOf = (layout, usesBoard) => {
  const [low, high] = usesBoard ? [layout.boardZ, layout.height - layout.boardTop] : [layout.split, layout.height - layout.split]
  return layout.shell.screwFrom === 'top' ? { near: high, far: low } : { near: low, far: high }
}

const bossRadius = (screw, shell) => Math.max(screw.head / 2 + HEAD_WALL, boreOf(screw, shell) / 2 + POST_WALL)

function widened(shell, by) {
  if (!by || shell.outline === 'path') return shell
  if (shell.outline === 'board') return { ...shell, gap: shell.gap + by }
  const [left, right, front, back] = shell.room
  return { ...shell, room: [left + by, right + by, front, back] }
}

function raised(shell, layout, by, usesBoard) {
  if (!by) return shell
  if (usesBoard && shell.screwFrom === 'top') return { ...shell, lift: layout.lift + by }
  return { ...shell, head: shell.head + by }
}

export function planClosing(kit, shell, board) {
  const join = joinOf(shell, board)
  const usesBoard = join === 'board' && Boolean(board?.holes.length)
  const plain = createLayout(shell, board, kit)
  if (!usesBoard && join !== 'corner') return { join, usesBoard, layout: plain }
  const wanted = pickScrew(shell, usesBoard ? board.holes : [])
  const sizes = Object.keys(SCREWS)
  const names = shell.screw === 'auto' ? sizes.slice(0, sizes.indexOf(wanted) + 1).reverse() : [wanted]
  const canGrow = shell.height === null && !(usesBoard && shell.screwFrom === 'top' && shell.lift !== null)
  const between = usesBoard ? board.t : 0
  for (let up = 0; up <= (canGrow ? MAX_GROW : 0); up += 0.5) {
    const tall = raised(shell, plain, up, usesBoard)
    const layout = up ? createLayout(tall, board, kit) : plain
    const name = names.find(entry => chooseLength({ ...reachOf(layout, usesBoard), between, screw: SCREWS[entry] }))
    if (!name) continue
    if (usesBoard) return { join, usesBoard, layout, name, spots: board.holes.map(({ x, y }) => [x, y]) }
    for (let out = 0; out <= (board && shell.outline !== 'path' ? 2 * MAX_GROW : 0); out++) {
      const wide = out ? createLayout(widened(tall, out), board, kit) : layout
      const spots = cornerSpots(wide, name, board)
      if (spots) return { join, usesBoard, layout: wide, name, spots }
    }
    return { join, usesBoard, layout, failed: 'No room for corner screws, make the outline bigger' }
  }
  return { join, usesBoard, layout: plain, failed: `No ${wanted} screw fits, add height or use a smaller screw` }
}

export function addScrews(kit, layout, board, spots, name, usesBoard) {
  const { shell, height } = layout
  const screw = SCREWS[name]
  const fromTop = shell.screwFrom === 'top'
  const { near, far } = reachOf(layout, usesBoard)
  const out = { base: { posts: [], holes: [] }, lid: { posts: [], holes: [] }, length: 0 }
  const turn = solid => fromTop ? kit.keep(kit.keep(solid.rotate(180, 0, 0)).translate(0, 0, height)) : solid
  for (const [x, y] of spots) {
    const parts = column(kit, { x, y: fromTop ? -y : y, near, far, between: usesBoard ? board.t : 0, screw, shell, fit: usesBoard ? 0.1 : 0.05 })
    const [headSide, threadSide] = fromTop ? [out.lid, out.base] : [out.base, out.lid]
    headSide.posts.push(turn(parts.headPost))
    headSide.holes.push(turn(parts.headHole))
    threadSide.posts.push(turn(parts.threadPost))
    threadSide.holes.push(turn(parts.threadHole))
    out.length = parts.length
  }
  return out
}

export function addStandoffs(kit, layout, board, name) {
  const screw = SCREWS[name]
  const bore = boreOf(screw, layout.shell) / 2
  const deep = Math.max(0.8, Math.min(layout.shell.floor - 1, 1))
  const posts = board.holes.map(({ x, y }) => kit.rod(x, y, layout.shell.floor - 0.3, layout.boardZ, bore + POST_WALL))
  const holes = board.holes.map(({ x, y }) => kit.rod(x, y, layout.shell.floor - deep, layout.boardZ + 1, bore))
  const room = layout.lift + deep + board.t - 1
  const length = SCREW_LENGTHS.filter(size => size <= room + 0.01).at(-1) || SCREW_LENGTHS[0]
  return { posts, holes, length }
}

const overlaps = (part, [x0, y0, x1, y1], pad = 0.5) => part.min[0] - pad < x1 && part.max[0] + pad > x0 && part.min[1] - pad < y1 && part.max[1] + pad > y0

function restSpots(board, isBlocked) {
  const [w, h] = [board.w / 2, board.h / 2]
  const inset = REST / 2 - 1.5
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    for (let step = 0; step < 24; step++) {
      const move = step * 2
      for (const [x, y] of [[w - inset - move, h - inset], [w - inset, h - inset - move]]) {
        if (x < 0 || y < 0) continue
        const box = [sx * x - REST / 2, sy * y - REST / 2, sx * x + REST / 2, sy * y + REST / 2]
        if (!isBlocked(box)) return box
      }
    }
    return null
  }).filter(Boolean)
}

export function addRests(kit, layout, board) {
  const blockedBelow = box => board.parts.some(part => part.min[2] < -0.05 && overlaps(part, box))
  const blockedAbove = box => board.parts.some(part => part.max[2] > board.t + 0.05 && overlaps(part, box))
  const block = ([x0, y0, x1, y1], low, high) => kit.box([x0, y0, low], [x1, y1, high])
  const under = restSpots(board, blockedBelow)
  const over = restSpots(board, blockedAbove)
  return {
    base: under.map(box => block(box, layout.shell.floor - 0.3, layout.boardZ)),
    lid: over.map(box => block(box, layout.boardTop + REST_FIT, layout.roofZ + 0.3)),
    complete: under.length === 4 && over.length === 4
  }
}

function cornerSpots(layout, name, board) {
  const radius = bossRadius(SCREWS[name], layout.shell)
  const [cx, cy] = layout.center
  const [x0, y0, x1, y1] = layout.bounds
  const probes = layout.innerRings.map(ringProbe)
  const onBoard = board ? ringProbe(board.ring) : () => -Infinity
  const isFree = (x, y) => Math.max(...probes.map(probe => probe(x, y))) >= radius - WALL_BITE && onBoard(x, y) <= -radius - BOARD_AIR
  const [spanX, spanY] = [(x1 - x0) / 2, (y1 - y0) / 2]
  const reach = Math.min(40, Math.hypot(spanX, spanY))
  const spots = [[x0, y0, 1, 1], [x1, y0, -1, 1], [x1, y1, -1, -1], [x0, y1, 1, -1]].map(([tx, ty, sx, sy]) => {
    for (let away = radius; away < reach; away += 0.5) {
      for (const lean of [45, 35, 55, 25, 65, 15, 75]) {
        const [dx, dy] = [Math.cos(lean * Math.PI / 180) * away, Math.sin(lean * Math.PI / 180) * away]
        if (dx < spanX && dy < spanY && isFree(tx + sx * dx, ty + sy * dy)) return [tx + sx * dx, ty + sy * dy]
      }
    }
    return null
  })
  return spots.every(Boolean) ? spots : null
}

export function pryNotches(kit, layout) {
  const { shell, split, center } = layout
  return ['left', 'right'].map(face => {
    const { origin: [x], skin, wall, missed } = layout.faceAt(face, [center[1], split], shell.pry / 2)
    if (missed) return null
    const deep = skin + wall * 0.45
    return kit.box([x - deep, center[1] - shell.pry / 2, split - 0.01], [x + deep, center[1] + shell.pry / 2, split + 1.4])
  }).filter(Boolean)
}

export function snapRidges(kit, layout, middle, tongue) {
  const { split, shell } = layout
  const z = split + shell.lip * 0.55
  const [x0, y0, x1, y1] = middle.toPolygons().flat().reduce(([a, b, c, d], [x, y]) => [Math.min(a, x), Math.min(b, y), Math.max(c, x), Math.max(d, y)], [Infinity, Infinity, -Infinity, -Infinity])
  const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2]
  const sides = [[[cx, y0], [1, 0], x1 - x0], [[cx, y1], [1, 0], x1 - x0], [[x0, cy], [0, 1], y1 - y0], [[x1, cy], [0, 1], y1 - y0]]
  const found = []
  for (const [[sx, sy], [ax, ay], span] of sides) {
    const inward = [sx === cx ? 0 : Math.sign(cx - sx), sy === cy ? 0 : Math.sign(cy - sy)]
    const full = Math.max(5, Math.min(30, span * SNAP.length))
    const tries = [full, Math.max(4, full / 2), 4].flatMap(length => [0, 0.2, -0.2, 0.32, -0.32].map(shift => [length, shift]))
    for (const [length, shift] of tries) {
      const [x, y] = [sx + ax * shift * span, sy + ay * shift * span]
      const half = [Math.abs(ax) * length / 2 + Math.abs(ay) * 0.2, Math.abs(ay) * length / 2 + Math.abs(ax) * 0.2]
      const [px, py] = [x + inward[0] * 0.3, y + inward[1] * 0.3]
      const probe = kit.box([px - half[0], py - half[1], z - 0.3], [px + half[0], py + half[1], z + 0.3])
      if (kit.both(probe, tongue).volume() < probe.volume() * 0.97) continue
      const bar = (radius, extra) => {
        const reach = SNAP.radius - SNAP.out
        const rod = kit.keep(kit.keep(kit.Manifold.cylinder(length + extra, radius, radius, 16, true)).rotate(ax ? [0, 90, 0] : [90, 0, 0]))
        return kit.keep(rod.translate(x + inward[0] * reach, y + inward[1] * reach, z))
      }
      found.push({ ridge: bar(SNAP.radius, 0), groove: bar(SNAP.radius + shell.fit / 2 + 0.05, 1) })
      break
    }
  }
  return found
}
