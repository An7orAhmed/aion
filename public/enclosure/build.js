import { SIDES, homeOf } from './model.js'
import { applyMatrix, createKit, matrixOf } from './solids.js'
import { createLayout } from './layout.js'
import { freeAxes, gridSpots, mirrored, toolFor, turned } from './tools.js'
import { addRests, addScrews, addStandoffs, cornerRoom, cornerSpots, joinOf, pickScrew, snapRidges } from './fasten.js'

const EPSILON = 0.01

function withCornerRoom(shell, board, join, screw) {
  if (join !== 'corner' || !board || !['rect', 'path'].includes(shell.outline)) return shell
  const extra = cornerRoom(screw)
  const [left, right, front, back] = shell.room
  return { ...shell, room: [Math.max(left, extra), Math.max(right, extra), front, back] }
}

function refTarget(item, board, layout) {
  const part = board?.parts.find(entry => entry.ref === item.ref)
  if (!part) throw new Error(`${item.ref} is not on the board`)
  const on = item.on || part.face
  const margin = 2 * (item.margin ?? 0.6)
  const [x, y] = [(part.min[0] + part.max[0]) / 2, (part.min[1] + part.max[1]) / 2]
  const [w, d] = [part.max[0] - part.min[0], part.max[1] - part.min[1]]
  const low = part.side === 'B' ? part.min[2] : Math.max(part.min[2], board.t)
  const high = part.side === 'B' ? Math.min(part.max[2], 0) : part.max[2]
  const flat = on === 'top' || on === 'bottom'
  const along = on === 'front' || on === 'back'
  const at = flat ? [x, y] : [along ? x : y, layout.boardZ + (low + high) / 2]
  const size = flat ? [w, d] : [along ? w : d, high - low]
  return {
    ...item, on, at: [at[0] + item.at[0], at[1] + item.at[1]],
    size: item.size || size.map(value => value + margin), d: item.d || Math.max(...size) + margin
  }
}

function toolsOf(kit, source, { layout, board, files }) {
  const item = source.ref ? refTarget(source, board, layout) : source
  const tools = []
  const frames = []
  const spots = gridSpots(item.repeat)
  const reach = Math.max(1, ...(item.size || [item.d || 1])) / 2
  for (const spot of mirrored(item, item.mirror, layout?.center || [0, 0])) {
    let axes
    let origin
    let face = null
    if (spot.on) {
      face = layout.faceAt(spot.on, spot.at, reach + Math.max(0, ...spots.map(([dx]) => Math.abs(dx))))
      if (face.missed) throw new Error('Off the wall, move it back')
      axes = face.axes
      origin = face.origin
      if (item.inside) {
        origin = origin.map((value, k) => value - axes[2][k] * face.wall)
        axes = [axes[0].map(value => -value), axes[1], axes[2].map(value => -value)]
      }
    } else {
      axes = freeAxes({ ...item, turn: 0 })
      origin = spot.at
    }
    const tool = toolFor(kit, item, { face, files })
    const spun = turned(axes, item.turn)
    for (const [dx, dy] of spots) {
      const center = origin.map((value, k) => value + axes[0][k] * dx + axes[1][k] * dy)
      const matrix = matrixOf(spun, center)
      tools.push(kit.place(tool.solid, matrix))
      frames.push({ matrix, size: tool.size, low: tool.low, high: tool.high })
    }
  }
  return { solid: kit.mark(kit.union(tools)), frame: { ...frames[0], count: frames.length, on: item.on || null, at: item.at, resized: { size: item.size, d: item.d } } }
}

function splitShell(kit, layout, solid, join) {
  const { split, shell, bounds, outer, inner, slope } = layout
  const [x0, y0, x1, y1] = [bounds[0] - 500, bounds[1] - 500, bounds[2] + 500, bounds[3] + 500]
  const below = kit.box([x0, y0, -500], [x1, y1, split])
  const above = kit.box([x0, y0, split], [x1, y1, layout.height + 500])
  if (shell.lip <= 0) return { base: kit.both(solid, below), lid: kit.both(solid, above) }
  const lean = -split * slope
  const wall = kit.grow(outer, lean - shell.wall / 2, 'Round')
  const hollow = kit.grow(inner, lean - EPSILON, 'Round')
  const ring = (edge, low, high) => kit.cut(kit.extrude(edge, low, high), kit.extrude(hollow, low - 1, high + 1))
  const tongue = kit.both(solid, ring(wall, split - EPSILON, split + shell.lip))
  const pocket = ring(kit.grow(wall, shell.fit, 'Round'), split - 1, split + shell.lip + shell.fit)
  let base = kit.add(kit.both(solid, below), tongue)
  let lid = kit.cut(kit.both(solid, above), pocket)
  const ridges = join === 'snap' && shell.lip >= 2 ? snapRidges(kit, layout, wall, tongue) : []
  if (ridges.length) {
    base = kit.add(base, kit.union(ridges.map(ridge => ridge.ridge)))
    lid = kit.cut(lid, kit.union(ridges.map(ridge => ridge.groove)))
  }
  return { base, lid, ridges: ridges.length }
}

