import { trackCornerRadius, tessellateTrack, simplifyClosedPolygon, smoothClosedPolygon } from './geometry.js'

const pourCache = new Map()
const MAX_CACHE = 24

export function normalizePours(pcb) {
  const list = []
  if (Array.isArray(pcb.pours) && pcb.pours.length) {
    for (let i = 0; i < pcb.pours.length; i++) {
      const p = pcb.pours[i]
      if (!p?.layer) continue
      list.push(withDefaults(p, i))
    }
  } else if (pcb.pour) {
    const layers = Array.isArray(pcb.pour.layers) && pcb.pour.layers.length
      ? pcb.pour.layers
      : (pcb.pour.layer ? [pcb.pour.layer] : [])
    for (let i = 0; i < layers.length; i++) {
      list.push(withDefaults({ ...pcb.pour, layer: layers[i] }, i))
    }
  }
  return list
}

function withDefaults(p, idx) {
  return {
    id: p.id || `pour_${p.layer}_${idx}`,
    layer: p.layer,
    net: p.net || 'GND',
    clearance: Math.max(0.2, Number(p.clearance) || 0.3),
    edgeClearance: Math.max(0.3, Number(p.edgeClearance) || 0.4),
    cornerRadius: Math.max(0, Number(p.cornerRadius ?? 0.9)),
    thermalRelief: p.thermalRelief !== false,
    spokeWidth: Math.max(0.2, Number(p.spokeWidth) || 0.35),
    thermalGap: Math.max(0.18, Number(p.thermalGap) || 0.25),
    bounds: p.bounds || null,
    keepouts: Array.isArray(p.keepouts) ? p.keepouts : [],
    removeIslands: p.removeIslands !== false
  }
}

function insideRoundedRect(x, y, x0, y0, x1, y1, r) {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false
  if (r <= 0) return true
  const rx = Math.min(r, (x1 - x0) / 2)
  const ry = Math.min(r, (y1 - y0) / 2)
  const rad = Math.min(rx, ry)
  if (x < x0 + rad && y < y0 + rad) return Math.hypot(x - (x0 + rad), y - (y0 + rad)) <= rad
  if (x > x1 - rad && y < y0 + rad) return Math.hypot(x - (x1 - rad), y - (y0 + rad)) <= rad
  if (x < x0 + rad && y > y1 - rad) return Math.hypot(x - (x0 + rad), y - (y1 - rad)) <= rad
  if (x > x1 - rad && y > y1 - rad) return Math.hypot(x - (x1 - rad), y - (y1 - rad)) <= rad
  return true
}

function segDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay
  const lenSq = dx * dx + dy * dy
  const t = lenSq > 1e-12 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0
  const cx = ax + t * dx - px, cy = ay + t * dy - py
  return cx * cx + cy * cy
}

function padDist(px, py, pad) {
  const rw = pad.rw ?? pad.w
  const rh = pad.rh ?? pad.h
  const shape = pad.shape || (rw === rh ? 'circle' : 'oval')
  if (shape === 'circle') return Math.max(0, Math.hypot(px - pad.x, py - pad.y) - Math.min(rw, rh) / 2)
  if (shape === 'rect') {
    const dx = Math.max(0, Math.abs(px - pad.x) - rw / 2)
    const dy = Math.max(0, Math.abs(py - pad.y) - rh / 2)
    return Math.hypot(dx, dy)
  }
  const r = Math.min(rw, rh) / 2
  const dx = Math.max(0, Math.abs(px - pad.x) - (rw / 2 - r))
  const dy = Math.max(0, Math.abs(py - pad.y) - (rh / 2 - r))
  return Math.max(0, Math.hypot(dx, dy) - r)
}

