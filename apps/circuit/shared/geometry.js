const EPS = 1e-6

const r3 = v => Math.round(v * 1000) / 1000

export function trackCornerRadius(track) {
  if (!track) return 0
  if (typeof track.radius === 'number') return Math.max(0, track.radius)
  const w = track.width || 0.25
  return r3(Math.max(0.45, Math.min(2.5, w * 1.4)))
}

export function filletCorners(points, radius = 0.5) {
  if (!points || points.length < 2) return []
  if (points.length === 2 || !(radius > 1e-4)) {
    return points.map(p => ({ type: 'pt', p }))
  }
  const n = points.length
  const segLen = new Float64Array(n - 1)
  for (let i = 0; i < n - 1; i++) {
    segLen[i] = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1])
  }

  const trims = new Float64Array(n)
  const alphas = new Float64Array(n)
  const v1x = new Float64Array(n), v1y = new Float64Array(n)
  const v2x = new Float64Array(n), v2y = new Float64Array(n)

  for (let i = 1; i < n - 1; i++) {
    const l1 = segLen[i - 1], l2 = segLen[i]
    if (l1 < 1e-4 || l2 < 1e-4) continue
    const ux1 = (points[i - 1][0] - points[i][0]) / l1
    const uy1 = (points[i - 1][1] - points[i][1]) / l1
    const ux2 = (points[i + 1][0] - points[i][0]) / l2
    const uy2 = (points[i + 1][1] - points[i][1]) / l2
    v1x[i] = ux1; v1y[i] = uy1
    v2x[i] = ux2; v2y[i] = uy2
    const dot = Math.max(-1, Math.min(1, ux1 * ux2 + uy1 * uy2))
    const angle = Math.acos(dot)
    if (angle > Math.PI - 1e-3 || angle < 1e-3) continue
    const half = angle / 2
    alphas[i] = half
    const tanH = Math.tan(half)
    if (tanH < 1e-5) continue
    trims[i] = Math.min(radius / tanH, l1 * 0.48, l2 * 0.48)
  }

  for (let i = 1; i < n - 2; i++) {
    const sum = trims[i] + trims[i + 1]
    const cap = segLen[i] * 0.96
    if (sum > cap && sum > 1e-6) {
      const k = cap / sum
      trims[i] *= k
      trims[i + 1] *= k
    }
  }

  const ops = [{ type: 'pt', p: points[0] }]
  for (let i = 1; i < n - 1; i++) {
    const t = trims[i]
    if (!(t > 1e-4)) {
      ops.push({ type: 'pt', p: points[i] })
      continue
    }
    const [px, py] = points[i]
    const ax = px + v1x[i] * t, ay = py + v1y[i] * t
    const bx = px + v2x[i] * t, by = py + v2y[i] * t
    const half = alphas[i]
    const actualR = t * Math.tan(half)
    const bisX = v1x[i] + v2x[i], bisY = v1y[i] + v2y[i]
    const bisLen = Math.hypot(bisX, bisY)
    if (bisLen < 1e-6 || actualR < 1e-4) {
      ops.push({ type: 'pt', p: points[i] })
      continue
    }
    const distC = actualR / Math.sin(half)
    const cx = px + (bisX / bisLen) * distC
    const cy = py + (bisY / bisLen) * distC
    const cross = (-v1x[i]) * v2y[i] - (-v1y[i]) * v2x[i]
    const sweep = cross > 0 ? 1 : 0
    ops.push({
      type: 'arc',
      a: [r3(ax), r3(ay)],
      b: [r3(bx), r3(by)],
      c: [cx, cy],
      corner: points[i],
      r: r3(actualR),
      sweep,
      a0: Math.atan2(ay - cy, ax - cx),
      a1: Math.atan2(by - cy, bx - cx)
    })
  }
  ops.push({ type: 'pt', p: points[n - 1] })
  return ops
}

export function trackSvgPath(points, radius = 0.5) {
  if (!points || points.length < 2) return ''
  const ops = filletCorners(points, radius)
  const out = []
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]
    if (op.type === 'pt') {
      out.push(`${i === 0 ? 'M' : 'L'}${r3(op.p[0])} ${r3(op.p[1])}`)
    } else {
      out.push(`L${op.a[0]} ${op.a[1]} A${op.r} ${op.r} 0 0 ${op.sweep} ${op.b[0]} ${op.b[1]}`)
    }
  }
  return out.join(' ')
}

