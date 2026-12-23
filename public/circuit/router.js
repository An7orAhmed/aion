import { LAYERS, JLCPCB, round, newId, boardState, verifyBoard, segmentDistance, segmentToPadDistance, pointToPadDistance } from './core.js'
import { trackCornerRadius, tessellateTrack } from './geometry.js'

const POWER_RE = /^(vcc|vdd|3v3|3\.3v|5v|12v|24v|48v|vbus|vin|vout|vbat|gnd|pgnd|agnd|dgnd|pwr|avdd|dvdd|\+\d|\-\d)/i
const HIGH_CURRENT_RE = /^(ac_|mains|line|neutral|hot|load|out_|triac|relay|motor|heater|hv|220v|230v|110v|120v)/i

export function suggestTrackWidth(net, pads = []) {
  const name = String(net || '')
  let w = 0.25
  if (HIGH_CURRENT_RE.test(name)) w = 1.0
  else if (POWER_RE.test(name)) w = 0.5
  const netPads = pads.filter(p => p.net === name)
  if (netPads.length) {
    const minPad = Math.min(...netPads.map(p => Math.min(p.rw ?? p.w, p.rh ?? p.h)))
    if (minPad > 0 && w > minPad * 0.9) w = Math.max(JLCPCB.recommendedTrackWidth, round(minPad * 0.85))
  }
  return Math.max(JLCPCB.minTrackWidth, w)
}

class MinHeap {
  constructor() { this.nodes = []; this.scores = [] }
  get size() { return this.nodes.length }
  push(node, score) {
    let i = this.nodes.length
    this.nodes.push(node)
    this.scores.push(score)
    while (i > 0) {
      const p = (i - 1) >> 1
      if (this.scores[p] <= score) break
      this.nodes[i] = this.nodes[p]
      this.scores[i] = this.scores[p]
      i = p
    }
    this.nodes[i] = node
    this.scores[i] = score
  }
  pop() {
    const top = this.nodes[0]
    const lastN = this.nodes.pop()
    const lastS = this.scores.pop()
    if (this.nodes.length) {
      let i = 0
      const len = this.nodes.length
      while (true) {
        const l = (i << 1) + 1
        const r = l + 1
        let smallest = i
        if (l < len && this.scores[l] < lastS) smallest = l
        if (r < len && this.scores[r] < (smallest === i ? lastS : this.scores[smallest])) smallest = r
        if (smallest === i) break
        this.nodes[i] = this.nodes[smallest]
        this.scores[i] = this.scores[smallest]
        i = smallest
      }
      this.nodes[i] = lastN
      this.scores[i] = lastS
    }
    return top
  }
}

const DIRS = [
  [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1],
  [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]
]

function simplifyPoints(pts) {
  if (pts.length <= 2) return pts
  const out = [pts[0]]
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1], b = pts[i], c = pts[i + 1]
    const dx1 = b[0] - a[0], dy1 = b[1] - a[1]
    const dx2 = c[0] - b[0], dy2 = c[1] - b[1]
    if (Math.abs(dx1 * dy2 - dy1 * dx2) < 1e-6 && (dx1 * dx2 + dy1 * dy2) >= 0) continue
    out.push(b)
  }
  const last = pts[pts.length - 1]
  const prev = out[out.length - 1]
  if (Math.hypot(last[0] - prev[0], last[1] - prev[1]) > 1e-4) out.push(last)
  return out
}

function smoothCorners(pts) {
  const simplified = simplifyPoints(pts)
  if (simplified.length <= 2) return simplified
  const out = [simplified[0]]
  for (let i = 1; i < simplified.length - 1; i++) {
    const a = out[out.length - 1], b = simplified[i], c = simplified[i + 1]
    const d1 = Math.hypot(b[0] - a[0], b[1] - a[1])
    const d2 = Math.hypot(c[0] - b[0], c[1] - b[1])
    if (d1 < 0.08 && d2 < 0.08) continue
    out.push(b)
  }
  out.push(simplified[simplified.length - 1])
  return out
}