function morphRound(mask, forbidden, cols, rows, radiusCells) {
  if (radiusCells < 1) return mask
  const r2 = radiusCells * radiusCells
  const offsets = []
  for (let dy = -radiusCells; dy <= radiusCells; dy++) {
    for (let dx = -radiusCells; dx <= radiusCells; dx++) {
      if (dx * dx + dy * dy <= r2) offsets.push([dx, dy])
    }
  }
  const eroded = new Uint8Array(cols * rows)
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!mask[y * cols + x]) continue
      let ok = true
      for (let k = 0; k < offsets.length; k++) {
        const nx = x + offsets[k][0], ny = y + offsets[k][1]
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows || !mask[ny * cols + nx]) { ok = false; break }
      }
      if (ok) eroded[y * cols + x] = 1
    }
  }
  const dilated = new Uint8Array(cols * rows)
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!eroded[y * cols + x]) continue
      for (let k = 0; k < offsets.length; k++) {
        const nx = x + offsets[k][0], ny = y + offsets[k][1]
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue
        const idx = ny * cols + nx
        if (!forbidden[idx]) dilated[idx] = 1
      }
    }
  }
  return dilated
}

function extractContours(mask, cols, rows, ox, oy, step) {
  const edgeMap = new Map()
  const addEdge = (x0, y0, x1, y1) => {
    const k = `${x0},${y0}`
    let list = edgeMap.get(k)
    if (!list) { list = []; edgeMap.set(k, list) }
    list.push([x1, y1])
  }

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!mask[y * cols + x]) continue
      if (y === 0 || !mask[(y - 1) * cols + x]) addEdge(x, y, x + 1, y)
      if (x === cols - 1 || !mask[y * cols + x + 1]) addEdge(x + 1, y, x + 1, y + 1)
      if (y === rows - 1 || !mask[(y + 1) * cols + x]) addEdge(x + 1, y + 1, x, y + 1)
      if (x === 0 || !mask[y * cols + x - 1]) addEdge(x, y + 1, x, y)
    }
  }

  const rings = []
  while (edgeMap.size > 0) {
    const startKey = edgeMap.keys().next().value
    const [sx, sy] = startKey.split(',').map(Number)
    const loop = [[sx, sy]]
    let cx = sx, cy = sy
    let guard = 0
    while (guard++ < cols * rows * 4) {
      const k = `${cx},${cy}`
      const nexts = edgeMap.get(k)
      if (!nexts || !nexts.length) break
      const [nx, ny] = nexts.pop()
      if (!nexts.length) edgeMap.delete(k)
      if (nx === sx && ny === sy) break
      loop.push([nx, ny])
      cx = nx; cy = ny
    }
    if (loop.length >= 4) {
      const world = loop.map(([gx, gy]) => [
        Math.round((ox + gx * step) * 1000) / 1000,
        Math.round((oy + gy * step) * 1000) / 1000
      ])
      const simplified = simplifyClosedPolygon(world, step * 0.35)
      if (simplified.length >= 3) {
        rings.push(smoothClosedPolygon(simplified, 2))
      }
    }
  }
  return rings
}

function pourSignature(pcb, pourDef, step) {
  const o = pcb.outline || {}
  return JSON.stringify([
    o.x, o.y, o.w, o.h, step, pourDef,
    (pcb.parts || []).map(p => [p.id, p.x, p.y, p.rot, p.side, p.footprint]),
    (pcb.tracks || []).filter(t => t.layer === pourDef.layer).map(t => [t.id, t.net, t.width, t.radius, t.points]),
    (pcb.vias || []).map(v => [v.id, v.net, v.x, v.y, v.size, v.drill]),
    pcb.nets
  ])
}

