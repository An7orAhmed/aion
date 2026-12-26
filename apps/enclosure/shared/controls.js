import { edgeSteps, matrixOf, regular, roundedRect, segments } from './solids.js'
import { DISPLAYS } from './ports.js'

const OVERCUT = 1
const BURY = 0.6
const FLANGE = { out: 1.2, thick: 1 }
const REST = 0.2
const TRAVEL = 0.5
const PIPE_GAP = 0.15
const KNOB_GAP = 1
const SLIDE_GAP = 0.6
const SHAFT_SLACK = 0.25
const MIN_SKIN = 0.8
const POST_WALL = 1.5
const PILOT = { M3: 2.6, clear: 3.4 }
const HATCH = { ends: 9, sides: 2, screwIn: 5, boss: 3.6, bossTall: 6 }
const CUSTOM_DISPLAY = { size: [26, 14] }

const disc = (d, at) => regular(segments(d / 2), d / 2, d / 2, 0, at)
const rounded = (low, high, edge) => [{ z: low, d: 0 }, ...[...edgeSteps(Math.min(edge, high - low))].reverse().map(([z, inset]) => ({ z: high - z, d: -inset }))]

export function displaySizes(item) {
  const known = DISPLAYS[item.model] || CUSTOM_DISPLAY
  const size = item.size || known.size
  const module = item.module || known.module || size.map(value => value + 4)
  return { size, module: module.map((value, k) => Math.max(value, size[k])), screws: item.screws || known.screws || null }
}

export function controlWidth(item) {
  if (item.type === 'display') return Math.max(...displaySizes(item).module)
  if (item.type === 'slider') return item.travel + item.lever[0] + 1
  if (item.type === 'hatch') return Math.max(item.size[0] + 2 * HATCH.ends, item.size[1] + 2 * HATCH.sides)
  return Math.max(1, item.length || 0, ...(item.size || [item.hole && item.type === 'knob' ? item.hole : item.d || 1]))
}

function pressed(kit, opening, { wall, target, length, gap, rise, edge }) {
  const bottom = target === null ? -(wall + (length ?? FLANGE.thick + TRAVEL + REST)) : -(target - REST)
  if (-wall - bottom < FLANGE.thick + TRAVEL) throw new Error(target === null ? 'Inside length is too short' : 'No room over the part, raise Over parts')
  const stem = kit.stack(kit.grow(opening, -gap, 'Round'), rounded(bottom, rise, edge))
  const flange = kit.extrude(kit.grow(opening, FLANGE.out, 'Round'), bottom, bottom + FLANGE.thick)
  return { cut: kit.extrude(opening, -wall - OVERCUT, OVERCUT), loose: kit.add(stem, flange), high: rise }
}

const cross = (kit, [w, h], radius) => {
  const arm = Math.min(w, h) / 3
  return kit.keep(kit.section([roundedRect(0, 0, w, arm, radius)]).add(kit.section([roundedRect(0, 0, arm, h, radius)])))
}

