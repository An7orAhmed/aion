import { SHAPES, SIDES, homeOf, labelOf } from './model.js'
import { applyMatrix, createKit, matrixOf } from './solids.js'
import { freeAxes, gridSpots, mirrored, toolFor, turned, widthOf } from './tools.js'
import { addRests, addScrews, addStandoffs, pickScrew, planClosing, pryNotches, snapRidges } from './fasten.js'

const EPSILON = 0.01
const NEAR = 0.02
const MAX_LOOSE = 64
const ids = new WeakMap()
let lastId = 0

const idOf = thing => {
  if (!thing) return 0
  if (!ids.has(thing)) ids.set(thing, ++lastId)
  return ids.get(thing)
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

function depthTo(ref, board, boardZ, axis, origin) {
  const part = board.parts.find(entry => entry.ref === ref)
  const reach = [part.min, part.max].map(([x, y, z]) => [x, y, z + boardZ])
  const nearest = axis.reduce((sum, value, k) => sum + Math.max(value * reach[0][k], value * reach[1][k]), 0)
  return axis.reduce((sum, value, k) => sum + value * origin[k], 0) - nearest
}

function toolsOf(kit, source, { layout, board, files }) {
  const item = source.ref ? refTarget(source, board, layout) : source
  const tools = []
  const frames = []
  const added = []
  const loose = []
  const spots = gridSpots(item.repeat)
  const reach = widthOf(item) / 2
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
    const tool = toolFor(kit, item, { face, files, target: item.ref && face ? depthTo(item.ref, board, layout.boardZ, axes[2], origin) : null })
    const cap = tool.loose && kit.mark(tool.loose)
    const spun = turned(axes, item.turn)
    for (const [dx, dy] of spots) {
      const center = origin.map((value, k) => value + axes[0][k] * dx + axes[1][k] * dy)
      const matrix = matrixOf(spun, center)
      tools.push(kit.place(tool.solid, matrix))
      if (tool.add) added.push(kit.place(tool.add, matrix))
      if (cap) loose.push({ solid: cap, matrix, flip: tool.flip, home: item.on === 'top' || (item.on !== 'bottom' && center[2] > layout.split) ? 'lid' : 'base' })
      frames.push({ matrix, size: tool.size, low: tool.low, high: tool.high })
    }
  }
  if (loose.length > MAX_LOOSE) throw new Error(`Over ${MAX_LOOSE} loose caps`)
  return { solid: kit.mark(kit.union(tools)), add: added.length ? kit.mark(kit.union(added)) : null, loose, frame: { ...frames[0], count: frames.length, on: item.on || null, at: item.at, resized: { size: item.size, d: item.d } } }
}

function shellSides(kit, layout, plan) {
  const { split, shell, bounds, outer, inner, slope, height } = layout
  const body = kit.mark(kit.stack(outer, layout.outerLevels()))
  const solid = kit.cut(body, kit.mark(kit.stack(inner, layout.innerLevels())))
  const [x0, y0, x1, y1] = [bounds[0] - 500, bounds[1] - 500, bounds[2] + 500, bounds[3] + 500]
  const zones = { base: kit.box([x0, y0, -500], [x1, y1, split]), lid: kit.box([x0, y0, split], [x1, y1, height + 500]) }
  const plain = { base: kit.both(solid, zones.base), lid: kit.both(solid, zones.lid) }
  if (shell.lip <= 0) return { body, zones, sides: plain }
  const lean = -split * slope
  const wall = kit.grow(outer, lean - shell.wall / 2, 'Round')
  const hollow = kit.grow(inner, lean - EPSILON, 'Round')
  const ring = (edge, low, high) => kit.cut(kit.extrude(edge, low, high), kit.extrude(hollow, low - 1, high + 1))
  const lip = ring(wall, split - EPSILON, split + shell.lip)
  const pocket = ring(kit.grow(wall, shell.fit, 'Round'), split - 1, split + shell.lip + shell.fit)
  const tongue = kit.both(solid, lip)
  return {
    body, zones: { ...zones, lip, pocket }, wall, tongue: plan.join === 'snap' && shell.lip >= 2 ? tongue : null,
    sides: { base: kit.add(plain.base, tongue), lid: kit.cut(plain.lid, pocket) }
  }
}

