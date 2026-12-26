import { defOf, pinsOf, transform, padDimensions } from './core.js'
import { silkRef } from './pads.js'
import { trackCornerRadius, traceCanvasPath, triangulate } from './geometry.js'
import { SILK_WIDTH, noteSize, partLabels } from './labels.js'
import { BOARD_THICKNESS, createBuilder, stadiumRing } from './mesh3d.js'

export const MASKS = {
  green: { label: 'Green', mask: '#0f5a30', copper: '#1d7f49', silk: '#f1f5f2', dot: '#1c7c48' },
  black: { label: 'Black', mask: '#121418', copper: '#22262d', silk: '#edf0f4', dot: '#232830' },
  blue: { label: 'Blue', mask: '#0f3a78', copper: '#1b5cb0', silk: '#eef4fb', dot: '#1d5fb0' },
  red: { label: 'Red', mask: '#861419', copper: '#b8252e', silk: '#faf2f2', dot: '#b6242d' },
  white: { label: 'White', mask: '#e3e5e9', copper: '#d2d6dc', silk: '#1c2026', dot: '#e6e8ec' },
  purple: { label: 'Purple', mask: '#3a1a62', copper: '#5a2e92', silk: '#f4f0fa', dot: '#5c2f96' }
}

const FINISH = { gap: '#6d6a45', pad: '#e6bf6a', hole: '#1a1712' }
const SURFACE = { mask: '#004000', copper: '#008000', gap: '#002000', pad: '#ff8000', silk: '#009800', hole: '#0000ff' }
const LAMINATE = [0.72, 0.66, 0.44, 0, 0.7]
const PLATING = [0.9, 0.7, 0.36, 1, 0.35]
const FONT = 'ui-monospace, "SF Mono", Menlo, monospace'

const holeSize = pad => {
  const [slotW, slotH] = pad.slot || [pad.drill, pad.drill]
  return pad.rw === pad.w ? [slotW, slotH] : [slotH, slotW]
}

export function boardFrame(outline = {}) {
  const x = Number.isFinite(outline.x) ? outline.x : 0
  const y = Number.isFinite(outline.y) ? outline.y : 0
  return { ...outline, x, y, w: Math.max(5, outline.w || 50), h: Math.max(5, outline.h || 40) }
}

export function boardHoles(design) {
  const pads = (design.parts || []).flatMap(part => pinsOf(design, part).filter(pad => pad.drill).map(pad => {
    const [rw] = padDimensions(part, pad)
    const [w, h] = holeSize({ ...pad, rw })
    return { x: pad.x, y: pad.y, w, h, plated: pad.num !== '' }
  }))
  const vias = (design.vias || []).map(via => ({ x: via.x, y: via.y, w: via.drill || 0.35, h: via.drill || 0.35, plated: true }))
  return [...pads, ...vias]
}