export function trackPart(points, radius, index) {
  const away = (point, leg) => segmentGap(point, points[leg], points[leg + 1])
  const mine = tessellateTrack(points, radius).filter(point => {
    const own = away(point, index)
    return points.every((_, leg) => leg === points.length - 1 || own <= away(point, leg) + 1e-3)
  })
  return mine.length > 1 ? mine : [points[index], points[index + 1]]
}

const segmentGap = ([x, y], [ax, ay], [bx, by]) => {
  const [dx, dy] = [bx - ax, by - ay]
  const ratio = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(ax + ratio * dx - x, ay + ratio * dy - y)
}

export function traceCanvasPath(ctx, points, radius = 0.5) {
  if (!points || points.length < 2) return
  const ops = filletCorners(points, radius)
  ctx.beginPath()
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]
    if (op.type === 'pt') {
      if (i === 0) ctx.moveTo(op.p[0], op.p[1])
      else ctx.lineTo(op.p[0], op.p[1])
    } else {
      ctx.lineTo(op.a[0], op.a[1])
      ctx.arc(op.c[0], op.c[1], op.r, op.a0, op.a1, op.sweep === 0)
    }
  }
}

export function tessellateTrack(points, radius = 0.5, maxChordErr = 0.015) {
  if (!points || points.length < 2) return points ? [...points] : []
  if (!(radius > 1e-4) || points.length === 2) return points
  const ops = filletCorners(points, radius)
  const out = []
  const push = pt => {
    const prev = out[out.length - 1]
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-4) out.push(pt)
  }
  for (const op of ops) {
    if (op.type === 'pt') {
      push(op.p)
    } else {
      push(op.a)
      let delta = op.a1 - op.a0
      if (op.sweep === 1 && delta < 0) delta += Math.PI * 2
      if (op.sweep === 0 && delta > 0) delta -= Math.PI * 2
      const absD = Math.abs(delta)
      const stepAngle = op.r > maxChordErr ? 2 * Math.acos(Math.max(-1, Math.min(1, 1 - maxChordErr / op.r))) : 0.4
      const segs = Math.max(2, Math.min(16, Math.ceil(absD / Math.max(0.15, stepAngle))))
      for (let s = 1; s < segs; s++) {
        const ang = op.a0 + (delta * s) / segs
        push([r3(op.c[0] + op.r * Math.cos(ang)), r3(op.c[1] + op.r * Math.sin(ang))])
      }
      push(op.b)
    }
  }
  return out
}

export function trackPieces(points, radius = 0.5) {
  const pieces = []
  let from = null
  const line = to => {
    if (from && Math.hypot(to[0] - from[0], to[1] - from[1]) > 1e-4) pieces.push({ start: from, end: to })
    from = to
  }
  for (const op of filletCorners(points, radius)) {
    if (op.type === 'pt') {
      line(op.p)
      continue
    }
    line(op.a)
    let sweep = op.a1 - op.a0
    if (op.sweep === 1 && sweep < 0) sweep += Math.PI * 2
    if (op.sweep === 0 && sweep > 0) sweep -= Math.PI * 2
    const angle = op.a0 + sweep / 2
    const reach = Math.hypot(op.a[0] - op.c[0], op.a[1] - op.c[1])
    if (Math.hypot(op.b[0] - op.a[0], op.b[1] - op.a[1]) < 0.01) {
      line(op.b)
      continue
    }
    pieces.push({ start: op.a, mid: [op.c[0] + reach * Math.cos(angle), op.c[1] + reach * Math.sin(angle)], end: op.b })
    from = op.b
  }
  return pieces
}

export function roundedRectPolygon(x, y, w, h, radius = 0.8, segs = 6) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2))
  if (r < 1e-3) {
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
  }
  const pts = []
  const corners = [
    [x + w - r, y + r, -Math.PI / 2, 0],
    [x + w - r, y + h - r, 0, Math.PI / 2],
    [x + r, y + h - r, Math.PI / 2, Math.PI],
    [x + r, y + r, Math.PI, Math.PI * 1.5]
  ]
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs
      pts.push([r3(cx + r * Math.cos(a)), r3(cy + r * Math.sin(a))])
    }
  }
  return pts
}

export function smoothClosedPolygon(pts, passes = 2) {
  let cur = pts
  for (let p = 0; p < passes; p++) {
    if (cur.length < 3) break
    const next = []
    const n = cur.length
    for (let i = 0; i < n; i++) {
      const a = cur[i]
      const b = cur[(i + 1) % n]
      const dx = b[0] - a[0], dy = b[1] - a[1]
      const len = Math.hypot(dx, dy)
      if (len < 1e-4) continue
      const t = Math.min(0.25, 0.35 / len)
      next.push([r3(a[0] + dx * t), r3(a[1] + dy * t)])
      next.push([r3(a[0] + dx * (1 - t)), r3(a[1] + dy * (1 - t))])
    }
    cur = next
  }
  return cur
}

