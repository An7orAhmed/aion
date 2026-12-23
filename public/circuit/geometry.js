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