function chooseSafeRadius(pts, width, layer, net, pcb, pads, clearance, preferredRadius) {
  if (pts.length <= 2) return 0
  const candidates = [preferredRadius, preferredRadius * 0.65, preferredRadius * 0.35, 0]
  const halfW = width / 2
  const reqGap = clearance - 1e-3
  for (const r of candidates) {
    const tess = tessellateTrack(pts, r, 0.025)
    let ok = true
    for (let i = 1; i < tess.length && ok; i++) {
      const a = tess[i - 1], b = tess[i]
      for (const pad of pads) {
        if (!pad.layers.includes(layer) || (net && pad.net === net)) continue
        if (segmentToPadDistance(a, b, pad) - halfW < reqGap) { ok = false; break }
      }
      if (!ok) break
      for (const via of pcb.vias || []) {
        if (net && via.net === net) continue
        if (segmentDistance([via.x, via.y], a, b) - halfW - (via.size || 0.7) / 2 < reqGap) { ok = false; break }
      }
    }
    if (ok) return round(r)
  }
  return 0
}

function buildGrid(pcb, net, width, clearance, viaSize, viaDrill, step, pads) {
  const ox = pcb.outline?.x ?? 0
  const oy = pcb.outline?.y ?? 0
  const ow = pcb.outline?.w || 60
  const oh = pcb.outline?.h || 40
  const cols = Math.max(8, Math.ceil(ow / step) + 1)
  const rows = Math.max(8, Math.ceil(oh / step) + 1)
  const plane = cols * rows
  const blocked = new Uint8Array(plane * 2)
  const viaBlocked = new Uint8Array(plane)
  const sameVia = new Uint8Array(plane)
  const sameNet = new Uint8Array(plane * 2)
  const sameNetVias = []

  const toGX = x => Math.max(0, Math.min(cols - 1, Math.round((x - ox) / step)))
  const toGY = y => Math.max(0, Math.min(rows - 1, Math.round((y - oy) / step)))
  const toX = gx => round(ox + gx * step)
  const toY = gy => round(oy + gy * step)

  const safety = 0.03
  const edgeMargin = JLCPCB.minEdgeClearance + width / 2
  const viaEdgeMargin = JLCPCB.minEdgeClearance + viaSize / 2
  for (let gy = 0; gy < rows; gy++) {
    const y = oy + gy * step
    for (let gx = 0; gx < cols; gx++) {
      const x = ox + gx * step
      const distEdge = Math.min(x - ox, ox + ow - x, y - oy, oy + oh - y)
      if (distEdge < edgeMargin) {
        const idx = gy * cols + gx
        blocked[idx] = 1
        blocked[plane + idx] = 1
      }
      if (distEdge < viaEdgeMargin) viaBlocked[gy * cols + gx] = 1
    }
  }

  const markRect = (arr, offset, minX, maxX, minY, maxY, test) => {
    const gx0 = Math.max(0, Math.floor((minX - ox) / step))
    const gx1 = Math.min(cols - 1, Math.ceil((maxX - ox) / step))
    const gy0 = Math.max(0, Math.floor((minY - oy) / step))
    const gy1 = Math.min(rows - 1, Math.ceil((maxY - oy) / step))
    for (let gy = gy0; gy <= gy1; gy++) {
      const y = oy + gy * step
      for (let gx = gx0; gx <= gx1; gx++) {
        const x = ox + gx * step
        if (test(x, y)) arr[offset + gy * cols + gx] = 1
      }
    }
  }

  const halfW = width / 2
  const halfVia = viaSize / 2
  const halfDrill = viaDrill / 2
  const trackPadClear = halfW + clearance + safety
  const viaPadClear = halfVia + clearance + safety

  for (const pad of pads) {
    const isSame = Boolean(net && pad.net === net)
    const rx = (pad.rw ?? pad.w) / 2
    const ry = (pad.rh ?? pad.h) / 2
    const vMargin = Math.max(viaPadClear, pad.drill ? pad.drill / 2 + halfDrill + JLCPCB.minHoleClearance + safety : 0)
    markRect(viaBlocked, 0, pad.x - rx - vMargin, pad.x + rx + vMargin, pad.y - ry - vMargin, pad.y + ry + vMargin, (x, y) => {
      if (pointToPadDistance([x, y], pad) < viaPadClear) return true
      if (pad.drill && Math.hypot(x - pad.x, y - pad.y) < pad.drill / 2 + halfDrill + JLCPCB.minHoleClearance + safety) return true
      return false
    })
    if (isSame) {
      for (const layer of pad.layers) {
        const li = layer === 'B.Cu' ? 1 : 0
        markRect(sameNet, li * plane, pad.x - rx, pad.x + rx, pad.y - ry, pad.y + ry, (x, y) => pointToPadDistance([x, y], pad) <= 0.05)
      }
      continue
    }
    for (const layer of pad.layers) {
      const li = layer === 'B.Cu' ? 1 : 0
      markRect(blocked, li * plane, pad.x - rx - trackPadClear, pad.x + rx + trackPadClear, pad.y - ry - trackPadClear, pad.y + ry + trackPadClear, (x, y) => pointToPadDistance([x, y], pad) < trackPadClear)
    }
  }

  for (const track of pcb.tracks || []) {
    const li = track.layer === 'B.Cu' ? 1 : 0
    const isSame = Boolean(net && track.net === net)
    const tHalf = (track.width || 0.25) / 2
    const margin = tHalf + halfW + clearance + safety
    const vMargin = tHalf + halfVia + clearance + safety
    const pts = tessellateTrack(track.points || [], trackCornerRadius(track), 0.03)
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]
      const minX = Math.min(a[0], b[0]), maxX = Math.max(a[0], b[0])
      const minY = Math.min(a[1], b[1]), maxY = Math.max(a[1], b[1])
      if (isSame) {
        markRect(sameNet, li * plane, minX - tHalf, maxX + tHalf, minY - tHalf, maxY + tHalf, (x, y) => segmentDistance([x, y], a, b) <= tHalf + 0.05)
        continue
      }
      markRect(blocked, li * plane, minX - margin, maxX + margin, minY - margin, maxY + margin, (x, y) => segmentDistance([x, y], a, b) < margin)
      markRect(viaBlocked, 0, minX - vMargin, maxX + vMargin, minY - vMargin, maxY + vMargin, (x, y) => segmentDistance([x, y], a, b) < vMargin)
    }
  }

  for (const via of pcb.vias || []) {
    const isSame = Boolean(net && via.net === net)
    const vHalf = (via.size || 0.8) / 2
    const vDrill = (via.drill || 0.4) / 2
    const vvMargin = Math.max(vHalf + halfVia + clearance + safety, vDrill + halfDrill + JLCPCB.minHoleClearance + safety)
    markRect(viaBlocked, 0, via.x - vvMargin, via.x + vvMargin, via.y - vvMargin, via.y + vvMargin, (x, y) => Math.hypot(x - via.x, y - via.y) < vvMargin)
    if (isSame) {
      const vgx = toGX(via.x), vgy = toGY(via.y)
      sameVia[vgy * cols + vgx] = 1
      sameNetVias.push(via)
      continue
    }
    const margin = vHalf + halfW + clearance + safety
    for (let li = 0; li < 2; li++) {
      markRect(blocked, li * plane, via.x - margin, via.x + margin, via.y - margin, via.y + margin, (x, y) => Math.hypot(x - via.x, y - via.y) < margin)
    }
  }

  return { cols, rows, plane, blocked, viaBlocked, sameVia, sameNetVias, sameNet, toGX, toGY, toX, toY, ox, oy, step }
}