const MAKERS = {
  button(kit, item, { wall, target }) {
    const opening = item.form === 'cross' ? cross(kit, item.size, item.radius) : kit.section([roundedRect(0, 0, ...item.size, item.radius)])
    return { ...pressed(kit, opening, { wall, target, length: item.length, gap: item.gap, rise: item.rise, edge: 0.5 }), size: item.size }
  },

  led(kit, item, { wall, target }) {
    const opening = kit.section([disc(item.d)])
    return { ...pressed(kit, opening, { wall, target, length: item.length, gap: PIPE_GAP, rise: item.rise, edge: Math.min(item.rise, item.d / 3) }), size: [item.d, item.d] }
  },

  knob(kit, item, { wall }) {
    const { d, tall, shaft } = item
    const count = Math.max(8, Math.round(d * 0.9))
    const plain = kit.section([disc(d)])
    const body = item.grip === 'ribs' ? kit.keep(plain.subtract(kit.section(regular(count, d / 2).map(at => disc(1.4, at))))) : plain
    const [low, high] = [KNOB_GAP, KNOB_GAP + tall]
    const bore = shaft + SHAFT_SLACK
    const round = kit.section([disc(bore)])
    const flat = shaft * 0.25 + SHAFT_SLACK / 2
    const hole = item.flat === 'd' ? kit.keep(round.intersect(kit.section([roundedRect(0, flat - bore, bore * 2, bore * 2)]))) : round
    const pointer = kit.section([roundedRect(0, d * 0.32, 1.4, d * 0.4, 0.6)])
    const solid = kit.stack(body, rounded(low, high, 0.8))
    const empty = kit.add(kit.extrude(hole, low - OVERCUT, high - 2), kit.extrude(pointer, high - 0.8, high + OVERCUT))
    return { cut: kit.extrude(kit.section([disc(item.hole)]), -wall - OVERCUT, OVERCUT), loose: kit.cut(solid, empty), size: [d, d], high }
  },

  slider(kit, item, { wall }) {
    const { travel, lever: [along, across], size: [w, h], tall } = item
    const slot = kit.section([roundedRect(0, 0, travel + along + 1, across + 1, (across + 1) / 2)])
    const [low, high] = [SLIDE_GAP, SLIDE_GAP + tall]
    const solid = kit.stack(kit.section([roundedRect(0, 0, w, h, 1.5)]), rounded(low, high, 0.8))
    const bore = kit.extrude(kit.section([roundedRect(0, 0, along + SHAFT_SLACK, across + SHAFT_SLACK)]), low - OVERCUT, high - 1.6)
    const line = kit.extrude(kit.section([roundedRect(0, 0, 1.2, h + 2)]), high - 0.6, high + OVERCUT)
    return { cut: kit.extrude(slot, -wall - OVERCUT, OVERCUT), loose: kit.cut(solid, kit.add(bore, line)), size: [travel + along + 1, across + 1], high }
  },

  joystick(kit, item, { wall }) {
    const { d, cap, tall, lever } = item
    const r = cap / 2
    const outline = [[0, -2], [4.5, -2], [4.5, tall - 4], [r - 1, tall - 3], [r, tall - 2], [r, tall - 1], [r - 1, tall], [r - 2.5, tall], [0, tall - 1]]
    const solid = kit.keep(kit.section([outline]).revolve(segments(r)))
    const bore = kit.extrude(kit.section([roundedRect(0, 0, ...lever.map(value => value + SHAFT_SLACK))]), -2 - OVERCUT, tall - 3)
    const edge = Math.min(1.5, wall / 2)
    return { cut: kit.stack(kit.section([disc(d)]), [{ z: -wall - OVERCUT, d: 0 }, { z: -edge, d: 0 }, { z: 0, d: edge }, { z: OVERCUT, d: edge }]), loose: kit.cut(solid, bore), size: [d, d], high: tall }
  },

  display(kit, item, { wall }) {
    const { size, module, screws } = displaySizes(item)
    const bezel = Math.min(item.bezel, wall)
    const window = kit.stack(kit.section([roundedRect(0, 0, ...size, 0.8)]), [{ z: -wall - OVERCUT, d: 0 }, { z: -bezel, d: 0 }, { z: 0, d: bezel }, { z: OVERCUT, d: bezel }])
    const pocket = Math.max(0, Math.min(item.pocket, wall - MIN_SKIN))
    const recess = pocket ? kit.extrude(kit.section([roundedRect(...item.shift, ...module.map(value => value + 0.6))]), -wall - OVERCUT, pocket - wall) : null
    if (!screws || !item.post) return { cut: recess ? kit.add(window, recess) : window, size, high: 0 }
    const spots = [-1, 1].flatMap(sx => [-1, 1].map(sy => [item.shift[0] + sx * screws[0] / 2, item.shift[1] + sy * screws[1] / 2]))
    const ring = kit.keep(kit.section(spots.map(at => disc(item.drill + 2 * POST_WALL, at))).subtract(kit.section(spots.map(at => disc(item.drill, at)))))
    const posts = kit.extrude(ring, -wall - item.post, Math.min(-0.3, pocket - wall + 0.4))
    return { cut: recess ? kit.add(window, kit.cut(recess, posts)) : window, add: posts, size, high: 0 }
  },

  hatch(kit, item, { wall }) {
    const [w, h] = item.size
    const rebate = Math.max(1, wall * 0.55)
    const plate = kit.section([roundedRect(0, 0, w + 2 * HATCH.ends, h + 2 * HATCH.sides, 3)])
    const opening = kit.section([roundedRect(0, 0, w, h, 2)])
    const spots = [-1, 1].map(side => [side * (w / 2 + HATCH.screwIn), 0])
    const holes = d => kit.section(spots.map(at => disc(d, at)))
    const cut = kit.union([
      kit.extrude(opening, -wall - OVERCUT, OVERCUT), kit.extrude(plate, -rebate, OVERCUT), kit.extrude(holes(PILOT.M3), -wall - HATCH.bossTall + 1, 0)
    ])
    const cover = kit.add(kit.extrude(kit.grow(plate, -item.gap, 'Round'), -rebate, 0), kit.extrude(kit.grow(opening, -item.gap - 0.2, 'Round'), -wall, -rebate + 0.01))
    return {
      cut, add: kit.extrude(holes(HATCH.boss * 2), -wall - HATCH.bossTall, 0.3 - wall), flip: true,
      loose: kit.cut(cover, kit.extrude(holes(PILOT.clear), -wall - OVERCUT, OVERCUT)), size: item.size, high: 0, screws: spots.length
    }
  },

  post(kit, item, { wall }) {
    const plain = kit.section([disc(item.d)])
    const ring = item.hole ? kit.keep(plain.subtract(kit.section([disc(Math.min(item.hole, item.d - 1))]))) : plain
    return { cut: kit.extrude(ring, -wall - item.tall, Math.min(BURY, wall / 2) - wall), size: [item.d, item.d], low: -wall - item.tall, high: 0 }
  },

  handle(kit, item, { skin, wall }) {
    const { length, tall, thick } = item
    const sink = skin + Math.min(BURY, wall / 2)
    const frame = kit.section([roundedRect(0, (tall - sink) / 2 - tall / 2, length, tall * 2 + sink, Math.min(tall, length / 2) * 0.6)])
    const inner = kit.section([roundedRect(0, -tall / 2, length - 2 * thick, (tall - thick) * 2 + tall, Math.min(tall - thick, length / 2 - thick) * 0.5)])
    const above = kit.section([roundedRect(0, (tall - sink) / 2, length + 2, tall + sink)])
    const arch = kit.keep(kit.keep(frame.subtract(inner)).intersect(above))
    return { cut: kit.place(kit.extrude(arch, 0, item.wide), matrixOf([[1, 0, 0], [0, 0, 1], [0, -1, 0]], [0, item.wide / 2, 0])), size: [length, item.wide], high: tall }
  }
}

export function controlFor(kit, item, context) {
  const { cut, low = -context.wall, ...rest } = MAKERS[item.type](kit, item, context)
  return { solid: cut, low, ...rest }
}
