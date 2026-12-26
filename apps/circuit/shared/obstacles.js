import { copperLayers, fabRules, pointToPadDistance, segmentDistance, segmentToPadDistance, segSegDistance } from './core.js'
import { outlineProbe, tessellateTrack, trackCornerRadius } from './geometry.js'
import { createIsolation, netClearance } from './netclass.js'
import { fanoutZones, inFanout } from './fanout.js'

const BUCKET = 2
const TOLERANCE = 1e-4
const EDGE_SAMPLE = 0.2
const BOX_SLACK = 1e-6
export const [FREE, SOFT, HARD] = [0, 1, 2]

export function createObstacles(pcb, pads, clearance) {
  const layerNames = copperLayers(pcb)
  const everyLayer = layerNames.map((_, index) => index)
  const rules = fabRules(pcb)
  const buckets = layerNames.map(() => new Map())
  const byOwner = new Map()
  const clearances = new Map()
  const { x = 0, y = 0, w = 50, h = 40, radius = 0.8, notches = [], points } = pcb.outline || {}
  const inset = points ? Infinity : Math.max(radius, ...notches.map(notch => notch.depth))
  const probe = outlineProbe(pcb.outline)
  const probed = new Map()
  const edgeDistance = (px, py) => {
    const quick = Math.min(px - x, x + w - px, py - y, y + h - py) - inset
    if (quick > 3) return quick
    const key = Math.round(px * 1000) * 1e7 + Math.round(py * 1000)
    if (!probed.has(key)) probed.set(key, probe(px, py))
    return probed.get(key)
  }
  const trackGap = Number(pcb.trackGap) || 0
  const zones = fanoutZones(pcb, pads)
  const fanoutGap = Number(pcb.fanout?.gap) || rules.minClearance
  const isolationOf = createIsolation(pcb)
  let widest = Math.max(clearance, trackGap, ...Object.values(pcb.classes || {}).map(rule => Number(rule.isolation) || 0))
  const gapOf = net => {
    if (!clearances.has(net)) clearances.set(net, netClearance(pcb, net, clearance))
    return clearances.get(net)
  }

  const eachBucket = (box, visit) => {
    for (let by = Math.floor(box[1] / BUCKET); by <= Math.floor(box[3] / BUCKET); by++) {
      for (let bx = Math.floor(box[0] / BUCKET); bx <= Math.floor(box[2] / BUCKET); bx++) if (visit(bx * 100003 + by)) return
    }
  }

  const insert = item => {
    item.gap = Math.max(gapOf(item.net), item.pad?.drill && !item.pad.num ? rules.minEdgeClearance : 0)
    widest = Math.max(widest, item.gap)
    for (const layer of item.layers) eachBucket(item.box, key => {
      const list = buckets[layer].get(key)
      if (list) list.push(item)
      else buckets[layer].set(key, [item])
    })
    if (item.owner !== undefined) {
      if (!byOwner.has(item.owner)) byOwner.set(item.owner, [])
      byOwner.get(item.owner).push(item)
    }
  }

  const addTrack = (track, owner = track.id) => {
    const half = (track.width || 0.25) / 2
    const layers = [layerNames.indexOf(track.layer)]
    const points = tessellateTrack(track.points || [], trackCornerRadius(track), 0.02)
    for (let index = 1; index < points.length; index++) {
      const [a, b] = [points[index - 1], points[index]]
      insert({ kind: 'track', net: track.net || '', owner, half, a, b, layers, box: [Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half, Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half] })
    }
  }

  const addVia = (via, owner = via.id) => {
    const half = (via.size || 0.7) / 2
    insert({ kind: 'via', net: via.net || '', owner, half, drill: via.drill || 0.35, a: [via.x, via.y], layers: everyLayer, box: [via.x - half, via.y - half, via.x + half, via.y + half] })
  }

  const remove = owner => {
    for (const item of byOwner.get(owner) || []) for (const layer of item.layers) eachBucket(item.box, key => {
      const list = buckets[layer].get(key)
      const index = list.indexOf(item)
      if (index >= 0) list.splice(index, 1)
    })
    byOwner.delete(owner)
  }

  for (const pad of pads) {
    const [hx, hy] = [(pad.rw ?? pad.w) / 2, (pad.rh ?? pad.h) / 2]
    insert({ kind: 'pad', net: pad.net || '', pad, drill: pad.drill || 0, layers: pad.layers.map(layer => layerNames.indexOf(layer)), box: [pad.x - hx, pad.y - hy, pad.x + hx, pad.y + hy] })
  }

  const distanceTo = (item, a, b) => {
    if (item.kind === 'pad') return a === b ? pointToPadDistance(a, item.pad) : segmentToPadDistance(a, b, item.pad)
    if (item.kind === 'via') return (a === b ? Math.hypot(a[0] - item.a[0], a[1] - item.a[1]) : segmentDistance(item.a, a, b)) - item.half
    return (a === b ? segmentDistance(a, item.a, item.b) : segSegDistance(a, b, item.a, item.b)) - item.half
  }

  const scan = (a, b, layer, reach, visit) => {
    const box = [Math.min(a[0], b[0]) - reach, Math.min(a[1], b[1]) - reach, Math.max(a[0], b[0]) + reach, Math.max(a[1], b[1]) + reach]
    eachBucket(box, key => {
      const list = buckets[layer].get(key)
      if (list) for (const item of list) {
        if (item.box[0] > box[2] || item.box[2] < box[0] || item.box[1] > box[3] || item.box[3] < box[1]) continue
        if (visit(item)) return true
      }
      return false
    })
  }

  const edgeFree = (a, b, half) => {
    const steps = a === b ? 0 : Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / EDGE_SAMPLE)
    for (let index = 0; index <= steps; index++) {
      const ratio = steps ? index / steps : 0
      if (edgeDistance(a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio) - half < rules.minEdgeClearance - TOLERANCE) return false
    }
    return true
  }

  const copperLevel = (a, b, layer, half, net, { canRip, hits, margin = 0, skip } = {}) => {
    const own = gapOf(net)
    const left = Math.min(a[0], b[0]), top = Math.min(a[1], b[1]), right = Math.max(a[0], b[0]), bottom = Math.max(a[1], b[1])
    let level = FREE
    scan(a, b, layer, half + widest + margin, item => {
      if ((net && item.net === net) || (skip && item.owner === skip)) return false
      const isolation = isolationOf(net, item.net)
      const isFanout = zones.length && !isolation && inFanout(zones, a) && inFanout(zones, b) && (item.kind !== 'pad' || inFanout(zones, [item.pad.x, item.pad.y]))
      const gap = (isFanout ? fanoutGap : Math.max(own, item.gap, item.kind === 'pad' ? 0 : trackGap, isolation)) + margin
      const reach = gap + half + BOX_SLACK
      const { box } = item
      if (box[0] - right > reach || left - box[2] > reach || box[1] - bottom > reach || top - box[3] > reach) return false
      if (distanceTo(item, a, b) - half >= gap - TOLERANCE) return false
      if (item.owner === undefined || !canRip?.(item.owner)) {
        level = HARD
        return true
      }
      level = SOFT
      hits?.add(item.owner)
      return false
    })
    return level
  }

  const trackLevel = (a, b, layer, width, net, options = {}) => edgeFree(a, b, width / 2) ? copperLevel(a, b, layer, width / 2, net, options) : HARD

  const viaLevel = (point, size, drill, net, options = {}) => {
    if (!edgeFree(point, point, size / 2)) return HARD
    let level = FREE
    for (const layer of everyLayer) {
      level = Math.max(level, copperLevel(point, point, layer, size / 2, net, options))
      if (level === HARD) return HARD
      scan(point, point, layer, size / 2 + rules.minHoleClearance + 1.5, item => {
        if (item.kind === 'track') return false
        const center = item.kind === 'pad' ? [item.pad.x, item.pad.y] : item.a
        const holeClash = item.drill && Math.hypot(point[0] - center[0], point[1] - center[1]) - (drill + item.drill) / 2 < rules.minHoleClearance + TOLERANCE
        const inPad = item.kind === 'pad' && net && item.net === net && distanceTo(item, point, point) < size / 2 + 0.02
        if (!holeClash && !inPad) return false
        if (item.owner === undefined || !options.canRip?.(item.owner)) {
          level = HARD
          return true
        }
        level = SOFT
        options.hits?.add(item.owner)
        return false
      })
      if (level === HARD) return HARD
    }
    return level
  }

  const pathLevel = (points, layer, width, net, options) => {
    let level = FREE
    for (let index = 1; index < points.length && level < HARD; index++) level = Math.max(level, trackLevel(points[index - 1], points[index], layer, width, net, options))
    return level
  }

  const safeRadius = (points, layer, width, net, preferred, options) => {
    if (points.length <= 2) return 0
    for (const scale of [1, 0.65, 0.35, 0.15]) {
      const radius = Math.round(preferred * scale * 1000) / 1000
      if (pathLevel(tessellateTrack(points, radius, 0.02), layer, width, net, options) === FREE) return radius
    }
    return 0
  }

  for (const track of pcb.tracks || []) addTrack(track)
  for (const via of pcb.vias || []) addVia(via)

  return { addTrack, addVia, remove, trackLevel, viaLevel, pathLevel, safeRadius }
}
