import { defOf, pinsOf } from '../../circuit/shared/core.js'
import { outlinePolygon } from '../../circuit/shared/geometry.js'
import { boardFrame } from '../../circuit/shared/board3d.js'
import { BOARD_THICKNESS } from '../../circuit/shared/mesh3d.js'
import { buildParts } from '../../circuit/shared/parts3d.js'
import { EDGE_REACH } from './layout.js'
import { nextId, normalizeItem } from './model.js'

const MOUNT = /mount|hole/i
const MIN_MOUNT_DRILL = 2
const KINDS = [
  ['light', part => /^(D|LED)\d/i.test(part.ref) && /led/i.test(`${part.footprint} ${part.value}`)],
  ['display', part => /oled|lcd|tft|display|7.?seg/i.test(`${part.footprint} ${part.value}`)],
  ['button', part => /^(SW|BTN|S)\d/i.test(part.ref) || /button|tact|switch/i.test(part.footprint || '')],
  ['knob', part => /^(RV|ENC|POT)\d/i.test(part.ref) || /potentiometer|encoder/i.test(part.footprint || '')],
  ['connector', part => /^(J|P|CN|CON|USB|X|TB)\d/i.test(part.ref) || /conn|usb|hdmi|rj45|jack|terminal|header|jst|sma_/i.test(part.footprint || '')]
]
const TOP_KINDS = ['light', 'display', 'button', 'knob']

export const boardCenter = design => {
  const frame = boardFrame(design.outline)
  return ([x, y]) => [x - frame.x - frame.w / 2, frame.y + frame.h / 2 - y]
}

const mountHole = (design, part) => {
  const pads = defOf(design, part)?.pads || []
  const isMount = pads.length > 0 && pads.every(pad => pad.drill >= MIN_MOUNT_DRILL) && (/^(H|MH|MK)\d/i.test(part.ref || '') || (pads.length === 1 && MOUNT.test(part.footprint || '')))
  if (!isMount) return null
  const pad = pinsOf(design, part)[0]
  return { ref: part.ref, x: pad.x, y: pad.y, d: pad.drill }
}

const nearestFace = ({ min, max }, w, h) => [['left', min[0] + w / 2], ['right', w / 2 - max[0]], ['front', min[1] + h / 2], ['back', h / 2 - max[1]]]
  .reduce((best, entry) => entry[1] < best[1] ? entry : best)

export function boardContext(design) {
  const frame = boardFrame(design.outline)
  const place = boardCenter(design)
  const holes = []
  const mounts = new Set()
  design.parts.forEach((part, index) => {
    const hole = mountHole(design, part)
    if (!hole) return
    mounts.add(index)
    const [x, y] = place([hole.x, hole.y])
    holes.push({ ...hole, x, y })
  })
  const parts = buildParts(design, place).boxes.filter(box => !mounts.has(box.index)).map(({ index, part, min, max }) => {
    const [face, gap] = nearestFace({ min, max }, frame.w, frame.h)
    const lift = BOARD_THICKNESS / 2
    return {
      index, ref: part.ref || '', value: part.value || '', side: part.side === 'B' ? 'B' : 'F',
      kind: KINDS.find(([, test]) => test(part))?.[0] || '',
      min: [min[0], min[1], min[2] + lift], max: [max[0], max[1], max[2] + lift], face, gap
    }
  })
  return { w: frame.w, h: frame.h, t: BOARD_THICKNESS, ring: outlinePolygon(frame).map(place), holes, parts }
}

export const plainBoard = ([w, h, t]) => ({ w, h, t, ring: [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]], holes: [], parts: [] })

export const needsOpening = part => (part.kind === 'connector' && part.gap <= EDGE_REACH) || (part.side === 'F' && TOP_KINDS.includes(part.kind))

export function openingFor(part, items) {
  const onTop = TOP_KINDS.includes(part.kind) || part.gap > EDGE_REACH
  const [w, h] = [part.max[0] - part.min[0], part.max[1] - part.min[1]]
  const isRound = onTop && part.kind !== 'display' && Math.abs(w - h) < Math.max(w, h) * 0.25
  return normalizeItem({
    id: nextId(items, 'port'), type: isRound ? 'cylinder' : 'box', op: 'cut', ref: part.ref, on: onTop ? (part.side === 'B' ? 'bottom' : 'top') : part.face, margin: 0.6, ...(!isRound && { radius: 1 })
  })
}

export function addOpenings(doc, board) {
  const covered = new Set(doc.items.map(item => item.ref).filter(Boolean))
  const added = []
  for (const part of board.parts) {
    if (!part.ref || covered.has(part.ref) || !needsOpening(part)) continue
    covered.add(part.ref)
    const item = openingFor(part, doc.items)
    doc.items.push(item)
    added.push(item)
  }
  return added
}