function hardwareOf(kit, { layout, board, plan }, body) {
  const { join, usesBoard, name, spots, failed } = plan
  const { shell } = layout
  const issues = []
  const hardware = []
  const groups = { base: { posts: [], holes: [] }, lid: { posts: [], holes: [] } }
  if (join === 'board' && !usesBoard) issues.push({ level: 'error', text: 'The board has no mounting holes, close with corner or snap' })
  if (failed) issues.push({ level: 'error', text: failed })
  if (spots) {
    const screws = addScrews(kit, layout, board, spots, name, usesBoard)
    groups.base = screws.base
    groups.lid = screws.lid
    hardware.push({ count: spots.length, name: `${name}×${screws.length}`, use: 'case' })
    if (shell.thread === 'insert') hardware.push({ count: spots.length, name: `${name} heat insert`, use: 'case' })
  }
  if (board && !usesBoard) {
    if (board.holes.length) {
      const size = pickScrew({ ...shell, screw: 'auto' }, board.holes)
      const { posts, holes, length } = addStandoffs(kit, layout, board, size)
      groups.base.posts.push(...posts)
      groups.base.holes.push(...holes)
      hardware.push({ count: posts.length, name: `${size}×${length}`, use: 'board' })
    } else {
      const rests = addRests(kit, layout, board)
      groups.base.posts.push(...rests.base)
      groups.lid.posts.push(...rests.lid)
      if (!rests.complete) issues.push({ level: 'warn', text: 'Board corners are full, some rests are missing' })
    }
  }
  if (shell.pry && !spots) groups.lid.holes.push(...pryNotches(kit, layout))
  const solidOf = ({ posts, holes }) => ({
    posts: posts.length ? kit.mark(kit.both(kit.union(posts), body)) : null,
    holes: holes.length ? kit.mark(kit.union(holes)) : null
  })
  return { issues, hardware, base: solidOf(groups.base), lid: solidOf(groups.lid) }
}

function finishSide(kit, solid, { posts, holes }) {
  const filled = posts ? kit.add(solid, posts) : solid
  return holes ? kit.cut(filled, holes) : filled
}

const cleanError = error => error?.name === 'ManifoldError' ? `Bad geometry (${error.code})` : error.message
const touches = (a, b) => a.min.every((value, k) => value < b.max[k] + NEAR && b.min[k] < a.max[k] + NEAR)