function clearPadArea(grid, pad, allowLayers) {
  const rx = (pad.rw ?? pad.w) / 2 + grid.step
  const ry = (pad.rh ?? pad.h) / 2 + grid.step
  const gx0 = Math.max(0, Math.floor((pad.x - rx - grid.ox) / grid.step))
  const gx1 = Math.min(grid.cols - 1, Math.ceil((pad.x + rx - grid.ox) / grid.step))
  const gy0 = Math.max(0, Math.floor((pad.y - ry - grid.oy) / grid.step))
  const gy1 = Math.min(grid.rows - 1, Math.ceil((pad.y + ry - grid.oy) / grid.step))
  for (const layer of allowLayers) {
    const li = layer === 'B.Cu' ? 1 : 0
    for (let gy = gy0; gy <= gy1; gy++) {
      const y = grid.oy + gy * grid.step
      for (let gx = gx0; gx <= gx1; gx++) {
        const x = grid.ox + gx * grid.step
        if (pointToPadDistance([x, y], pad) <= grid.step * 0.75) {
          grid.blocked[li * grid.plane + gy * grid.cols + gx] = 0
        }
      }
    }
  }
}

export function routeConnection(pcb, fromPad, toPad, options = {}) {
  const net = options.net ?? fromPad.net ?? toPad.net ?? ''
  const clearance = Math.max(JLCPCB.minClearance, options.clearance ?? JLCPCB.clearance)
  const width = Math.max(JLCPCB.minTrackWidth, options.width ?? suggestTrackWidth(net, options.pads || []))
  const viaSize = options.viaSize ?? 0.7
  const viaDrill = options.viaDrill ?? 0.35
  const step = options.step ?? 0.25
  const preferredLayer = options.layer && LAYERS.includes(options.layer) ? options.layer : null
  const allowSwitch = options.allowSwitch !== false
  const pads = options.pads || boardState(pcb).pads

  const grid = buildGrid(pcb, net, width, clearance, viaSize, viaDrill, step, pads)
  const startLayers = preferredLayer && fromPad.layers.includes(preferredLayer) ? [preferredLayer] : fromPad.layers
  const endLayers = preferredLayer && !allowSwitch && toPad.layers.includes(preferredLayer) ? [preferredLayer] : toPad.layers

  clearPadArea(grid, fromPad, startLayers)
  clearPadArea(grid, toPad, endLayers)

  const sx = grid.toGX(fromPad.x), sy = grid.toGY(fromPad.y)
  const tx = grid.toGX(toPad.x), ty = grid.toGY(toPad.y)

  const totalNodes = grid.plane * 2
  const gScore = new Float32Array(totalNodes)
  gScore.fill(Infinity)
  const parent = new Int32Array(totalNodes)
  parent.fill(-1)
  const closed = new Uint8Array(totalNodes)
  const heap = new MinHeap()

  const goalSet = new Set(endLayers.map(l => (l === 'B.Cu' ? 1 : 0) * grid.plane + ty * grid.cols + tx))
  const heuristic = (gx, gy) => {
    const dx = Math.abs(gx - tx), dy = Math.abs(gy - ty)
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
  }

  for (const layer of startLayers) {
    const li = layer === 'B.Cu' ? 1 : 0
    const idx = li * grid.plane + sy * grid.cols + sx
    grid.blocked[idx] = 0
    gScore[idx] = 0
    heap.push(idx, heuristic(sx, sy))
  }
  for (const gIdx of goalSet) grid.blocked[gIdx] = 0

  const viaCost = (options.viaCost ?? 8) / step
  const maxExpansions = options.maxExpansions ?? 140000
  let expansions = 0
  let foundGoal = -1

  while (heap.size > 0 && expansions < maxExpansions) {
    const cur = heap.pop()
    if (closed[cur]) continue
    closed[cur] = 1
    expansions++

    if (goalSet.has(cur)) {
      foundGoal = cur
      break
    }

    const li = cur >= grid.plane ? 1 : 0
    const rem = cur - li * grid.plane
    const gy = (rem / grid.cols) | 0
    const gx = rem - gy * grid.cols
    const curG = gScore[cur]
    const pIdx = parent[cur]
    let prevDx = 0, prevDy = 0
    if (pIdx >= 0 && ((pIdx >= grid.plane ? 1 : 0) === li)) {
      const pRem = pIdx - li * grid.plane
      const pGy = (pRem / grid.cols) | 0
      const pGx = pRem - pGy * grid.cols
      prevDx = gx - pGx
      prevDy = gy - pGy
    }

    for (let d = 0; d < DIRS.length; d++) {
      const [dx, dy, dist] = DIRS[d]
      const nx = gx + dx, ny = gy + dy
      if (nx < 0 || nx >= grid.cols || ny < 0 || ny >= grid.rows) continue
      const nIdx = li * grid.plane + ny * grid.cols + nx
      if (closed[nIdx] || grid.blocked[nIdx]) continue
      if (dx !== 0 && dy !== 0) {
        if (grid.blocked[li * grid.plane + gy * grid.cols + nx] || grid.blocked[li * grid.plane + ny * grid.cols + gx]) continue
      }
      let moveCost = dist
      if (li === 0 && dx === 0 && dy !== 0) moveCost *= 1.08
      if (li === 1 && dy === 0 && dx !== 0) moveCost *= 1.08
      if (prevDx !== 0 || prevDy !== 0) {
        if (dx !== prevDx || dy !== prevDy) moveCost += 0.35
      }
      if (grid.sameNet[nIdx]) moveCost *= 0.85
      const ng = curG + moveCost
      if (ng < gScore[nIdx]) {
        gScore[nIdx] = ng
        parent[nIdx] = cur
        heap.push(nIdx, ng + heuristic(nx, ny))
      }
    }

    if (allowSwitch && (!grid.viaBlocked[rem] || grid.sameVia[rem])) {
      const otherLi = 1 - li
      const vIdx = otherLi * grid.plane + rem
      if (!closed[vIdx] && !grid.blocked[vIdx]) {
        const ng = curG + (grid.sameVia[rem] ? 0.5 : viaCost)
        if (ng < gScore[vIdx]) {
          gScore[vIdx] = ng
          parent[vIdx] = cur
          heap.push(vIdx, ng + heuristic(gx, gy))
        }
      }
    }
  }

  if (foundGoal < 0) return null

  const path = []
  let cur = foundGoal
  while (cur >= 0) {
    const li = cur >= grid.plane ? 1 : 0
    const rem = cur - li * grid.plane
    const gy = (rem / grid.cols) | 0
    const gx = rem - gy * grid.cols
    path.push({ layer: LAYERS[li], x: grid.toX(gx), y: grid.toY(gy) })
    cur = parent[cur]
  }
  path.reverse()
  if (!path.length) return null

  const runs = []
  const vias = []
  const reuseTol = Math.max(step * 0.85, 0.25)
  let current = { layer: path[0].layer, points: [[fromPad.x, fromPad.y]] }
  for (let i = 0; i < path.length; i++) {
    const node = path[i]
    if (node.layer !== current.layer) {
      const prev = path[i - 1]
      const reused = grid.sameNetVias.find(v => Math.hypot(v.x - prev.x, v.y - prev.y) <= reuseTol)
      const pt = reused ? [reused.x, reused.y] : [prev.x, prev.y]
      current.points.push(pt)
      runs.push(current)
      if (!reused) vias.push({ x: prev.x, y: prev.y, size: viaSize, drill: viaDrill, net })
      current = { layer: node.layer, points: [pt] }
    }
    current.points.push([node.x, node.y])
  }
  current.points.push([toPad.x, toPad.y])
  runs.push(current)

  const preferredRadius = options.radius ?? Math.max(0.5, Math.min(2.0, width * 1.5))
  const tracks = runs
    .map(r => {
      const pts = smoothCorners(r.points)
      const radius = chooseSafeRadius(pts, width, r.layer, net, pcb, pads, clearance, preferredRadius)
      return { layer: r.layer, net, width, radius, points: pts }
    })
    .filter(r => r.points.length >= 2)

  return { tracks, vias }
}