function fastenShell(kit, context, sides, solid, issues) {
  const { layout, board, join, screw } = context
  const hardware = []
  const groups = { base: { posts: [], holes: [] }, lid: { posts: [], holes: [] } }
  const usesBoard = join === 'board' && board?.holes.length
  if (join === 'board' && !usesBoard) issues.push({ level: 'error', text: 'The board has no mounting holes, close with corner or snap' })
  if (usesBoard || join === 'corner') {
    const spots = usesBoard ? board.holes.map(({ x, y }) => [x, y]) : cornerSpots(layout, screw)
    const screws = addScrews(kit, layout, board, spots, screw, Boolean(usesBoard))
    groups.base = screws.base
    groups.lid = screws.lid
    if (screws.failed) issues.push({ level: 'error', text: `No ${screw} screw fits, add height or use a smaller screw` })
    else {
      hardware.push({ count: spots.length, name: `${screw}×${screws.length}`, use: 'case' })
      if (layout.shell.thread === 'insert') hardware.push({ count: spots.length, name: `${screw} heat insert`, use: 'case' })
    }
  }
  if (board && !usesBoard) {
    if (board.holes.length) {
      const { posts, holes, length } = addStandoffs(kit, layout, board, pickScrew({ ...layout.shell, screw: 'auto' }, board.holes))
      groups.base.posts.push(...posts)
      groups.base.holes.push(...holes)
      hardware.push({ count: posts.length, name: `${pickScrew({ ...layout.shell, screw: 'auto' }, board.holes)}×${length}`, use: 'board' })
    } else {
      const rests = addRests(kit, layout, board)
      groups.base.posts.push(...rests.base)
      groups.lid.posts.push(...rests.lid)
      if (!rests.complete) issues.push({ level: 'warn', text: 'Board corners are full, some rests are missing' })
    }
  }
  const out = {}
  for (const side of ['base', 'lid']) {
    const { posts, holes } = groups[side]
    out[side] = sides[side]
    if (posts.length) out[side] = kit.add(out[side], kit.mark(kit.both(kit.union(posts), solid)))
    if (holes.length) out[side] = kit.cut(out[side], kit.mark(kit.union(holes)))
  }
  return { ...out, hardware }
}

const cleanError = error => error?.name === 'ManifoldError' ? `Bad geometry (${error.code})` : error.message

export function buildCase(wasm, doc, board, files = {}) {
  const kit = createKit(wasm)
  const issues = []
  const owners = new Map()
  const frames = {}
  const solids = {}
  let layout = null
  let hardware = []
  try {
    const context = { board, files, layout: null }
    if (doc.shell) {
      context.join = joinOf(doc.shell, board)
      context.screw = pickScrew(doc.shell, context.join === 'board' ? board?.holes : [])
      layout = context.layout = createLayout(withCornerRoom(doc.shell, board, context.join, context.screw), board, kit)
    }

    const apply = home => {
      for (const item of doc.items) {
        if (item.off || homeOf(item) !== home) continue
        try {
          if ((item.on || item.ref) && !layout) throw new Error('Faces need a case')
          if (item.on && !SIDES[home]) throw new Error('Faces work on the case only, use a position')
          const { solid, frame } = toolsOf(kit, item, context)
          solid.volume()
          owners.set(solid.originalID(), item.id)
          frames[item.id] = frame
          if (item.op === 'add') solids[home] = solids[home] ? kit.add(solids[home], solid) : solid
          else if (!solids[home]) throw new Error('Nothing to cut yet')
          else {
            const before = solids[home].volume()
            solids[home] = kit.cut(solids[home], solid)
            if (before - solids[home].volume() < 0.01) issues.push({ level: 'warn', id: item.id, text: 'Cuts nothing' })
          }
        } catch (error) {
          issues.push({ level: 'error', id: item.id, text: cleanError(error) })
        }
      }
    }

    if (layout) {
      const body = kit.mark(kit.stack(layout.outer, layout.outerLevels()))
      const hollow = kit.mark(kit.stack(layout.inner, layout.innerLevels()))
      solids.shell = kit.cut(body, hollow)
      apply('shell')
      const sides = splitShell(kit, layout, solids.shell, context.join)
      if (context.join === 'snap' && sides.ridges !== undefined && sides.ridges < 2) issues.push({ level: 'warn', text: 'No room for the snap ridges, use a taller lip' })
      const closed = fastenShell(kit, context, sides, body, issues)
      hardware = closed.hardware
      solids.base = closed.base
      solids.lid = closed.lid
      delete solids.shell
      apply('base')
      apply('lid')
    }
    for (const part of doc.parts) apply(part.id)
  } catch (error) {
    issues.push({ level: 'error', text: cleanError(error) })
  }

  const parts = [
    ...(solids.base ? [{ id: 'base', name: 'Base', color: doc.shell.colors.base, solid: solids.base }] : []),
    ...(solids.lid ? [{ id: 'lid', name: 'Lid', color: doc.shell.colors.lid, solid: solids.lid }] : []),
    ...doc.parts.filter(part => solids[part.id]).map(part => {
      const matrix = matrixOf(freeAxes(part), part.at)
      return { id: part.id, name: part.name, color: part.color, off: part.off, custom: true, matrix, solid: solids[part.id] }
    })
  ].filter(part => {
    if (!part.solid.isEmpty()) return true
    issues.push({ level: 'error', text: `${part.name} is empty` })
    return false
  })
  for (const part of doc.parts) if (!solids[part.id]) issues.push({ level: 'warn', text: `${part.name} has no shapes yet` })
  return { kit, layout, parts, owners, frames, issues, hardware, free: kit.free }
}

export const inWorld = (frame, matrix) => matrix ? { ...frame, matrix: matrixOf([0, 1, 2].map(k => {
  const origin = applyMatrix(matrix, [0, 0, 0])
  return applyMatrix(matrix, [...frame.matrix.slice(k * 4, k * 4 + 3)]).map((value, i) => value - origin[i])
}), applyMatrix(matrix, frame.matrix.slice(12, 15))) } : frame
