import { strokeText } from '../../circuit/shared/strokefont.js'
import { edgeSteps, matrixOf, regular, rotationAxes, roundedRect, segments } from './solids.js'
import { fitRings, pathRings } from './svgpath.js'
import { portRings, portWidth } from './ports.js'
import { controlFor, controlWidth } from './controls.js'
import { SHAPES } from './model.js'

const FREE_DEPTH = 10
const ADD_DEPTH = 2
const OVERCUT = 1
const CAP = 0.72
const BURY = 0.6

function textRings(kit, { text, height, weight }) {
  const wide = weight ?? Math.max(0.5, height * 0.16)
  const strokes = strokeText(text, 0, 0, Math.max(0.1, height - wide) / CAP)
  const dot = kit.keep(kit.CrossSection.circle(wide / 2, 12))
  const pieces = strokes.flatMap(points => points.slice(1).map((point, i) => {
    const ends = [points[i], point].map(([x, y]) => kit.keep(dot.translate([x, -y - (height - wide) / 2])))
    return kit.keep(kit.CrossSection.hull(ends))
  }))
  if (!pieces.length) throw new Error('Text is empty')
  return kit.keep(kit.CrossSection.union(pieces))
}

function ventRings({ size: [w, h], pattern, hole, bar }) {
  const pitch = hole + bar
  const spread = (length, step) => {
    const count = Math.max(1, Math.floor((length + bar) / step))
    return Array.from({ length: count }, (_, i) => (i - (count - 1) / 2) * step)
  }
  if (pattern === 'slots') return spread(w, pitch).map(x => roundedRect(x, 0, hole, Math.max(h, hole), hole / 2))
  if (pattern === 'bars') return spread(h, pitch).map(y => roundedRect(0, y, Math.max(w, hole), hole, hole / 2))
  if (pattern === 'holes') return spread(w, pitch).flatMap(x => spread(h, pitch).map(y => regular(24, hole / 2, hole / 2, 0, [x, y])))
  const rowStep = pitch * Math.sqrt(3) / 2
  return spread(h, rowStep).flatMap((y, row) => spread(w - (row % 2 ? pitch : 0), pitch).map(x => regular(6, hole / Math.sqrt(3), hole / Math.sqrt(3), Math.PI / 6, [x, y])))
}

export const widthOf = item => item.type === 'port' ? portWidth(item.port) : SHAPES[item.type].control ? controlWidth(item) : Math.max(1, ...(item.size || [item.d || 1]))

function outlineOf(kit, item) {
  const { type, size, d } = item
  if (type === 'box') return kit.section([roundedRect(0, 0, ...size, item.radius)])
  if (type === 'cylinder') return kit.section([regular(segments(d / 2), d / 2)])
  if (type === 'poly') return kit.section([regular(item.sides, d / 2, d / 2, Math.PI / 2)])
  if (type === 'path') return kit.section(fitRings(pathRings(item.path), size))
  if (type === 'text') return textRings(kit, item)
  if (type === 'vent') return kit.section(ventRings(item))
  if (type === 'port') return portRings(kit, item.port, item.spare)
  if (type === 'keyhole') {
    const slot = roundedRect(0, item.length / 2, item.slot, item.length + item.slot, item.slot / 2)
    return kit.keep(kit.section([regular(segments(d / 2), d / 2)]).add(kit.section([slot])))
  }
  return null
}

const limit = (item, outline) => {
  const { min, max } = outline.bounds()
  return Math.min(max[0] - min[0], max[1] - min[1]) / 2 * 0.98
}

function solidLevels(item, outline, low, high) {
  const slope = Math.tan((item.taper || 0) * Math.PI / 180)
  const size = Math.min(item.round || item.bevel || 0, limit(item, outline), item.ends === 'both' ? (high - low) / 2 : high - Math.max(0, low))
  const steps = edgeSteps(size, item.round ? 'round' : 'chamfer')
  const lean = z => -Math.max(0, z) * slope
  const bottom = item.ends === 'both' ? steps.map(([z, inset]) => ({ z: low + z, d: lean(low + z) - inset })) : [{ z: low, d: lean(low) }, ...(low < 0 && slope ? [{ z: 0, d: 0 }] : [])]
  return [...bottom, ...[...steps].reverse().map(([z, inset]) => ({ z: high - z, d: lean(high - z) - inset }))]
}

function holeLevels(item, low, high) {
  const slope = Math.tan((item.taper || 0) * Math.PI / 180)
  const size = Math.min(item.round || item.bevel || 0, -low)
  const lean = z => Math.min(0, z) * slope
  const mouth = edgeSteps(size, item.round ? 'round' : 'chamfer').map(([z, inset]) => ({ z: -inset, d: z }))
  return [{ z: low, d: lean(low) }, ...mouth.map(({ z, d }) => ({ z, d: d + lean(z) })), { z: high, d: size }]
}

