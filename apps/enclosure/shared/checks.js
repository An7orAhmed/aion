import { EDGE_REACH } from './layout.js'
import { DENSITY, homeOf } from './model.js'
import { forPrint, overhangArea } from './mesh.js'

const THIN_WALL = 1.2
const THIN_SKIN = 0.6
const HIT = 0.5
const LOOSE = 0.05
const LONG = 60

function boardHits(kit, shellKey, layout, board, parts, issues) {
  const at = ([x, y, z], grow) => [x + grow, y + grow, z + layout.boardZ + grow]
  const boxOf = part => {
    const spans = part.max.map((value, k) => value - part.min[k])
    if (Math.min(...spans) < 0.15) return null
    return kit.box(at(part.min, 0.05), at(part.max, -0.05))
  }
  const { slab, boxes, all } = kit.memo(`${shellKey}|board`, () => {
    const boxes = board.parts.map(part => ({ ref: part.ref, solid: boxOf(part) })).filter(({ solid }) => solid)
    return { slab: kit.extrude(kit.grow(kit.section([board.ring]), -0.05), layout.boardZ + 0.03, layout.boardTop - 0.03), boxes, all: boxes.length ? kit.union(boxes.map(({ solid }) => solid)) : null }
  }, LONG)
  const capHits = ({ key, name, solid, matrix, loose }) => all ? kit.memo(`${shellKey}|${key}|${matrix}|caphits`, () => {
    const placed = kit.place(solid, matrix)
    if (kit.both(placed, all).volume() < HIT) return []
    return boxes.filter(box => kit.both(placed, box.solid).volume() > HIT).map(({ ref }) => ({ level: 'warn', id: loose, text: `${name} hits ${ref}` }))
  }) : []
  for (const { key, name, solid, custom, matrix, loose } of parts) {
    if (custom) {
      if (loose) issues.push(...capHits({ key, name, solid, matrix, loose }))
      continue
    }
    issues.push(...kit.memo(`${key}|hits`, () => {
      const side = name.toLowerCase()
      const found = kit.both(solid, slab).volume() > HIT ? [{ level: 'error', text: `Board hits the ${side}` }] : []
      if (!all || kit.both(solid, all).volume() < HIT) return found
      return [...found, ...boxes.filter(box => kit.both(solid, box.solid).volume() > HIT).map(({ ref }) => ({ level: 'error', ref, text: `${ref} hits the ${side}` }))]
    }))
  }
}

function closedConnectors(kit, layout, board, parts, issues) {
  const shell = parts.filter(part => !part.custom)
  if (!shell.length) return
  const whole = kit.union(shell.map(part => part.solid))
  for (const part of board.parts) {
    if (part.kind !== 'connector' || part.gap > EDGE_REACH || !part.ref) continue
    const middle = part.min.map((value, k) => (value + part.max[k]) / 2)
    const low = Math.max(part.min[2], part.side === 'B' ? part.min[2] : board.t)
    const z = layout.boardZ + (low + part.max[2]) / 2
    const reach = 200
    const span = k => (part.max[k] - part.min[k]) * 0.2
    const tall = Math.max(0.2, (part.max[2] - low) * 0.2)
    const sides = {
      left: [[-reach, middle[1] - span(1), z - tall], [part.min[0], middle[1] + span(1), z + tall]],
      right: [[part.max[0], middle[1] - span(1), z - tall], [reach + part.max[0], middle[1] + span(1), z + tall]],
      front: [[middle[0] - span(0), -reach - board.h, z - tall], [middle[0] + span(0), part.min[1], z + tall]],
      back: [[middle[0] - span(0), part.max[1], z - tall], [middle[0] + span(0), reach + board.h, z + tall]],
      top: [[middle[0] - span(0), middle[1] - span(1), layout.boardZ + part.max[2]], [middle[0] + span(0), middle[1] + span(1), layout.height + 50]]
    }
    const isOpen = ['top', part.face].some(face => {
      const [low3, high3] = sides[face]
      if (low3.some((value, k) => high3[k] - value < 0.01)) return true
      return kit.both(whole, kit.box(low3, high3)).volume() < 0.05
    })
    if (!isOpen) issues.push({ level: 'warn', ref: part.ref, text: `${part.ref} has no opening` })
  }
}

function wallChecks(doc, layout, issues) {
  const { shell } = layout
  for (const [key, label] of [['wall', 'Wall'], ['floor', 'Floor'], ['roof', 'Roof']]) if (shell[key] < THIN_WALL) issues.push({ level: 'warn', text: `${label} under ${THIN_WALL} mm is weak` })
  for (const item of doc.items) {
    if (item.off) continue
    const thickness = { top: shell.roof, bottom: shell.floor }[item.on] ?? shell.wall
    if (item.op === 'cut' && item.on && item.depth !== undefined && item.depth < thickness && thickness - item.depth < THIN_SKIN) issues.push({ level: 'warn', id: item.id, text: `Leaves only ${(thickness - item.depth).toFixed(1)} mm of wall` })
    if (item.type === 'text' && (item.weight ?? Math.max(0.5, item.height * 0.16)) < 0.45) issues.push({ level: 'warn', id: item.id, text: 'Strokes are thinner than a 0.4 mm nozzle' })
    if (item.type === 'vent' && item.bar < 0.8) issues.push({ level: 'warn', id: item.id, text: 'Ribs under 0.8 mm break' })
  }
}

export function checkCase({ kit, shellKey, layout, parts, issues: found, hardware }, doc, board) {
  const issues = [...found]
  const stats = []
  if (layout) {
    wallChecks(doc, layout, issues)
    if (board) {
      boardHits(kit, shellKey, layout, board, parts, issues)
      issues.push(...kit.memo(`${parts.filter(part => !part.custom).map(part => part.key)}|closed`, () => {
        const closed = []
        closedConnectors(kit, layout, board, parts, closed)
        return closed
      }))
    }
  }
  const bed = doc.print.bed
  for (const part of parts) {
    const { pieces, size, area, volume } = kit.memo(`${part.id}|${part.key}|facts`, () => {
      const print = forPrint(part)
      return { pieces: part.solid.decompose().map(kit.keep).filter(piece => piece.volume() > LOOSE).length, size: print.size, area: overhangArea(print), volume: part.solid.volume() / 1000 }
    })
    if (pieces > 1) issues.push({ level: 'error', text: `${part.name} is in ${pieces} loose pieces` })
    const [w, d, h] = size
    const fits = h <= bed[2] && Math.max(w, d) <= Math.max(bed[0], bed[1]) && Math.min(w, d) <= Math.min(bed[0], bed[1])
    if (!fits) issues.push({ level: 'error', text: `${part.name} ${[w, d, h].map(Math.round).join('×')} is bigger than the ${bed.join('×')} bed` })
    const overhang = area / 100
    if (overhang >= 1) issues.push({ level: 'info', text: `${part.name} has ${overhang.toFixed(1)} cm² of overhang, turn on supports` })
    stats.push({ id: part.id, name: part.name, size: size.map(value => Math.round(value * 10) / 10), volume, grams: volume * DENSITY[doc.print.material], overhang })
  }
  for (const item of doc.items) {
    const home = homeOf(item)
    if (item.part && home !== 'shell' && !parts.some(part => part.id === home) && !item.off) issues.push({ level: 'warn', id: item.id, text: `${home} is missing` })
  }
  const order = { error: 0, warn: 1, info: 2 }
  issues.sort((a, b) => order[a.level] - order[b.level])
  return { issues, stats, hardware }
}