export function computePour(pcb, pourDef, pads, { step = 0.25, useCache = true } = {}) {
  const ox = pcb.outline?.x ?? 0
  const oy = pcb.outline?.y ?? 0
  const ow = Math.max(4, pcb.outline?.w || 50)
  const oh = Math.max(4, pcb.outline?.h || 40)
  const effStep = Math.max(0.15, Math.min(0.4, ow * oh > 8000 ? Math.max(step, 0.3) : step))

  const sig = useCache ? pourSignature(pcb, pourDef, effStep) : ''
  if (useCache && pourCache.has(sig)) return pourCache.get(sig)

  const cols = Math.max(4, Math.ceil(ow / effStep))
  const rows = Math.max(4, Math.ceil(oh / effStep))
  const total = cols * rows
  const mask = new Uint8Array(total)
  const forbidden = new Uint8Array(total)

  const bx0 = (pourDef.bounds?.x ?? ox) + pourDef.edgeClearance
  const by0 = (pourDef.bounds?.y ?? oy) + pourDef.edgeClearance
  const bx1 = (pourDef.bounds ? pourDef.bounds.x + pourDef.bounds.w : ox + ow) - pourDef.edgeClearance
  const by1 = (pourDef.bounds ? pourDef.bounds.y + pourDef.bounds.h : oy + oh) - pourDef.edgeClearance
  const cr = pourDef.cornerRadius

  for (let gy = 0; gy < rows; gy++) {
    const y = oy + (gy + 0.5) * effStep
    for (let gx = 0; gx < cols; gx++) {
      const x = ox + (gx + 0.5) * effStep
      const idx = gy * cols + gx
      if (insideRoundedRect(x, y, bx0, by0, bx1, by1, cr)) {
        mask[idx] = 1
      } else {
        forbidden[idx] = 1
      }
    }
  }

  for (const ko of pourDef.keepouts) {
    const kx0 = ko.x, ky0 = ko.y, kx1 = ko.x + ko.w, ky1 = ko.y + ko.h
    const kr = ko.radius ?? 0.5
    const gx0 = Math.max(0, Math.floor((kx0 - ox) / effStep))
    const gx1 = Math.min(cols - 1, Math.ceil((kx1 - ox) / effStep))
    const gy0 = Math.max(0, Math.floor((ky0 - oy) / effStep))
    const gy1 = Math.min(rows - 1, Math.ceil((ky1 - oy) / effStep))
    for (let gy = gy0; gy <= gy1; gy++) {
      const y = oy + (gy + 0.5) * effStep
      for (let gx = gx0; gx <= gx1; gx++) {
        const x = ox + (gx + 0.5) * effStep
        if (insideRoundedRect(x, y, kx0, ky0, kx1, ky1, kr)) {
          const idx = gy * cols + gx
          mask[idx] = 0
          forbidden[idx] = 1
        }
      }
    }
  }

  const clearRect = (minX, maxX, minY, maxY, fn) => {
    const gx0 = Math.max(0, Math.floor((minX - ox) / effStep))
    const gx1 = Math.min(cols - 1, Math.ceil((maxX - ox) / effStep))
    const gy0 = Math.max(0, Math.floor((minY - oy) / effStep))
    const gy1 = Math.min(rows - 1, Math.ceil((maxY - oy) / effStep))
    for (let gy = gy0; gy <= gy1; gy++) {
      const y = oy + (gy + 0.5) * effStep
      for (let gx = gx0; gx <= gx1; gx++) {
        const x = ox + (gx + 0.5) * effStep
        if (fn(x, y)) {
          const idx = gy * cols + gx
          mask[idx] = 0
          forbidden[idx] = 1
        }
      }
    }
  }

  const clr = pourDef.clearance + effStep * 0.55
  const sameNetSeeds = []

  for (const pad of pads) {
    if (!pad.layers.includes(pourDef.layer)) continue
    const rx = (pad.rw ?? pad.w) / 2
    const ry = (pad.rh ?? pad.h) / 2
    if (pad.net && pad.net === pourDef.net) {
      sameNetSeeds.push([pad.x, pad.y])
      if (pourDef.thermalRelief) {
        const tg = pourDef.thermalGap
        const sw = pourDef.spokeWidth / 2
        clearRect(pad.x - rx - tg - 0.1, pad.x + rx + tg + 0.1, pad.y - ry - tg - 0.1, pad.y + ry + tg + 0.1, (x, y) => {
          const d = padDist(x, y, pad)
          if (d <= 0.02 || d > tg) return false
          const onSpoke = Math.abs(x - pad.x) <= sw || Math.abs(y - pad.y) <= sw
          return !onSpoke
        })
      }
      continue
    }
    const padClr = Math.max(clr, pad.drill ? 0.5 + effStep * 0.5 : clr)
    clearRect(pad.x - rx - padClr, pad.x + rx + padClr, pad.y - ry - padClr, pad.y + ry + padClr, (x, y) => {
      if (padDist(x, y, pad) < clr) return true
      if (pad.drill && Math.hypot(x - pad.x, y - pad.y) < pad.drill / 2 + 0.5 + effStep * 0.4) return true
      return false
    })
  }

  for (const track of pcb.tracks || []) {
    if (track.layer !== pourDef.layer || !track.points || track.points.length < 2) continue
    const isSame = Boolean(track.net && track.net === pourDef.net)
    if (isSame) {
      sameNetSeeds.push(track.points[0], track.points[track.points.length - 1])
      continue
    }
    const pts = tessellateTrack(track.points, trackCornerRadius(track), 0.025)
    const r = (track.width || 0.25) / 2 + clr
    const rSq = r * r
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i]
      clearRect(Math.min(a[0], b[0]) - r, Math.max(a[0], b[0]) + r, Math.min(a[1], b[1]) - r, Math.max(a[1], b[1]) + r, (x, y) => segDistSq(x, y, a[0], a[1], b[0], b[1]) < rSq)
    }
  }

  for (const via of pcb.vias || []) {
    if (via.net && via.net === pourDef.net) {
      sameNetSeeds.push([via.x, via.y])
      continue
    }
    const r = Math.max((via.size || 0.7) / 2 + clr, (via.drill || 0.35) / 2 + 0.5 + effStep * 0.4)
    const rSq = r * r
    clearRect(via.x - r, via.x + r, via.y - r, via.y + r, (x, y) => (x - via.x) ** 2 + (y - via.y) ** 2 < rSq)
  }

  const smoothCells = Math.min(2, Math.max(1, Math.round(Math.min(pourDef.cornerRadius, 0.4) / effStep)))
  let finalMask = morphRound(mask, forbidden, cols, rows, smoothCells)

  let islandsRemoved = 0
  if (pourDef.removeIslands && sameNetSeeds.length) {
    const visited = new Uint8Array(total)
    const queue = new Int32Array(total)
    let head = 0, tail = 0
    for (const [sx, sy] of sameNetSeeds) {
      const gx = Math.max(0, Math.min(cols - 1, Math.floor((sx - ox) / effStep)))
      const gy = Math.max(0, Math.min(rows - 1, Math.floor((sy - oy) / effStep)))
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = gx + dx, ny = gy + dy
          if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue
          const idx = ny * cols + nx
          if (finalMask[idx] && !visited[idx]) {
            visited[idx] = 1
            queue[tail++] = idx
          }
        }
      }
    }
    while (head < tail) {
      const cur = queue[head++]
      const cy = (cur / cols) | 0
      const cx = cur - cy * cols
      if (cx > 0) { const n = cur - 1; if (finalMask[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
      if (cx + 1 < cols) { const n = cur + 1; if (finalMask[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
      if (cy > 0) { const n = cur - cols; if (finalMask[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
      if (cy + 1 < rows) { const n = cur + cols; if (finalMask[n] && !visited[n]) { visited[n] = 1; queue[tail++] = n } }
    }
    if (tail > 0) {
      for (let i = 0; i < total; i++) {
        if (finalMask[i] && !visited[i]) {
          finalMask[i] = 0
          islandsRemoved++
        }
      }
    }
  }

  let copperCells = 0
  for (let i = 0; i < total; i++) if (finalMask[i]) copperCells++

  const rings = extractContours(finalMask, cols, rows, ox, oy, effStep)
  const result = {
    pour: pourDef,
    rings,
    grid: { ox, oy, cols, rows, step: effStep, mask: finalMask },
    stats: {
      areaMm2: Math.round(copperCells * effStep * effStep * 10) / 10,
      islandsRemoved,
      rings: rings.length
    }
  }

  if (useCache) {
    if (pourCache.size >= MAX_CACHE) pourCache.delete(pourCache.keys().next().value)
    pourCache.set(sig, result)
  }
  return result
}

export function computeAllPours(pcb, pads, options = {}) {
  const defs = normalizePours(pcb)
  return defs.map(def => computePour(pcb, def, pads, options))
}