function meshSolid(kit, item, files) {
  const mesh = files[item.file]
  if (!mesh) throw new Error(item.file ? `File ${item.file} not found` : 'Pick an STL file')
  if (mesh.error) throw new Error(mesh.error)
  const solid = kit.keep(new kit.Manifold(mesh))
  const { min, max } = solid.boundingBox()
  const scale = item.scale || 1
  return kit.keep(kit.keep(solid.translate(-(min[0] + max[0]) / 2, -(min[1] + max[1]) / 2, -min[2])).scale(scale))
}

function tabSolid(kit, { size: [w, length], thick, hole }, sink) {
  const r = Math.min(w / 2, length)
  const plate = [roundedRect(0, (length - r - sink) / 2, w, length - r + sink), regular(segments(r), r, r, 0, [0, length - r])]
  const plan = kit.keep(kit.section([plate[0]]).add(kit.section([plate[1]])))
  const holed = hole ? kit.keep(plan.subtract(kit.section([regular(segments(hole / 2), hole / 2, hole / 2, 0, [0, length - r])]))) : plan
  return kit.place(kit.extrude(holed, 0, thick), matrixOf([[1, 0, 0], [0, 0, 1], [0, -1, 0]], [0, thick, 0]))
}

const boxSize = solid => {
  const { min, max } = solid.boundingBox()
  return [max[0] - min[0], max[1] - min[1]]
}

export function toolFor(kit, item, { face, files, target = null }) {
  if (SHAPES[item.type].control) {
    if (!face) throw new Error('Put it on a face of the case')
    return controlFor(kit, item, { wall: face.wall, skin: face.skin, target })
  }
  const isCut = item.op === 'cut'
  if (item.type === 'mesh') {
    const solid = meshSolid(kit, item, files)
    return { solid, size: boxSize(solid), low: 0, high: solid.boundingBox().max[2] }
  }
  if (item.type === 'sphere') return { solid: kit.keep(kit.Manifold.sphere(item.d / 2, segments(item.d / 2))), size: [item.d, item.d], low: isCut ? -item.d / 2 : 0, high: item.d / 2 }
  if (item.type === 'tab') return { solid: tabSolid(kit, item, face ? face.skin + face.wall * 0.8 : 0), size: [item.size[0], item.thick], low: 0, high: item.size[1] }
  if (item.type === 'revolve') {
    const outline = kit.section([item.points.map(([r, z]) => [Math.max(0, r), z])])
    const turnedSolid = kit.keep(outline.revolve(segments(Math.max(...item.points.map(point => point[0])))))
    const solid = isCut && face ? kit.keep(turnedSolid.rotate(180, 0, 0)) : turnedSolid
    const { min, max } = solid.boundingBox()
    return { solid, size: boxSize(solid), low: min[2], high: max[2] }
  }
  const outline = outlineOf(kit, item)
  const { min, max } = outline.bounds()
  const size = [max[0] - min[0], max[1] - min[1]]
  if (!face) {
    const depth = item.depth ?? FREE_DEPTH
    return { solid: kit.stack(outline, solidLevels(item, outline, 0, depth)), size, low: 0, high: depth }
  }
  if (isCut) {
    const depth = item.depth !== undefined ? item.depth + (item.inside ? 0 : face.skin) : face.wall + OVERCUT
    return { solid: kit.stack(outline, holeLevels(item, -depth, OVERCUT)), size, low: -depth, high: 0 }
  }
  const depth = item.depth ?? ADD_DEPTH
  return { solid: kit.stack(outline, solidLevels(item, outline, -face.skin - Math.min(BURY, face.wall / 2), depth)), size, low: 0, high: depth }
}

const FLIP = { x: { left: 'right', right: 'left' }, y: { front: 'back', back: 'front' } }

export function mirrored({ on, at }, mode, [cx, cy]) {
  const spots = [{ on, at }]
  for (const way of mode || '') {
    for (const spot of [...spots]) {
      const next = { on: FLIP[way][spot.on] || spot.on, at: [...spot.at] }
      const lies = !on ? 'xy' : on === 'top' || on === 'bottom' ? 'xy' : on === 'front' || on === 'back' ? 'x' : 'y'
      const slot = lies.indexOf(way)
      if (slot >= 0) next.at[slot] = 2 * (way === 'x' ? cx : cy) - spot.at[slot]
      if (next.on !== spot.on || slot >= 0) spots.push(next)
    }
  }
  return spots
}

export const gridSpots = ([columns, rows, dx, dy] = [1, 1, 0, 0]) => Array.from({ length: columns * rows }, (_, i) => [(i % columns - (columns - 1) / 2) * dx, (Math.floor(i / columns) - (rows - 1) / 2) * dy])

export const turned = (axes, degrees = 0) => {
  if (!degrees) return axes
  const [c, s] = [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180)]
  const [x, y, z] = axes
  return [x.map((value, k) => value * c + y[k] * s), y.map((value, k) => value * c - x[k] * s), z]
}

export const freeAxes = item => turned(rotationAxes(item.rot), item.turn)