export function autoRoute(pcb, options = {}) {
  const clearance = Math.max(JLCPCB.minClearance, options.clearance ?? JLCPCB.clearance)
  const viaSize = options.viaSize ?? 0.7
  const viaDrill = options.viaDrill ?? 0.35
  const step = options.step ?? 0.25
  const verifyPasses = Math.max(2, options.verifyPasses ?? 2)
  if (options.reroute) {
    pcb.tracks = []
    pcb.vias = []
  }

  let routed = 0
  const failed = []
  const state = boardState(pcb)
  const jobs = [...state.ratsnest].sort((a, b) => {
    const da = Math.hypot(a.from.x - a.to.x, a.from.y - a.to.y)
    const db = Math.hypot(b.from.x - b.to.x, b.from.y - b.to.y)
    return da - db
  })

  for (const job of jobs) {
    const width = options.width ?? suggestTrackWidth(job.net, state.pads)
    let res = routeConnection(pcb, job.from, job.to, { net: job.net, width, clearance, viaSize, viaDrill, step, pads: state.pads })
    if (!res && width > JLCPCB.recommendedTrackWidth) {
      res = routeConnection(pcb, job.from, job.to, { net: job.net, width: JLCPCB.recommendedTrackWidth, clearance, viaSize, viaDrill, step, pads: state.pads })
    }
    if (!res) {
      failed.push(`${job.net}: ${job.from.key} -> ${job.to.key}`)
      continue
    }
    for (const t of res.tracks) pcb.tracks.push({ id: newId(pcb, 't'), ...t })
    for (const v of res.vias) pcb.vias.push({ id: newId(pcb, 'v'), ...v })
    routed++
  }

  let verification = verifyBoard(pcb, { passes: verifyPasses, clearance })
  for (let attempt = 0; attempt < 2 && verification.summary.errors > 0; attempt++) {
    const badIds = new Set(verification.issues.filter(i => i.level === 'error').flatMap(i => i.ids || []))
    const offendingTracks = (pcb.tracks || []).filter(t => badIds.has(t.id))
    if (!offendingTracks.length) break
    const dropNets = new Set(offendingTracks.map(t => t.net).filter(Boolean))
    pcb.tracks = (pcb.tracks || []).filter(t => !badIds.has(t.id) && !(t.net && dropNets.has(t.net)))
    pcb.vias = (pcb.vias || []).filter(v => !badIds.has(v.id) && !(v.net && dropNets.has(v.net)))
    const retryState = boardState(pcb)
    for (const job of retryState.ratsnest) {
      const width = options.width ?? suggestTrackWidth(job.net, retryState.pads)
      let res = routeConnection(pcb, job.from, job.to, { net: job.net, width, clearance: clearance + 0.03, viaSize, viaDrill, step, pads: retryState.pads })
      if (!res) res = routeConnection(pcb, job.from, job.to, { net: job.net, width: JLCPCB.recommendedTrackWidth, clearance, viaSize, viaDrill, step, pads: retryState.pads })
      if (!res) continue
      for (const t of res.tracks) pcb.tracks.push({ id: newId(pcb, 't'), ...t })
      for (const v of res.vias) pcb.vias.push({ id: newId(pcb, 'v'), ...v })
    }
    verification = verifyBoard(pcb, { passes: verifyPasses, clearance })
  }

  return { routed, failed, verification: verification.summary }
}