export function buildCase(wasm, doc, board, files = {}, cache = null) {
  const kit = createKit(wasm, cache)
  const issues = []
  const owners = new Map()
  const frames = {}
  const states = {}
  const context = { board, files, layout: null, plan: null }
  let hardware = []
  const caps = []
  let shellKey = ''
  let shell = null
  let fixed = null

  const step = (state, kind, solid, id) => {
    const key = `${state.key}|${kind}${id}`
    return kit.memo(key, () => {
      const next = kind === '+' ? kit.add(state.solid, solid) : kit.cut(state.solid, solid)
      return { key, solid: next, changed: Math.abs(state.solid.volume() - next.volume()) >= 0.01 }
    })
  }

  const applyTool = (home, item, tool) => {
    const id = tool.solid.originalID()
    const isAdd = item.op === 'add'
    if (home !== 'shell') {
      if (!states[home]) {
        if (!isAdd) throw new Error('Nothing to cut yet')
        states[home] = { key: `tool${id}`, solid: tool.solid }
        return true
      }
      states[home] = step(states[home], isAdd ? '+' : '-', tool.solid, id)
      return states[home].changed
    }
    const box = tool.solid.boundingBox()
    let changed = false
    for (const side of ['base', 'lid']) {
      if (!touches(box, kit.memo(`${shellKey}|box|${side}|${isAdd}`, () => isAdd ? sideZone(side) : states[side].solid.boundingBox()))) continue
      const piece = kit.memo(`${shellKey}|${side}|${isAdd}|piece${id}`, () => ({ solid: isAdd ? addedPiece(side, tool.solid) : fixed[side].posts ? kit.cut(tool.solid, fixed[side].posts) : tool.solid }))
      if (piece.solid.isEmpty()) continue
      states[side] = step(states[side], isAdd ? '+' : '-', piece.solid, `${id}.${side}`)
      changed ||= states[side].changed
    }
    return changed
  }

  const sideZone = side => {
    const { split, shell: { lip } } = context.layout
    const far = 1e6
    return side === 'base' ? { min: [-far, -far, -far], max: [far, far, split + Math.max(0, lip)] } : { min: [-far, -far, split], max: [far, far, far] }
  }

  const addedPiece = (side, solid) => {
    const { zones } = shell
    let piece = kit.both(solid, zones[side])
    if (side === 'base' && zones.lip) piece = kit.add(piece, kit.both(solid, zones.lip))
    if (side === 'lid' && zones.pocket) piece = kit.cut(piece, zones.pocket)
    return fixed[side].holes ? kit.cut(piece, fixed[side].holes) : piece
  }

  const toolKey = item => `${shellKey}|tool|${JSON.stringify(item)}|${item.file ? idOf(files[item.file]) : ''}`

  const apply = home => {
    for (const item of doc.items) {
      if (item.off || homeOf(item) !== home) continue
      try {
        if ((item.on || item.ref) && !context.layout) throw new Error('Faces need a case')
        if (item.on && !SIDES[home]) throw new Error('Faces work on the case only, use a position')
        const tool = kit.memo(toolKey(item), () => {
          const made = toolsOf(kit, item, context)
          made.solid.volume()
          return made
        })
        owners.set(tool.solid.originalID(), item.id)
        frames[item.id] = tool.frame
        if (tool.add) {
          owners.set(tool.add.originalID(), item.id)
          applyTool(home, { op: 'add' }, { solid: tool.add })
        }
        tool.loose.forEach(({ solid, matrix, flip, home: side }, index) => {
          owners.set(solid.originalID(), item.id)
          caps.push({ id: `${item.id}-${index + 1}`, name: `${labelOf(item)}${tool.loose.length > 1 ? ` ${index + 1}` : ''}`, color: item.color || SHAPES[item.type].loose, custom: true, loose: item.id, home: side, flip, matrix, key: `loose${solid.originalID()}`, solid })
        })
        if (item.type === 'hatch') hardware.push({ count: 2 * tool.loose.length, name: 'M3×8', use: 'hatch' })
        if (!applyTool(home, item, tool) && item.op === 'cut') issues.push({ level: 'warn', id: item.id, text: 'Cuts nothing' })
      } catch (error) {
        issues.push({ level: 'error', id: item.id, text: cleanError(error) })
      }
    }
  }

  const addRidges = () => {
    const { layout } = context
    const band = { min: [-1e6, -1e6, layout.split], max: [1e6, 1e6, layout.split + layout.shell.lip] }
    const near = doc.items.filter(item => !item.off && item.op === 'cut' && homeOf(item) === 'shell' && frames[item.id]).map(item => kit.memo(toolKey(item), () => toolsOf(kit, item, context)).solid).filter(solid => touches(solid.boundingBox(), band))
    const key = `${shellKey}|ridges|${near.map(solid => solid.originalID())}`
    const found = kit.memo(key, () => {
      const list = snapRidges(kit, layout, shell.wall, near.length ? kit.cut(shell.tongue, kit.union(near)) : shell.tongue)
      return { count: list.length, ridges: list.length ? kit.union(list.map(entry => entry.ridge)) : null, grooves: list.length ? kit.union(list.map(entry => entry.groove)) : null }
    })
    if (found.count < 2) issues.push({ level: 'warn', text: 'No room for the snap ridges, use a taller lip' })
    if (!found.count) return
    states.base = step(states.base, '+', found.ridges, key)
    states.lid = step(states.lid, '-', found.grooves, key)
  }

  try {
    if (doc.shell) {
      const { colors, ...form } = doc.shell
      shellKey = `${JSON.stringify(form)}|${idOf(board)}`
      context.plan = kit.memo(`${shellKey}|plan`, () => planClosing(kit, doc.shell, board))
      context.layout = context.plan.layout
      shell = kit.memo(`${shellKey}|sides`, () => shellSides(kit, context.layout, context.plan))
      fixed = kit.memo(`${shellKey}|fixed`, () => hardwareOf(kit, context, shell.body))
      issues.push(...fixed.issues)
      hardware = [...fixed.hardware]
      for (const side of ['base', 'lid']) states[side] = kit.memo(`${shellKey}|${side}`, () => ({ key: `${shellKey}|${side}`, solid: finishSide(kit, shell.sides[side], fixed[side]) }))
      apply('shell')
      if (context.plan.join === 'snap' && context.layout.shell.lip > 0) {
        if (shell.tongue) addRidges()
        else issues.push({ level: 'warn', text: 'No room for the snap ridges, use a taller lip' })
      }
      apply('base')
      apply('lid')
    }
    for (const part of doc.parts) apply(part.id)
  } catch (error) {
    issues.push({ level: 'error', text: cleanError(error) })
  }

  const parts = [
    ...(states.base ? [{ id: 'base', name: 'Base', color: doc.shell.colors.base, ...states.base }] : []),
    ...(states.lid ? [{ id: 'lid', name: 'Lid', color: doc.shell.colors.lid, ...states.lid }] : []),
    ...doc.parts.filter(part => states[part.id]).map(part => ({ id: part.id, name: part.name, color: part.color, off: part.off, custom: true, matrix: matrixOf(freeAxes(part), part.at), ...states[part.id] })),
    ...caps
  ].filter(part => {
    if (!part.solid.isEmpty()) return true
    issues.push({ level: 'error', text: `${part.name} is empty` })
    return false
  })
  for (const part of doc.parts) if (!states[part.id]) issues.push({ level: 'warn', text: `${part.name} has no shapes yet` })
  return { kit, layout: context.layout, shellKey, screwSpots: context.plan?.spots || [], parts, owners, frames, issues, hardware, free: kit.free }
}

export const inWorld = (frame, matrix) => matrix ? { ...frame, matrix: matrixOf([0, 1, 2].map(k => {
  const origin = applyMatrix(matrix, [0, 0, 0])
  return applyMatrix(matrix, [...frame.matrix.slice(k * 4, k * 4 + 3)]).map((value, i) => value - origin[i])
}), applyMatrix(matrix, frame.matrix.slice(12, 15))) } : frame