export function simplifyClosedPolygon(pts, tol = 0.06) {
  if (pts.length <= 4) return pts
  const out = []
  const n = pts.length
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]
    const cur = pts[i]
    const next = pts[(i + 1) % n]
    const dx = next[0] - prev[0], dy = next[1] - prev[1]
    const len = Math.hypot(dx, dy)
    if (len < EPS) continue
    const dist = Math.abs((cur[0] - prev[0]) * dy - (cur[1] - prev[1]) * dx) / len
    if (dist > tol) out.push(cur)
  }
  return out.length >= 3 ? out : pts
}

export function ringsSvgPath(rings) {
  const parts = []
  for (const ring of rings) {
    if (!ring || ring.length < 3) continue
    parts.push(`M${r3(ring[0][0])} ${r3(ring[0][1])}` + ring.slice(1).map(([x, y]) => `L${r3(x)} ${r3(y)}`).join('') + 'Z')
  }
  return parts.join(' ')
}

export function pointInPolygon([px, py], ring) {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) inside = !inside
  }
  return inside
}

export function pointInRings(pt, rings) {
  let parity = false
  for (const ring of rings) {
    if (pointInPolygon(pt, ring)) parity = !parity
  }
  return parity
}

const ringArea = ring => Math.abs(ring.reduce((sum, [x, y], index) => {
  const [nx, ny] = ring[(index + 1) % ring.length]
  return sum + x * ny - nx * y
}, 0)) / 2

function bridgeHole(outer, hole) {
  const first = hole.reduce((best, point, index) => point[0] < hole[best][0] ? index : best, 0)
  const [hx, hy] = hole[first]
  let hit = null
  outer.forEach(([ax, ay], index) => {
    const [bx, by] = outer[(index + 1) % outer.length]
    if (ay === by || (ay > hy) === (by > hy)) return
    const x = ax + (hy - ay) * (bx - ax) / (by - ay)
    if (x <= hx && (!hit || x > hit.x)) hit = { x, index }
  })
  if (!hit) return outer
  const gate = [hit.x, hy]
  return [...outer.slice(0, hit.index + 1), gate, ...hole.slice(first), ...hole.slice(0, first + 1), gate, ...outer.slice(hit.index + 1)]
}

export function solidPolygons(rings) {
  const items = rings.filter(ring => ring?.length >= 3).map(ring => ({ ring, area: ringArea(ring), holes: [] })).sort((a, b) => b.area - a.area)
  items.forEach((item, index) => {
    const around = items.slice(0, index).filter(other => pointInPolygon(item.ring[0], other.ring))
    item.isHole = around.length % 2 === 1
    if (item.isHole) around.at(-1).holes.push(item.ring)
  })
  const leftmost = ring => Math.min(...ring.map(point => point[0]))
  return items.filter(item => !item.isHole).map(({ ring, holes }) => holes.sort((a, b) => leftmost(a) - leftmost(b)).reduce(bridgeHole, ring))
}

export function outlineVertices(outline = {}) {
  const { x = 0, y = 0, w = 50, h = 40, radius = 0.8, notches = [], points } = outline
  if (points) return points.map(([px, py, own = radius]) => [px, py, own])
  const place = {
    top: (along, inward) => [x + along, y + inward],
    right: (along, inward) => [x + w - inward, y + along],
    bottom: (along, inward) => [x + along, y + h - inward],
    left: (along, inward) => [x + inward, y + along]
  }
  const corners = { top: [x, y], right: [x + w, y], bottom: [x + w, y + h], left: [x, y + h] }
  const vertices = []
  for (const side of ['top', 'right', 'bottom', 'left']) {
    vertices.push([...corners[side], radius])
    const forward = side === 'top' || side === 'right'
    const cuts = notches.filter(cut => cut.side === side).sort((a, b) => forward ? a.at - b.at : b.at - a.at)
    for (const cut of cuts) {
      const [start, end] = [cut.at - cut.width / 2, cut.at + cut.width / 2]
      const [first, last] = forward ? [start, end] : [end, start]
      const inner = cut.radius ?? 1
      const mouth = Math.min(0.5, cut.depth / 2)
      vertices.push([...place[side](first, 0), mouth], [...place[side](first, cut.depth), inner], [...place[side](last, cut.depth), inner], [...place[side](last, 0), mouth])
    }
  }
  return vertices
}

