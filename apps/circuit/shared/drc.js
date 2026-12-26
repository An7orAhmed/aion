import { trackCornerRadius, tessellateTrack, isShapedOutline, outlineProbe } from './geometry.js'
import { computeAllPours } from './pour.js'
import { createIsolation, netClearance } from './netclass.js'
import { copperQuality } from './quality.js'
import { fanoutZones, inFanout, outsideFanout } from './fanout.js'

const EDGE_STEP = 0.25
const EPS = 0.01

function segsOf(pts) {
  const out = []
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]
    out.push({
      a, b,
      x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]),
      x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1])
    })
  }
  return out
}

function bboxOfPoints(pts, pad = 0) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (let i = 0; i < pts.length; i++) {
    const x = pts[i][0], y = pts[i][1]
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    if (y > y1) y1 = y
  }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad]
}

const boxOverlap = (a, b, margin = 0) =>
  a[0] <= b[2] + margin && a[2] >= b[0] - margin && a[1] <= b[3] + margin && a[3] >= b[1] - margin

function segDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const lenSq = dx * dx + dy * dy
  const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0
  const cx = ax + t * dx - px, cy = ay + t * dy - py
  return cx * cx + cy * cy
}

export function runMultiAlgorithmDrc(design, ctx, options = {}) {
  const {
    pads, ratsnest, groups, layers,
    JLCPCB, maker, singleSided, round,
    segmentDistance, segSegDistance, pointToPadDistance, segmentToPadDistance
  } = ctx

  const clearance = Math.max(JLCPCB.minClearance, options.clearance ?? JLCPCB.clearance)
  const passes = Math.max(2, Math.min(5, options.passes ?? 2))
  const classGaps = new Map()
  const classGap = net => {
    if (!classGaps.has(net)) classGaps.set(net, netClearance(design, net, clearance))
    return classGaps.get(net)
  }
  const isolationGap = createIsolation(design)
  const spotsOf = pad => {
    const [hx, hy] = [(pad.rw ?? pad.w) / 2, (pad.rh ?? pad.h) / 2]
    return [[hx, hy], [hx, -hy], [-hx, hy], [-hx, -hy], [hx, 0], [-hx, 0], [0, hy], [0, -hy]].map(([dx, dy]) => [pad.x + dx, pad.y + dy])
  }
  const isRound = pad => pad.shape !== 'rect' && pad.w === pad.h
  const reachTo = (pad, other) => isRound(pad)
    ? pointToPadDistance([pad.x, pad.y], other) - pad.w / 2
    : Math.min(...spotsOf(pad).map(spot => pointToPadDistance(spot, other)))
  const padGap = (pad, other) => isRound(pad) ? reachTo(pad, other) : isRound(other) ? reachTo(other, pad) : Math.min(reachTo(pad, other), reachTo(other, pad))
  const trackGap = Number(design.trackGap) || 0
  const zones = fanoutZones(design, pads)
  const fanoutGap = Number(design.fanout?.gap) || JLCPCB.minClearance
  const tracks = design.tracks || []
  const vias = design.vias || []
  const t0 = Date.now()

  const tessTracks = tracks.map(t => tessellateTrack(t.points || [], trackCornerRadius(t), 0.02))
  const trackSegs = tessTracks.map(segsOf)
  const trackBoxes = tracks.map((t, i) => bboxOfPoints(tessTracks[i], (t.width || 0.25) / 2))

  const padBoxes = pads.map(pad => {
    const prx = (pad.rw ?? pad.w) * 0.5, pry = (pad.rh ?? pad.h) * 0.5
    return [pad.x - prx, pad.y - pry, pad.x + prx, pad.y + pry]
  })

  const trackNet = tracks.map((t, idx) => {
    if (t.net) return t.net
    const segs = trackSegs[idx], tb = trackBoxes[idx]
    const reach = (t.width || 0.25) / 2 + EPS
    const touching = new Set()
    for (let p = 0; p < pads.length; p++) {
      const pad = pads[p]
      if (!pad.net || !pad.layers.includes(t.layer)) continue
      const pb = padBoxes[p]
      if (!boxOverlap(tb, pb, EPS)) continue
      for (let k = 0; k < segs.length; k++) {
        const s = segs[k]
        if (s.x1 + reach < pb[0] || pb[2] + reach < s.x0 || s.y1 + reach < pb[1] || pb[3] + reach < s.y0) continue
        if (segmentToPadDistance(s.a, s.b, pad) <= reach) { touching.add(pad.net); break }
      }
    }
    return touching.size === 1 ? [...touching][0] : ''
  })

  const viaNet = vias.map(v => {
    if (v.net) return v.net
    const vr = (v.size || 0.7) / 2
    const vb = [v.x - vr, v.y - vr, v.x + vr, v.y + vr]
    const touching = new Set()
    for (let i = 0; i < tracks.length; i++) {
      if (!trackNet[i] || !boxOverlap(trackBoxes[i], vb, EPS)) continue
      const reach = vr + (tracks[i].width || 0.25) / 2 + EPS
      const segs = trackSegs[i]
      for (let k = 0; k < segs.length; k++) {
        const s = segs[k]
        if (s.x1 + reach < v.x || v.x + reach < s.x0 || s.y1 + reach < v.y || v.y + reach < s.y0) continue
        if (segmentDistance([v.x, v.y], s.a, s.b) <= reach) { touching.add(trackNet[i]); break }
      }
    }
    for (let p = 0; p < pads.length; p++) {
      const pad = pads[p]
      if (!pad.net || !boxOverlap(padBoxes[p], vb, EPS)) continue
      if (pointToPadDistance([v.x, v.y], pad) <= vr + EPS) touching.add(pad.net)
    }
    return touching.size === 1 ? [...touching][0] : ''
  })

  const pours = computeAllPours(design, pads, { step: 0.25 })

  const issues = []
  const report = (level, text, ids = [], algo = 'analytic') => issues.push({ level, text, ids, algo })
  const shortSources = new Map()
  const recordShort = (netA, netB, algo, detail = '', ids = []) => {
    const [a, b] = [netA, netB].sort()
    const key = `${a}::${b}`
    let entry = shortSources.get(key)
    if (!entry) {
      entry = { a, b, algos: new Set(), details: [], ids: new Set() }
      shortSources.set(key, entry)
    }
    entry.algos.add(algo)
    if (detail && entry.details.length < 3) entry.details.push(detail)
    for (const id of ids) if (id) entry.ids.add(id)
  }

  for (const line of ratsnest) report('warn', `Unrouted ${line.net}: ${line.from.key} to ${line.to.key}`, [line.from.ref, line.to.ref], 'connectivity')

  for (const { text, ids } of copperQuality(design, pads, zones)) report('warn', text, ids, 'quality')

  // --- Algorithm 1: Union-Find + Exact Analytic Vector Geometry DRC ---
  let analyticHits = 0
  const netOfGroup = new Map()
  for (const pad of pads.filter(item => item.net)) {
    const root = groups.find(`pad:${pad.key}`)
    const other = netOfGroup.get(root)
    if (other && other !== pad.net) {
      recordShort(other, pad.net, 'union-find', `pad ${pad.key}`, [pad.ref])
      analyticHits++
    } else if (!other) {
      netOfGroup.set(root, pad.net)
    }
  }

  if (singleSided) {
    for (const track of tracks) if (track.layer !== 'B.Cu') report('error', `Track ${track.id} on ${track.layer}, board has one copper layer`, [track.id], 'analytic')
    for (const via of vias) report('error', `Via ${via.id}, board has one copper layer`, [via.id], 'analytic')
    for (const ref of new Set(pads.filter(pad => !pad.layers.includes('B.Cu')).map(pad => pad.ref))) report('error', `${ref} has pads on F.Cu, board has one copper layer`, [ref], 'analytic')
  }

  const ox0 = design.outline?.x ?? 0
  const oy0 = design.outline?.y ?? 0
  const ox1 = ox0 + (design.outline?.w ?? 0)
  const oy1 = oy0 + (design.outline?.h ?? 0)
  const edgeDistance = outlineProbe(design.outline)
  const edgeSpots = points => !isShapedOutline(design.outline) ? points : points.flatMap(([x, y], index) => {
    const [px, py] = points[index - 1] || [x, y]
    const count = Math.max(1, Math.ceil(Math.hypot(x - px, y - py) / EDGE_STEP))
    return Array.from({ length: count }, (_, step) => [px + (x - px) * (step + 1) / count, py + (y - py) * (step + 1) / count])
  })

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i]
    if ((t.width || 0) < JLCPCB.minTrackWidth - 1e-4) {
      report('error', `Track ${t.id} width ${t.width}mm < ${JLCPCB.minTrackWidth}mm ${maker} min`, [t.id], 'analytic')
    }
    if (design.outline?.w > 0 && design.outline?.h > 0) {
      const half = (t.width || 0) / 2
      let minEdge = Infinity
      for (const [x, y] of edgeSpots(tessTracks[i])) {
        minEdge = Math.min(minEdge, edgeDistance(x, y) - half)
      }
      if (minEdge < -EPS) report('error', `Track ${t.id} extends outside board outline`, [t.id], 'analytic')
      else if (minEdge < JLCPCB.minEdgeClearance - 1e-4) report('warn', `Track ${t.id} edge clearance ${round(minEdge)}mm < ${JLCPCB.minEdgeClearance}mm ${maker}`, [t.id], 'analytic')
    }
  }

  for (let i = 0; i < tracks.length; i++) {
    const t1 = tracks[i], segs1 = trackSegs[i], n1 = trackNet[i], b1 = trackBoxes[i]
    for (let j = i + 1; j < tracks.length; j++) {
      const t2 = tracks[j]
      if (t1.layer !== t2.layer) continue
      const n2 = trackNet[j]
      if (n1 && n2 && n1 === n2) continue
      const clearance = Math.max(classGap(n1), classGap(n2), trackGap, isolationGap(n1, n2))
      const tol = clearance - 1e-4
      if (!boxOverlap(b1, trackBoxes[j], clearance + EPS)) continue
      const segs2 = trackSegs[j]
      const limit = ((t1.width || 0.25) + (t2.width || 0.25)) / 2 + clearance + EPS
      let minDist = Infinity
      for (let aIdx = 0; aIdx < segs1.length; aIdx++) {
        const s1 = segs1[aIdx]
        for (let bIdx = 0; bIdx < segs2.length; bIdx++) {
          const s2 = segs2[bIdx]
          if (s1.x1 + limit < s2.x0 || s2.x1 + limit < s1.x0 || s1.y1 + limit < s2.y0 || s2.y1 + limit < s1.y0) continue
          const d0 = segSegDistance(s1.a, s1.b, s2.a, s2.b)
          if (d0 < minDist) minDist = d0
          if (minDist === 0) break
        }
        if (minDist === 0) break
      }
      const gap = minDist - ((t1.width || 0.25) + (t2.width || 0.25)) / 2
      const outerGap = () => {
        const [outer1, outer2] = [segs1, segs2].map(segs => segs.flatMap(({ a, b }) => outsideFanout(zones, [a, b])))
        return Math.min(Infinity, ...outer1.flatMap(([a, b]) => outer2.map(([c, d]) => segSegDistance(a, b, c, d)))) - ((t1.width || 0.25) + (t2.width || 0.25)) / 2
      }
      if (gap <= EPS) {
        analyticHits++
        if (n1 && n2 && n1 !== n2) recordShort(n1, n2, 'analytic', `${t1.id}×${t2.id} on ${t1.layer}`, [t1.id, t2.id])
        report('error', `Track overlap: ${t1.id}${n1 ? ` (${n1})` : ''} crosses ${t2.id}${n2 ? ` (${n2})` : ''} on ${t1.layer}`, [t1.id, t2.id], 'analytic')
      } else if (gap < tol && !(zones.length && !isolationGap(n1, n2) && gap >= fanoutGap - 1e-4 && outerGap() >= tol)) {
        report('error', `Track clearance: ${t1.id} to ${t2.id} on ${t1.layer} (${round(gap)}mm < ${clearance}mm ${maker})`, [t1.id, t2.id], 'analytic')
      }
    }
  }

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i], segs = trackSegs[i], tn = trackNet[i], tb = trackBoxes[i]
    for (let p = 0; p < pads.length; p++) {
      const pad = pads[p]
      if (!pad.layers.includes(t.layer)) continue
      if (tn && pad.net && tn === pad.net) continue
      const clearance = Math.max(classGap(tn), classGap(pad.net), isolationGap(tn, pad.net))
      const tol = clearance - 1e-4
      const pb = padBoxes[p]
      if (!boxOverlap(tb, pb, clearance + EPS)) continue
      const limit = (t.width || 0.25) / 2 + clearance + EPS
      let minDist = Infinity
      for (let k = 0; k < segs.length; k++) {
        const s = segs[k]
        if (s.x1 + limit < pb[0] || pb[2] + limit < s.x0 || s.y1 + limit < pb[1] || pb[3] + limit < s.y0) continue
        const d0 = segmentToPadDistance(s.a, s.b, pad)
        if (d0 < minDist) minDist = d0
        if (minDist === 0) break
      }
      const gap = minDist - (t.width || 0.25) / 2
      if (gap <= EPS) {
        if (!tn && !pad.net) continue
        analyticHits++
        if (tn && pad.net && tn !== pad.net) recordShort(tn, pad.net, 'analytic', `${t.id}→${pad.key}`, [t.id, pad.ref])
        report('error', `Track ${t.id}${tn ? ` (${tn})` : ''} shorts pad ${pad.key}${pad.net ? ` (${pad.net})` : ''}`, [t.id, pad.ref], 'analytic')
      } else if (gap < tol && !(gap >= fanoutGap - 1e-4 && !isolationGap(tn, pad.net) && inFanout(zones, [pad.x, pad.y]))) {
        report('error', `Track ${t.id} too close to ${pad.key} (${round(gap)}mm < ${clearance}mm ${maker})`, [t.id], 'analytic')
      }
    }
  }

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i], segs = trackSegs[i], tn = trackNet[i], tb = trackBoxes[i]
    for (let j = 0; j < vias.length; j++) {
      const v = vias[j], vn = viaNet[j], vr = (v.size || 0.7) / 2
      if (tn && vn && tn === vn) continue
      const clearance = Math.max(classGap(tn), classGap(vn), trackGap, isolationGap(tn, vn))
      const tol = clearance - 1e-4
      if (!boxOverlap(tb, [v.x - vr, v.y - vr, v.x + vr, v.y + vr], clearance + EPS)) continue
      const limit = (t.width || 0.25) / 2 + vr + clearance + EPS
      let minDist = Infinity
      for (let k = 0; k < segs.length; k++) {
        const s = segs[k]
        if (s.x1 + limit < v.x || v.x + limit < s.x0 || s.y1 + limit < v.y || v.y + limit < s.y0) continue
        const d0 = segmentDistance([v.x, v.y], s.a, s.b)
        if (d0 < minDist) minDist = d0
      }
      const gap = minDist - (t.width || 0.25) / 2 - vr
      if (gap <= EPS && (!tn || !vn)) continue
      if (gap <= EPS) {
        analyticHits++
        if (tn && vn && tn !== vn) recordShort(tn, vn, 'analytic', `${t.id}→${v.id}`, [t.id, v.id])
      }
      if (gap < tol) {
        report('error', `Track ${t.id} too close to via ${v.id} (${round(Math.max(0, gap))}mm < ${clearance}mm ${maker})`, [t.id, v.id], 'analytic')
      }
    }
  }

  for (let i = 0; i < vias.length; i++) {
    const v = vias[i], vn = viaNet[i]
    const ring = (v.size - v.drill) / 2
    if (v.drill < JLCPCB.minViaDrill - 1e-4) report('warn', `Via ${v.id} drill ${v.drill}mm < ${JLCPCB.minViaDrill}mm ${maker} standard`, [v.id], 'analytic')
    if (v.size < JLCPCB.minViaSize - 1e-4) report('warn', `Via ${v.id} size ${v.size}mm < ${JLCPCB.minViaSize}mm ${maker}`, [v.id], 'analytic')
    if (ring < JLCPCB.minAnnularRing - 1e-4) report('error', `Via ${v.id} annular ring ${round(ring)}mm < ${JLCPCB.minAnnularRing}mm ${maker}`, [v.id], 'analytic')
    if (design.outline?.w > 0 && design.outline?.h > 0) {
      const half = v.size / 2
      const minEdge = edgeDistance(v.x, v.y) - half
      if (minEdge < JLCPCB.minEdgeClearance - 1e-4) report('warn', `Via ${v.id} edge clearance ${round(minEdge)}mm < ${JLCPCB.minEdgeClearance}mm ${maker}`, [v.id], 'analytic')
    }
    for (let j = i + 1; j < vias.length; j++) {
      const v2 = vias[j], vn2 = viaNet[j]
      const sameNet = Boolean(vn && vn2 && vn === vn2)
      const clearance = Math.max(classGap(vn), classGap(vn2), isolationGap(vn, vn2))
      const tol = clearance - 1e-4
      const center = Math.hypot(v.x - v2.x, v.y - v2.y)
      const copperGap = center - (v.size + v2.size) / 2
      const holeGap = center - (v.drill + v2.drill) / 2
      if (sameNet) {
        if (holeGap < JLCPCB.minHoleClearance - 1e-4) report('error', `Via ${v.id} hole too close to ${v2.id} (${round(Math.max(0, holeGap))}mm < ${JLCPCB.minHoleClearance}mm ${maker})`, [v.id, v2.id], 'analytic')
        else if (copperGap < -EPS) report('error', `Via ${v.id} overlaps via ${v2.id}`, [v.id, v2.id], 'analytic')
        continue
      }
      if (copperGap <= EPS && vn && vn2 && vn !== vn2) {
        analyticHits++
        recordShort(vn, vn2, 'analytic', `${v.id}×${v2.id}`, [v.id, v2.id])
      }
      if (copperGap < tol) report('error', `Via ${v.id} too close to via ${v2.id} (${round(Math.max(0, copperGap))}mm < ${clearance}mm ${maker})`, [v.id, v2.id], 'analytic')
      else if (holeGap < JLCPCB.minHoleClearance - 1e-4) report('error', `Via ${v.id} hole too close to ${v2.id} (${round(Math.max(0, holeGap))}mm < ${JLCPCB.minHoleClearance}mm ${maker})`, [v.id, v2.id], 'analytic')
    }
    for (const pad of pads) {
      const sameNet = Boolean(vn && pad.net && vn === pad.net)
      const clearance = Math.max(classGap(vn), classGap(pad.net), isolationGap(vn, pad.net))
      const tol = clearance - 1e-4
      const copperGap = pointToPadDistance([v.x, v.y], pad) - v.size / 2
      if (sameNet) {
        if (pad.drill) {
          const holeGap = Math.hypot(v.x - pad.x, v.y - pad.y) - (v.drill + pad.drill) / 2
          if (holeGap < JLCPCB.minHoleClearance - 1e-4 || copperGap < -EPS) {
            report('error', `Via ${v.id} collides with THT pad ${pad.key} (${round(Math.max(0, holeGap))}mm hole gap)`, [v.id, pad.ref], 'analytic')
          }
        } else if (copperGap < -EPS) {
          report('error', `Via ${v.id} overlaps SMD pad ${pad.key} (via-in-pad)`, [v.id, pad.ref], 'analytic')
        }
        continue
      }
      if (copperGap <= EPS && (!vn || !pad.net)) continue
      if (copperGap <= EPS && vn && pad.net && vn !== pad.net) {
        analyticHits++
        recordShort(vn, pad.net, 'analytic', `${v.id}→${pad.key}`, [v.id, pad.ref])
      }
      if (copperGap < tol) report('error', `Via ${v.id} too close to ${pad.key} (${round(Math.max(0, copperGap))}mm < ${clearance}mm ${maker})`, [v.id, pad.ref], 'analytic')
      else if (pad.drill) {
        const holeGap = Math.hypot(v.x - pad.x, v.y - pad.y) - (v.drill + pad.drill) / 2
        if (holeGap < JLCPCB.minHoleClearance - 1e-4) report('error', `Via ${v.id} hole too close to ${pad.key} (${round(Math.max(0, holeGap))}mm < ${JLCPCB.minHoleClearance}mm ${maker})`, [v.id, pad.ref], 'analytic')
      }
    }
  }

  if (Object.values(design.classes || {}).some(rule => Number(rule.isolation) > 0)) pads.forEach((pad, index) => {
    for (const other of pads.slice(index + 1)) {
      const gap = isolationGap(pad.net, other.net)
      if (!gap || pad.ref === other.ref || !pad.layers.some(layer => other.layers.includes(layer))) continue
      if (Math.hypot(pad.x - other.x, pad.y - other.y) > gap + (Math.hypot(pad.w, pad.h) + Math.hypot(other.w, other.h)) / 2) continue
      const distance = Math.max(0, padGap(pad, other))
      if (distance < gap - 1e-4) report('error', `${pad.key} too close to ${other.key} (${round(distance)}mm < ${gap}mm isolation)`, [pad.ref, other.ref], 'analytic')
    }
  })

  const thinRings = new Map()
  for (const pad of pads) if (pad.drill) {
    const [holeW, holeH] = pad.slot || [pad.drill, pad.drill]
    const ring = Math.min(pad.w - holeW, pad.h - holeH) / 2
    if (ring > 1e-3 && ring < JLCPCB.minAnnularRing - 1e-4) thinRings.set(pad.ref, Math.min(ring, thinRings.get(pad.ref) ?? ring))
  }
  for (const [ref, ring] of thinRings) report('error', `${ref} pad ring ${round(ring)}mm < ${JLCPCB.minAnnularRing}mm ${maker}`, [ref], 'analytic')

  const shapedEdge = isShapedOutline(design.outline)
  if (design.outline?.w > 0 && design.outline?.h > 0) for (const pad of pads) {
    const [hx, hy] = [(pad.rw ?? pad.w) / 2, (pad.rh ?? pad.h) / 2]
    const spots = pad.shape === 'rect'
      ? [[hx, hy], [hx, -hy], [-hx, hy], [-hx, -hy]].map(([dx, dy]) => edgeDistance(pad.x + dx, pad.y + dy))
      : [-1, 0, 1].map(end => edgeDistance(pad.x + end * Math.max(0, hx - hy), pad.y + end * Math.max(0, hy - hx)) - Math.min(hx, hy))
    const minEdge = Math.min(...spots)
    if (minEdge < JLCPCB.minEdgeClearance - 1e-4) report(shapedEdge ? 'error' : 'warn', `Pad ${pad.key} edge clearance ${round(minEdge)}mm < ${JLCPCB.minEdgeClearance}mm ${maker}`, [pad.ref], 'analytic')
  }

  for (let i = 0; i < pads.length; i++) {
    const p1 = pads[i]
    for (let j = i + 1; j < pads.length; j++) {
      const p2 = pads[j]
      if (p1.ref === p2.ref) continue
      if (!p1.layers.some(l => p2.layers.includes(l))) continue
      if (p1.net && p2.net && p1.net === p2.net) continue
      const clearance = Math.max(classGap(p1.net), classGap(p2.net))
      const tol = clearance - 1e-4
      const dx = Math.max(0, Math.abs(p1.x - p2.x) - ((p1.rw ?? p1.w) + (p2.rw ?? p2.w)) / 2)
      const dy = Math.max(0, Math.abs(p1.y - p2.y) - ((p1.rh ?? p1.h) + (p2.rh ?? p2.h)) / 2)
      const gap = Math.hypot(dx, dy)
      if (gap <= EPS) {
        analyticHits++
        if (p1.net && p2.net) recordShort(p1.net, p2.net, 'analytic', `${p1.key}×${p2.key}`, [p1.ref, p2.ref])
        report('error', `Pad overlap: ${p1.key} touches ${p2.key}`, [p1.ref, p2.ref], 'analytic')
      } else if (gap < tol) {
        report('error', `Pad clearance: ${p1.key} to ${p2.key} (${round(gap)}mm < ${clearance}mm ${maker})`, [p1.ref, p2.ref], 'analytic')
      }
    }
  }

  // --- Algorithm 2: Independent Multi-Pass Raster Copper-Mask & Flood-Fill Short Detector ---
  const ow = Math.max(4, design.outline?.w || 50)
  const oh = Math.max(4, design.outline?.h || 40)
  const baseStep = options.rasterStep ?? (JLCPCB.minClearance < 0.127 ? 0.06 : ow * oh > 40000 ? 0.15 : 0.1)
  const netNames = ['']
  const netToIdx = new Map()
  const netIndex = name => {
    if (!name) return 0
    let idx = netToIdx.get(name)
    if (!idx) { idx = netNames.length; netNames.push(name); netToIdx.set(name, idx) }
    return idx
  }
  for (const p of pads) if (p.net) netIndex(p.net)
  for (const n of trackNet) if (n) netIndex(n)
  for (const n of viaNet) if (n) netIndex(n)
  for (const p of pours) if (p.pour.net) netIndex(p.pour.net)

  const rasterPassStats = []
  const passConfigs = [
    { name: 'raster-p1', offX: 0, offY: 0, bloat: 0 },
    { name: 'raster-p2-shifted', offX: baseStep * 0.5, offY: baseStep * 0.5, bloat: 0.012 },
    { name: 'raster-p3-diag', offX: baseStep * 0.33, offY: baseStep * 0.67, bloat: 0.018 }
  ].slice(0, passes)

  for (const cfg of passConfigs) {
    const cols = Math.max(8, Math.ceil(ow / baseStep) + 2)
    const rows = Math.max(8, Math.ceil(oh / baseStep) + 2)
    const plane = cols * rows
    const grid = new Int32Array(plane * layers.length)
    const rx0 = ox0 - baseStep + cfg.offX
    const ry0 = oy0 - baseStep + cfg.offY
    let passHits = 0
    let anonId = -1

    const paint = (li, gx, gy, id) => {
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) return
      const idx = li * plane + gy * cols + gx
      const prev = grid[idx]
      if (prev === 0) {
        grid[idx] = id
      } else if (prev > 0 && id > 0 && prev !== id) {
        recordShort(netNames[prev], netNames[id], cfg.name, `${layers[li]} @ ${round(rx0 + gx * baseStep)},${round(ry0 + gy * baseStep)}`)
        passHits++
      } else if (prev < 0 && id > 0) {
        grid[idx] = id
      }
    }

    const paintBox = (li, minX, maxX, minY, maxY, id, test) => {
      const gx0 = Math.max(0, Math.floor((minX - rx0) / baseStep))
      const gx1 = Math.min(cols - 1, Math.ceil((maxX - rx0) / baseStep))
      const gy0 = Math.max(0, Math.floor((minY - ry0) / baseStep))
      const gy1 = Math.min(rows - 1, Math.ceil((maxY - ry0) / baseStep))
      for (let gy = gy0; gy <= gy1; gy++) {
        const y = ry0 + gy * baseStep
        for (let gx = gx0; gx <= gx1; gx++) {
          const x = rx0 + gx * baseStep
          if (test(x, y)) paint(li, gx, gy, id)
        }
      }
    }

    for (const p of pours) {
      const li = layers.indexOf(p.pour.layer)
      if (li < 0) continue
      const nid = netIndex(p.pour.net) || anonId--
      const pg = p.grid
      const pgMask = pg.mask
      const pgCols = pg.cols, pgRows = pg.rows, pgOx = pg.ox, pgOy = pg.oy
      const invPgStep = 1 / pg.step
      const planeOff = li * plane
      for (let gy = 0; gy < rows; gy++) {
        const pgy = Math.floor((ry0 + gy * baseStep - pgOy) * invPgStep)
        if (pgy < 0 || pgy >= pgRows) continue
        const pgRowOff = pgy * pgCols
        const gridRowOff = planeOff + gy * cols
        for (let gx = 0; gx < cols; gx++) {
          const pgx = Math.floor((rx0 + gx * baseStep - pgOx) * invPgStep)
          if (pgx < 0 || pgx >= pgCols || !pgMask[pgRowOff + pgx]) continue
          const idx = gridRowOff + gx
          const prev = grid[idx]
          if (prev === 0) grid[idx] = nid
          else if (prev > 0 && nid > 0 && prev !== nid) {
            recordShort(netNames[prev], netNames[nid], cfg.name, `${layers[li]} @ ${round(rx0 + gx * baseStep)},${round(ry0 + gy * baseStep)}`)
            passHits++
          } else if (prev < 0 && nid > 0) grid[idx] = nid
        }
      }
    }

    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i]
      const li = Math.max(0, layers.indexOf(t.layer))
      const nid = netIndex(trackNet[i]) || anonId--
      const rad = (t.width || 0.25) / 2 + cfg.bloat
      const rSq = rad * rad
      const planeOff = li * plane
      const segs = trackSegs[i]
      for (let k = 0; k < segs.length; k++) {
        const s = segs[k]
        const ax = s.a[0], ay = s.a[1], bx = s.b[0], by = s.b[1]
        const dx = bx - ax, dy = by - ay
        const lenSq = dx * dx + dy * dy
        const gx0 = Math.max(0, Math.floor((s.x0 - rad - rx0) / baseStep))
        const gx1 = Math.min(cols - 1, Math.ceil((s.x1 + rad - rx0) / baseStep))
        const gy0 = Math.max(0, Math.floor((s.y0 - rad - ry0) / baseStep))
        const gy1 = Math.min(rows - 1, Math.ceil((s.y1 + rad - ry0) / baseStep))
        for (let gy = gy0; gy <= gy1; gy++) {
          const y = ry0 + gy * baseStep
          const rowOff = planeOff + gy * cols
          for (let gx = gx0; gx <= gx1; gx++) {
            const x = rx0 + gx * baseStep
            const tPar = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lenSq)) : 0
            const cx = ax + tPar * dx - x, cy = ay + tPar * dy - y
            if (cx * cx + cy * cy > rSq) continue
            const idx = rowOff + gx
            const prev = grid[idx]
            if (prev === 0) grid[idx] = nid
            else if (prev > 0 && nid > 0 && prev !== nid) {
              recordShort(netNames[prev], netNames[nid], cfg.name, `${layers[li]} @ ${round(x)},${round(y)}`)
              passHits++
            } else if (prev < 0 && nid > 0) grid[idx] = nid
          }
        }
      }
    }

    const bridges = []
    for (const pad of pads) {
      const nid = netIndex(pad.net) || anonId--
      const rx = (pad.rw ?? pad.w) / 2 + cfg.bloat
      const ry = (pad.rh ?? pad.h) / 2 + cfg.bloat
      for (const layer of pad.layers) {
        const li = layers.indexOf(layer)
        paintBox(li, pad.x - rx, pad.x + rx, pad.y - ry, pad.y + ry, nid, (x, y) => pointToPadDistance([x, y], pad) <= cfg.bloat)
      }
      if (pad.drill) {
        const gx = Math.round((pad.x - rx0) / baseStep)
        const gy = Math.round((pad.y - ry0) / baseStep)
        if (gx >= 0 && gx < cols && gy >= 0 && gy < rows) bridges.push(gy * cols + gx)
      }
    }

    for (let i = 0; i < vias.length; i++) {
      const v = vias[i]
      const nid = netIndex(viaNet[i]) || anonId--
      const r = (v.size || 0.7) / 2 + cfg.bloat
      const rSq = r * r
      for (let li = 0; li < layers.length; li++) {
        paintBox(li, v.x - r, v.x + r, v.y - r, v.y + r, nid, (x, y) => (x - v.x) ** 2 + (y - v.y) ** 2 <= rSq)
      }
      const gx = Math.round((v.x - rx0) / baseStep)
      const gy = Math.round((v.y - ry0) / baseStep)
      if (gx >= 0 && gx < cols && gy >= 0 && gy < rows) bridges.push(gy * cols + gx)
    }

    const bridgeMask = new Uint8Array(plane)
    for (const bIdx of bridges) bridgeMask[bIdx] = 1

    const visited = new Uint8Array(plane * layers.length)
    const queue = new Int32Array(plane * layers.length)
    for (let start = 0; start < plane * layers.length; start++) {
      if (!grid[start] || visited[start]) continue
      let head = 0, tail = 0
      visited[start] = 1
      queue[tail++] = start
      let firstNet = 0
      let seenNets = null
      while (head < tail) {
        const cur = queue[head++]
        const val = grid[cur]
        if (val > 0) {
          if (firstNet === 0) firstNet = val
          else if (val !== firstNet) {
            if (!seenNets) seenNets = new Set([firstNet])
            seenNets.add(val)
          }
        }
        const li = (cur / plane) | 0
        const rem = cur - li * plane
        const gy = (rem / cols) | 0
        const gx = rem - gy * cols
        if (gx > 0) { const n = cur - 1; if (grid[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
        if (gx + 1 < cols) { const n = cur + 1; if (grid[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
        if (gy > 0) { const n = cur - cols; if (grid[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
        if (gy + 1 < rows) { const n = cur + cols; if (grid[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
        if (bridgeMask[rem]) {
          for (let target = 0; target < layers.length; target++) {
            const other = target * plane + rem
            if (target !== li && grid[other] && !visited[other]) { visited[other] = 1; queue[tail++] = other }
          }
        }
      }
      if (seenNets) {
        const arr = [...seenNets].map(idx => netNames[idx])
        for (let a = 0; a < arr.length; a++) {
          for (let b = a + 1; b < arr.length; b++) {
            recordShort(arr[a], arr[b], `${cfg.name}-flood`, 'connected copper island')
            passHits++
          }
        }
      }
    }
    rasterPassStats.push({ pass: cfg.name, step: baseStep, hits: passHits })
  }

  // --- Algorithm 3: Independent Topological Graph BFS + Witness Path (2 tolerance passes) ---
  const graphPasses = [
    { name: 'graph-exact', eps: EPS },
    { name: 'graph-tight', eps: EPS + 0.03 }
  ]
  const graphStats = []
  const nodeCount = pads.length + tracks.length + vias.length
  const padOffset = 0
  const trackOffset = pads.length
  const viaOffset = pads.length + tracks.length

  const nodeLabel = idx => {
    if (idx < trackOffset) return `${pads[idx].key}${pads[idx].net ? `(${pads[idx].net})` : ''}`
    if (idx < viaOffset) return tracks[idx - trackOffset].id
    return vias[idx - viaOffset].id
  }

  for (const gp of graphPasses) {
    const adj = Array.from({ length: nodeCount }, () => [])
    const link = (a, b) => { adj[a].push(b); adj[b].push(a) }
    const e = gp.eps

    for (let i = 0; i < tracks.length; i++) {
      const t1 = tracks[i], s1 = trackSegs[i], b1 = trackBoxes[i]
      for (let j = i + 1; j < tracks.length; j++) {
        const t2 = tracks[j]
        if (t1.layer !== t2.layer) continue
        const reach = ((t1.width || 0.25) + (t2.width || 0.25)) / 2 + e
        if (!boxOverlap(b1, trackBoxes[j], e)) continue
        let hit = false
        for (let aIdx = 0; aIdx < s1.length; aIdx++) {
          const seg1 = s1[aIdx]
          const s2List = trackSegs[j]
          for (let bIdx = 0; bIdx < s2List.length; bIdx++) {
            const seg2 = s2List[bIdx]
            if (seg1.x1 + reach < seg2.x0 || seg2.x1 + reach < seg1.x0 || seg1.y1 + reach < seg2.y0 || seg2.y1 + reach < seg1.y0) continue
            if (segSegDistance(seg1.a, seg1.b, seg2.a, seg2.b) <= reach) { hit = true; break }
          }
          if (hit) break
        }
        if (hit) link(trackOffset + i, trackOffset + j)
      }
      for (let p = 0; p < pads.length; p++) {
        const pad = pads[p]
        if (!pad.layers.includes(t1.layer)) continue
        const pb = padBoxes[p]
        if (!boxOverlap(b1, pb, e)) continue
        const reach = (t1.width || 0.25) / 2 + e
        for (let k = 0; k < s1.length; k++) {
          const seg = s1[k]
          if (seg.x1 + reach < pb[0] || pb[2] + reach < seg.x0 || seg.y1 + reach < pb[1] || pb[3] + reach < seg.y0) continue
          if (segmentToPadDistance(seg.a, seg.b, pad) <= reach) { link(trackOffset + i, padOffset + p); break }
        }
      }
      for (let v = 0; v < vias.length; v++) {
        const via = vias[v], vr = (via.size || 0.7) / 2
        if (!boxOverlap(b1, [via.x - vr, via.y - vr, via.x + vr, via.y + vr], e)) continue
        const reach = (t1.width || 0.25) / 2 + vr + e
        for (let k = 0; k < s1.length; k++) {
          const seg = s1[k]
          if (seg.x1 + reach < via.x || via.x + reach < seg.x0 || seg.y1 + reach < via.y || via.y + reach < seg.y0) continue
          if (segmentDistance([via.x, via.y], seg.a, seg.b) <= reach) { link(trackOffset + i, viaOffset + v); break }
        }
      }
    }

    for (let v = 0; v < vias.length; v++) {
      const v1 = vias[v]
      for (let v2 = v + 1; v2 < vias.length; v2++) {
        if (Math.hypot(v1.x - vias[v2].x, v1.y - vias[v2].y) <= ((v1.size || 0.7) + (vias[v2].size || 0.7)) / 2 + e) {
          link(viaOffset + v, viaOffset + v2)
        }
      }
      for (let p = 0; p < pads.length; p++) {
        if (pointToPadDistance([v1.x, v1.y], pads[p]) <= (v1.size || 0.7) / 2 + e) link(viaOffset + v, padOffset + p)
      }
    }

    let graphHits = 0
    const seen = new Uint8Array(nodeCount)
    const parent = new Int32Array(nodeCount)
    const queue = new Int32Array(nodeCount)
    for (let p = 0; p < pads.length; p++) {
      if (!pads[p].net || seen[p]) continue
      let head = 0, tail = 0
      seen[p] = 1
      parent[p] = -1
      queue[tail++] = p
      const startNet = pads[p].net
      while (head < tail) {
        const cur = queue[head++]
        if (cur < trackOffset && pads[cur].net && pads[cur].net !== startNet) {
          const chain = []
          let k = cur
          while (k !== -1 && chain.length < 8) { chain.push(nodeLabel(k)); k = parent[k] }
          chain.reverse()
          recordShort(startNet, pads[cur].net, gp.name, chain.join(' -> '), [pads[p].ref, pads[cur].ref])
          graphHits++
        }
        const neighbors = adj[cur]
        for (let i = 0; i < neighbors.length; i++) {
          const nb = neighbors[i]
          if (!seen[nb]) {
            seen[nb] = 1
            parent[nb] = cur
            queue[tail++] = nb
          }
        }
      }
    }
    graphStats.push({ pass: gp.name, eps: gp.eps, hits: graphHits })
  }

  for (const entry of shortSources.values()) {
    const algos = [...entry.algos].join(', ')
    const detail = entry.details.length ? ` (${entry.details[0]})` : ''
    report('error', `Short between ${entry.a} and ${entry.b}${detail} [${algos}]`, [...entry.ids], algos)
  }

  const errors = issues.filter(i => i.level === 'error').length
  const warnings = issues.filter(i => i.level === 'warn').length
  return {
    issues,
    summary: {
      passes,
      algorithms: ['analytic-vector', 'union-find', ...rasterPassStats.map(r => r.pass), ...graphStats.map(g => g.pass)],
      shorts: shortSources.size,
      errors,
      warnings,
      clean: errors === 0 && warnings === 0,
      analyticHits,
      rasterPasses: rasterPassStats,
      graphPasses: graphStats,
      pours: pours.map(p => ({ layer: p.pour.layer, net: p.pour.net, ...p.stats })),
      durationMs: Date.now() - t0
    }
  }
}
