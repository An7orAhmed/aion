import { newId, round, segmentDistance } from './core.js'

export const ZONE_DEFAULTS = { net: 'GND', clearance: 0.5, minWidth: 0.5, thermalRelief: true, removeIslands: 'all' }

const LIMITS = { clearance: [0.2, 10], minWidth: [0, 10], thermalGap: [0.18, 5], spokeWidth: [0.2, 10], edgeClearance: [0.3, 10] }

export const zonesOf = pcb => (pcb.pours || []).filter(pour => pour.points)
export const zoneById = (pcb, id) => zonesOf(pcb).find(zone => zone.id === id)

const sides = points => points.map((point, index) => [point, points[(index + 1) % points.length]])
const turn = ([ax, ay], [bx, by], [cx, cy]) => Math.sign((bx - ax) * (cy - ay) - (by - ay) * (cx - ax))
const meets = ([a, b], [c, d]) => turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0
  || [[a, c, d], [b, c, d], [c, a, b], [d, a, b]].some(([point, from, to]) => segmentDistance(point, from, to) < 1e-6)
const areaOf = points => Math.abs(sides(points).reduce((sum, [[ax, ay], [bx, by]]) => sum + ax * by - bx * ay, 0)) / 2

export function cleanCorners(points) {
  const kept = points.map(point => point.map(round))
  return kept.filter((point, index) => {
    const next = kept[(index + 1) % kept.length]
    return point[0] !== next[0] || point[1] !== next[1]
  })
}

export const zoneProblem = points => shapeProblem(points, 'zone')

export function shapeProblem(points, name) {
  if (points.length < 3 || points.some(point => point.length !== 2 || !point.every(Number.isFinite))) return `A ${name} needs 3 corners or more`
  if (areaOf(points) < 1) return `The ${name} is too small`
  const edges = sides(points)
  const crossed = edges.some((edge, index) => edges.some((other, position) => position > index + 1 && !(index === 0 && position === edges.length - 1) && meets(edge, other)))
  return crossed ? `The ${name} outline crosses itself` : ''
}

function settingsOf(pcb, values) {
  const settings = {}
  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue
    if (key in LIMITS) {
      const [low, high] = LIMITS[key]
      const number = Number(value)
      if (!Number.isFinite(number) || number < low || number > high) throw new Error(`${key} must be ${low} to ${high} mm`)
      settings[key] = number
    } else settings[key] = value
  }
  if (settings.net && !Object.hasOwn(pcb.nets || {}, settings.net)) throw new Error(`No net ${settings.net} on this board`)
  return settings
}

export function addZone(pcb, points, values = {}) {
  const corners = cleanCorners(points)
  const problem = zoneProblem(corners)
  if (problem) throw new Error(problem)
  const zone = { id: newId(pcb, 'z'), ...ZONE_DEFAULTS, ...settingsOf(pcb, values), points: corners }
  pcb.pours = [...plainPours(pcb), ...zonesOf(pcb), zone]
  delete pcb.pour
  return zone
}

export function updateZone(pcb, id, { points, ...values }) {
  const zone = zoneById(pcb, id)
  if (!zone) throw new Error(`No zone ${id}`)
  const corners = points && cleanCorners(points)
  const problem = corners && zoneProblem(corners)
  if (problem) throw new Error(problem)
  Object.assign(zone, settingsOf(pcb, values), corners && { points: corners })
  return zone
}

export function plainPours(pcb) {
  if (pcb.pours?.length) return pcb.pours.filter(pour => !pour.points)
  const layers = pcb.pour?.layers?.length ? pcb.pour.layers : pcb.pour?.layer ? [pcb.pour.layer] : []
  return layers.map(layer => ({ net: pcb.pour.net, id: pourId(layer), layer }))
}

export const pourId = layer => `pour_${layer === 'F.Cu' ? 'f' : layer === 'B.Cu' ? 'b' : layer.split('.')[0].toLowerCase()}`

export function setBoardPours(pcb, layers, settings) {
  const zones = zonesOf(pcb)
  delete pcb.pour
  pcb.pours = [...layers.map(layer => ({ id: pourId(layer), layer, thermalRelief: true, ...settings })), ...zones]
  if (!pcb.pours.length) delete pcb.pours
}