export function outlineBox(points) {
  const [xs, ys] = [0, 1].map(axis => points.map(point => point[axis]))
  const [x, y] = [Math.min(...xs), Math.min(...ys)]
  return { x: r3(x), y: r3(y), w: r3(Math.max(...xs) - x), h: r3(Math.max(...ys) - y) }
}

export const isShapedOutline = outline => Boolean(outline?.points || outline?.notches?.length || outline?.radius > 0.8)

export function outlinePolygon(outline = {}, segs = 10) {
  const vertices = outlineVertices(outline)
  const count = vertices.length
  return vertices.flatMap(([vx, vy, wanted], index) => {
    const before = vertices[(index + count - 1) % count]
    const after = vertices[(index + 1) % count]
    const [inLength, outLength] = [Math.hypot(vx - before[0], vy - before[1]), Math.hypot(after[0] - vx, after[1] - vy)]
    if (!inLength || !outLength) return [[r3(vx), r3(vy)]]
    const [ax, ay] = [(before[0] - vx) / inLength, (before[1] - vy) / inLength]
    const [bx, by] = [(after[0] - vx) / outLength, (after[1] - vy) / outLength]
    const bend = ax * bx + ay * by
    const setback = wanted * Math.sqrt((1 + bend) / Math.max(1e-9, 1 - bend))
    const r = Math.max(0, Math.min(setback, inLength / 2, outLength / 2))
    if (!(r >= 1e-3)) return [[r3(vx), r3(vy)]]
    return Array.from({ length: segs + 1 }, (_, step) => {
      const angle = step / segs * Math.PI / 2
      const [back, ahead] = [r * (1 - Math.sin(angle)), r * (1 - Math.cos(angle))]
      return [r3(vx + ax * back + bx * ahead), r3(vy + ay * back + by * ahead)]
    })
  })
}

export function outlineProbe(outline = {}) {
  const { x = 0, y = 0, w = 50, h = 40 } = outline
  if (!isShapedOutline(outline)) return (px, py) => Math.min(px - x, x + w - px, y + h - py, py - y)
  return ringProbe(outlinePolygon(outline))
}

export function ringProbe(ring) {
  const count = ring.length
  const [startX, startY, endY, deltaX, deltaY, lengths] = Array.from({ length: 6 }, () => new Float64Array(count))
  ring.forEach(([bx, by], index) => {
    const [ax, ay] = ring[(index + count - 1) % count]
    startX[index] = ax
    startY[index] = ay
    endY[index] = by
    deltaX[index] = bx - ax
    deltaY[index] = by - ay
    lengths[index] = deltaX[index] * deltaX[index] + deltaY[index] * deltaY[index]
  })
  return (px, py) => {
    let inside = false
    let nearest = Infinity
    for (let i = 0; i < count; i++) {
      const ax = startX[i], ay = startY[i], dx = deltaX[i], dy = deltaY[i], length = lengths[i]
      const along = length ? ((px - ax) * dx + (py - ay) * dy) / length : 0
      const t = along > 0 ? along < 1 ? along : 1 : 0
      const awayX = ax + t * dx - px, awayY = ay + t * dy - py
      const distance = awayX * awayX + awayY * awayY
      if (distance < nearest) nearest = distance
      if ((ay > py) !== (endY[i] > py) && px < dx * (py - ay) / dy + ax) inside = !inside
    }
    return inside ? Math.sqrt(nearest) : -Math.sqrt(nearest)
  }
}

export function triangulate(ring) {
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
  const area = ring.reduce((sum, a, i) => sum + a[0] * ring[(i + 1) % ring.length][1] - ring[(i + 1) % ring.length][0] * a[1], 0)
  const left = area > 0 ? [...ring] : [...ring].reverse()
  const triangles = []
  while (left.length > 3) {
    const ear = left.findIndex((b, i) => {
      const a = left[(i + left.length - 1) % left.length]
      const c = left[(i + 1) % left.length]
      if (cross(a, b, c) <= 1e-9) return false
      return !left.some(p => p !== a && p !== b && p !== c && cross(a, b, p) >= 0 && cross(b, c, p) >= 0 && cross(c, a, p) >= 0)
    })
    const at = ear < 0 ? 0 : ear
    if (ear >= 0) triangles.push([left[(at + left.length - 1) % left.length], left[at], left[(at + 1) % left.length]])
    left.splice(at, 1)
  }
  triangles.push(left)
  return triangles
}