function drawSilk(ctx, design, side) {
  ctx.lineWidth = SILK_WIDTH
  const write = (text, x, y, size) => {
    ctx.save()
    ctx.translate(x, y)
    if (side === 'B') ctx.scale(-1, 1)
    ctx.font = `600 ${size}px ${FONT}`
    ctx.fillText(text || '', 0, 0)
    ctx.restore()
  }
  for (const part of design.parts || []) {
    if ((part.side === 'B' ? 'B' : 'F') !== side) continue
    const place = ([x, y]) => transform(part, x, y)
    for (const shape of defOf(design, part)?.draw || []) {
      ctx.beginPath()
      if (shape.t === 'circle') ctx.arc(...place([shape.x, shape.y]), shape.r, 0, Math.PI * 2)
      else if (shape.t === 'arc' && shape.pts?.length === 3) {
        const [start, middle, end] = shape.pts.map(place)
        const through = [0, 1].map(k => 2 * middle[k] - (start[k] + end[k]) / 2)
        ctx.moveTo(...start)
        ctx.quadraticCurveTo(...through, ...end)
      } else if (shape.pts) shape.pts.map(place).forEach((point, i) => i ? ctx.lineTo(...point) : ctx.moveTo(...point))
      else {
        const { x, y, w, h } = shape
        ;[[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(place).forEach((point, i) => i ? ctx.lineTo(...point) : ctx.moveTo(...point))
        ctx.closePath()
      }
      ctx.stroke()
    }
    const { size, ref } = partLabels(design, part)
    write(silkRef(part), part.x + ref[0], part.y + ref[1], size)
  }
  for (const note of design.texts || []) {
    if ((String(note.layer || '').startsWith('B') ? 'B' : 'F') === side) write(note.text, note.x, note.y, noteSize(design, note))
  }
}

export function drawFace(design, frame, side, colors, pours, density) {
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(frame.w * density)
  canvas.height = Math.round(frame.h * density)
  const ctx = canvas.getContext('2d')
  const layer = `${side}.Cu`
  ctx.fillStyle = colors.mask
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.scale(density, density)
  ctx.translate(-frame.x, -frame.y)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.textAlign = 'center'

  ctx.fillStyle = colors.copper
  ctx.strokeStyle = colors.copper
  for (const { pour, rings } of pours) {
    if (pour.layer !== layer) continue
    ctx.beginPath()
    for (const ring of rings) {
      if (ring.length < 3) continue
      ring.forEach((point, i) => i ? ctx.lineTo(...point) : ctx.moveTo(...point))
      ctx.closePath()
    }
    ctx.fill('evenodd')
  }
  for (const track of design.tracks || []) {
    if (track.layer !== layer || !track.points?.length) continue
    ctx.lineWidth = track.width || 0.25
    traceCanvasPath(ctx, track.points, trackCornerRadius(track))
    ctx.stroke()
  }

  ctx.fillStyle = colors.silk
  ctx.strokeStyle = colors.silk
  drawSilk(ctx, design, side)

  const capsule = (x, y, w, h, r, color) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.roundRect(x - w / 2, y - h / 2, w, h, r)
    ctx.fill()
  }
  const pads = (design.parts || []).flatMap(part => (part.side === 'B' ? 'B' : 'F') === side
    ? pinsOf(design, part).map(pad => [part, pad])
    : pinsOf(design, part).filter(pad => pad.drill).map(pad => [part, pad]))
  const sized = pads.map(([part, pad]) => {
    const [w, h] = padDimensions(part, pad)
    return { ...pad, w, h, hole: pad.drill && holeSize({ ...pad, rw: w }), corner: pad.shape === 'rect' ? Math.min(0.25, Math.min(w, h) * 0.15) : Math.min(w, h) / 2 }
  })
  for (const pad of sized) capsule(pad.x, pad.y, pad.w + 0.12, pad.h + 0.12, pad.corner + 0.06, colors.gap)
  for (const pad of sized) if (pad.num !== '' || !pad.drill) capsule(pad.x, pad.y, pad.w, pad.h, pad.corner, colors.pad)
  for (const via of design.vias || []) capsule(via.x, via.y, via.size || 0.7, via.size || 0.7, (via.size || 0.7) / 2, colors.pad)
  for (const pad of sized) if (pad.hole) capsule(pad.x, pad.y, ...pad.hole, Math.min(...pad.hole) / 2, colors.hole)
  for (const via of design.vias || []) capsule(via.x, via.y, via.drill || 0.35, via.drill || 0.35, (via.drill || 0.35) / 2, colors.hole)
  return canvas
}

export const faceColors = maskKey => ({ ...FINISH, ...MASKS[maskKey] })
export const surfaceColors = SURFACE

export function buildBoard(design, frame, ring) {
  const toBoard = ([x, y]) => [x - frame.x - frame.w / 2, frame.y + frame.h / 2 - y]
  const triangles = triangulate(ring).flat()
  const face = side => triangles.flatMap(point => [...toBoard(point), side * BOARD_THICKNESS / 2, side, (point[0] - frame.x) / frame.w, (point[1] - frame.y) / frame.h])
  const walls = []
  const builder = createBuilder(walls, { origin: toBoard([0, 0]), ax: [1, 0], ay: [0, -1], side: 1 })
  const tube = (points, material) => builder.loft([{ ring: points, z: -BOARD_THICKNESS }, { ring: points, z: 0 }], material, { caps: false })
  tube(ring, LAMINATE)
  for (const hole of boardHoles(design)) tube(stadiumRing(hole.x, hole.y, hole.w, hole.h, hole.w > 0.6 ? 8 : 5), hole.plated ? PLATING : LAMINATE)
  return { faces: [...face(1), ...face(-1)], walls }
}
