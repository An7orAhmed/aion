import { defOf, pinsOf, transform, padDimensions, round, boardPads } from './core.js'
import { trackCornerRadius, traceCanvasPath, outlinePolygon, triangulate } from './geometry.js'
import { loadModels, modelOf, pushModel } from './models.js'
import { computeAllPours } from './pour.js'

const MASKS = {
  green: { label: 'Green', bg: '#135933', cu: '#21824c', silk: '#f1f5f2', dot: '#1c7c48' },
  black: { label: 'Black', bg: '#16191e', cu: '#2c323b', silk: '#edf0f4', dot: '#232830' },
  blue: { label: 'Blue', bg: '#123e75', cu: '#1f61b0', silk: '#eef4fb', dot: '#1d5fb0' },
  red: { label: 'Red', bg: '#8a1920', cu: '#ba2831', silk: '#faf2f2', dot: '#b6242d' },
  white: { label: 'White', bg: '#e6e8ec', cu: '#ced3da', silk: '#1c2026', dot: '#e6e8ec' },
  purple: { label: 'Purple', bg: '#3e1e66', cu: '#603299', silk: '#f4f0fa', dot: '#5c2f96' }
}

const BOARD_THICKNESS = 1.6

function drawBoardFace(design, side, mask, allPours) {
  const ox = Number.isFinite(design.outline?.x) ? design.outline.x : 0
  const oy = Number.isFinite(design.outline?.y) ? design.outline.y : 0
  const ow = Math.max(10, design.outline?.w || 50)
  const oh = Math.max(10, design.outline?.h || 40)
  const maxDim = Math.max(ow, oh)
  const pxPerMm = Math.min(32, Math.max(10, Math.floor(1536 / maxDim)))
  const w = Math.max(256, Math.round(ow * pxPerMm))
  const h = Math.max(256, Math.round(oh * pxPerMm))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  const layer = side === 'B' ? 'B.Cu' : 'F.Cu'

  ctx.fillStyle = mask.bg
  ctx.fillRect(0, 0, w, h)

  ctx.save()
  ctx.scale(pxPerMm, pxPerMm)
  ctx.translate(-ox, -oy)

  const pours = allPours.filter(p => p.pour.layer === layer)
  for (const p of pours) {
    if (!p.rings.length) continue
    ctx.fillStyle = mask.cu
    ctx.beginPath()
    for (const ring of p.rings) {
      if (ring.length < 3) continue
      ctx.moveTo(ring[0][0], ring[0][1])
      for (let i = 1; i < ring.length; i++) ctx.lineTo(ring[i][0], ring[i][1])
      ctx.closePath()
    }
    ctx.fill('evenodd')
    ctx.strokeStyle = 'rgba(255,255,255,0.08)'
    ctx.lineWidth = 0.08
    ctx.stroke()
  }

  ctx.strokeStyle = mask.cu
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const track of design.tracks || []) {
    if (track.layer !== layer || !track.points?.length) continue
    ctx.lineWidth = Math.max(0.12, track.width || 0.25)
    traceCanvasPath(ctx, track.points, trackCornerRadius(track))
    ctx.stroke()
  }

  for (const part of design.parts || []) {
    const partSide = part.side === 'B' ? 'B' : 'F'
    const pads = pinsOf(design, part)
    for (const pad of pads) {
      if (!pad.drill && partSide !== side) continue
      const [rw, rh] = padDimensions(part, pad)
      ctx.fillStyle = '#0e1712'
      ctx.beginPath()
      const mr = pad.shape === 'rect' ? 0.08 : Math.min(rw + 0.16, rh + 0.16) / 2
      ctx.roundRect(pad.x - (rw + 0.16) / 2, pad.y - (rh + 0.16) / 2, rw + 0.16, rh + 0.16, mr)
      ctx.fill()
      ctx.fillStyle = '#e0bd62'
      ctx.beginPath()
      if (pad.shape === 'rect') {
        ctx.roundRect(pad.x - rw / 2, pad.y - rh / 2, rw, rh, Math.min(rw, rh) * 0.12)
      } else {
        const r = Math.min(rw, rh) / 2
        ctx.roundRect(pad.x - rw / 2, pad.y - rh / 2, rw, rh, r)
      }
      ctx.fill()
      if (pad.drill) {
        ctx.fillStyle = '#0c0e11'
        ctx.beginPath()
        const [slotW, slotH] = pad.slot || [pad.drill, pad.drill]
        const [holeW, holeH] = pad.rw === pad.w ? [slotW, slotH] : [slotH, slotW]
        ctx.roundRect(pad.x - holeW / 2, pad.y - holeH / 2, holeW, holeH, pad.drill / 2)
        ctx.fill()
      }
    }
  }

  for (const via of design.vias || []) {
    ctx.fillStyle = '#d9b55b'
    ctx.beginPath()
    ctx.arc(via.x, via.y, (via.size || 0.7) / 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#0c0e11'
    ctx.beginPath()
    ctx.arc(via.x, via.y, (via.drill || 0.35) / 2, 0, Math.PI * 2)
    ctx.fill()
  }

  ctx.strokeStyle = mask.silk
  ctx.fillStyle = mask.silk
  ctx.lineWidth = 0.16
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const part of design.parts || []) {
    const partSide = part.side === 'B' ? 'B' : 'F'
    if (partSide !== side) continue
    const def = defOf(design, part)
    for (const s of def?.draw || []) {
      ctx.beginPath()
      if (s.t === 'line' && s.pts?.length) {
        s.pts.map(p => transform(part, p[0], p[1])).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
        ctx.stroke()
      } else if (s.t === 'rect') {
        const c = [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]].map(p => transform(part, p[0], p[1]))
        ctx.moveTo(c[0][0], c[0][1])
        for (let i = 1; i < 4; i++) ctx.lineTo(c[i][0], c[i][1])
        ctx.closePath()
        ctx.stroke()
      } else if (s.t === 'circle') {
        const [cx, cy] = transform(part, s.x, s.y)
        ctx.arc(cx, cy, s.r, 0, Math.PI * 2)
        ctx.stroke()
      } else if (s.t === 'arc' && s.pts?.length === 3) {
        const [a, b, c] = s.pts.map(p => transform(part, p[0], p[1]))
        ctx.moveTo(a[0], a[1])
        ctx.quadraticCurveTo(b[0], b[1], c[0], c[1])
        ctx.stroke()
      }
    }
    const rx = part.refPos ? part.refPos[0] : part.x
    const ry = part.refPos ? part.refPos[1] : part.y - 2.2
    ctx.font = '600 1.05px ui-monospace, monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(part.ref, rx, ry)
  }

  for (const note of design.texts || []) {
    if (side !== 'F') continue
    ctx.font = `600 ${note.size || 1.2}px ui-monospace, monospace`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(note.text || '', note.x, note.y)
  }

  ctx.restore()
  return canvas
}

function pushBox(out, cx, cy, cz, sx, sy, sz, color) {
  const hx = sx / 2, hy = sy / 2, hz = sz / 2
  const x0 = cx - hx, x1 = cx + hx, y0 = cy - hy, y1 = cy + hy, z0 = cz - hz, z1 = cz + hz
  const faces = [
    [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1]],
    [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1]],
    [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0]],
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0]],
    [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0]],
    [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0]]
  ]
  const [r, g, b] = color
  for (const [a, c, d, e, n] of faces) {
    for (const v of [a, c, d, a, d, e]) {
      out.pos.push(v[0], v[1], v[2])
      out.norm.push(n[0], n[1], n[2])
      out.col.push(r, g, b)
    }
  }
}

function pushCylinder(out, cx, cy, z0, z1, radius, color, segs = 16) {
  const [r, g, b] = color
  const pushV = (x, y, z, nx, ny, nz) => {
    out.pos.push(x, y, z)
    out.norm.push(nx, ny, nz)
    out.col.push(r, g, b)
  }
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2
    const a1 = ((i + 1) / segs) * Math.PI * 2
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1)
    const x0 = cx + c0 * radius, y0 = cy + s0 * radius
    const x1 = cx + c1 * radius, y1 = cy + s1 * radius
    pushV(x0, y0, z0, c0, s0, 0); pushV(x1, y1, z0, c1, s1, 0); pushV(x1, y1, z1, c1, s1, 0)
    pushV(x0, y0, z0, c0, s0, 0); pushV(x1, y1, z1, c1, s1, 0); pushV(x0, y0, z1, c0, s0, 0)
    pushV(cx, cy, z1, 0, 0, 1); pushV(x0, y0, z1, 0, 0, 1); pushV(x1, y1, z1, 0, 0, 1)
    pushV(cx, cy, z0, 0, 0, -1); pushV(x1, y1, z0, 0, 0, -1); pushV(x0, y0, z0, 0, 0, -1)
  }
}

function partBounds(design, part) {
  const def = defOf(design, part)
  const xs = [], ys = []
  const add = (x, y) => { if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y) } }
  for (const s of def?.draw || []) {
    if (s.pts) for (const p of s.pts) { const [x, y] = transform(part, p[0], p[1]); add(x, y) }
    else if (s.t === 'circle') { const [x, y] = transform(part, s.x, s.y); add(x - s.r, y - s.r); add(x + s.r, y + s.r) }
    else if (s.t === 'rect') {
      for (const p of [[s.x, s.y], [s.x + s.w, s.y], [s.x + s.w, s.y + s.h], [s.x, s.y + s.h]]) {
        const [x, y] = transform(part, p[0], p[1]); add(x, y)
      }
    }
  }
  const pads = pinsOf(design, part)
  for (const p of pads) {
    const [rw, rh] = padDimensions(part, p)
    add(p.x - rw / 2, p.y - rh / 2); add(p.x + rw / 2, p.y + rh / 2)
  }
  if (!xs.length) return { cx: part.x, cy: part.y, w: 2, h: 2, pads }
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys)
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: Math.max(0.8, maxX - minX), h: Math.max(0.8, maxY - minY), pads }
}

function buildComponentMeshes(design, ox, oy, ow, oh) {
  const out = { pos: [], norm: [], col: [] }
  const midX = ox + ow / 2
  const midY = oy + oh / 2
  const to3X = x => x - midX
  const to3Y = y => -(y - midY)

  for (const part of design.parts || []) {
    const side = part.side === 'B' ? -1 : 1
    const baseZ = side * (BOARD_THICKNESS / 2)
    const { cx, cy, w, h, pads } = partBounds(design, part)
    const x = to3X(cx), y = to3Y(cy)
    const fp = String(part.footprint || '').toLowerCase()
    const val = String(part.value || '').toLowerCase()
    const ref = String(part.ref || '').toUpperCase()
    const def = defOf(design, part)
    const mesh = def?.model && modelOf(def.model)
    if (mesh) {
      pushModel(out, mesh, part, ([px, py]) => [to3X(px), to3Y(py)], baseZ, side)
      continue
    }
    const isTH = pads.some(p => p.drill)
    const isCircle = (def?.draw || []).some(s => s.t === 'circle' && s.r >= 1.8)

    const box = (bx, by, height, sx, sy, color, zOff = 0) =>
      pushBox(out, bx, by, baseZ + side * (zOff + height / 2), sx, sy, height, color)
    const cyl = (bx, by, zOff, height, radius, color) => {
      const za = baseZ + side * zOff
      const zb = baseZ + side * (zOff + height)
      pushCylinder(out, bx, by, Math.min(za, zb), Math.max(za, zb), radius, color)
    }

    if (/esp|wroom|module|rfm|nrf/.test(fp) || /esp-?12|esp32|esp8266/.test(val)) {
      box(x, y, 0.8, w * 0.96, h * 0.96, [0.1, 0.14, 0.24])
      box(x, y, 2.2, w * 0.78, h * 0.68, [0.76, 0.78, 0.81], 0.8)
    } else if (/to-?220|to220/.test(fp)) {
      const horiz = w >= h
      box(x, y, 8.5, horiz ? w * 0.9 : Math.min(4.2, w), horiz ? Math.min(4.2, h) : h * 0.9, [0.14, 0.15, 0.17], 2.0)
      box(x, y + (horiz ? 1.6 : 0), 12.5, horiz ? w * 0.9 : 1.1, horiz ? 1.1 : h * 0.9, [0.75, 0.78, 0.82], 2.0)
      for (const p of pads) box(to3X(p.x), to3Y(p.y), 2.2, 0.65, 0.65, [0.78, 0.8, 0.84])
    } else if (/terminal|screw|mkds|kf301|kf128/.test(fp) || (/^J|^CN|^P/.test(ref) && /ac|mains|out|in|screw|term/.test(val))) {
      box(x, y, 8.2, w * 0.96, h * 0.96, [0.1, 0.42, 0.72])
      for (const p of pads) cyl(to3X(p.x), to3Y(p.y), 8.2, 0.5, Math.min(1.1, Math.min(w, h) * 0.22), [0.8, 0.82, 0.85])
    } else if (/header|pinheader|socket|pin_array/.test(fp) || (/^J|^P|^H/.test(ref) && isTH)) {
      box(x, y, 2.5, w * 0.94, h * 0.94, [0.13, 0.14, 0.16])
      for (const p of pads) box(to3X(p.x), to3Y(p.y), 6.2, 0.64, 0.64, [0.85, 0.72, 0.28], 2.5)
    } else if (isCircle || /cp_|radial|elec/.test(fp) || (ref.startsWith('C') && isTH && Math.min(w, h) >= 3.5)) {
      const r = Math.min(w, h) * 0.48
      const ch = Math.min(11, Math.max(5, r * 2.1))
      cyl(x, y, 0, ch, r, [0.11, 0.17, 0.3])
      cyl(x, y, ch, 0.25, r * 0.88, [0.78, 0.8, 0.84])
    } else if (/^F\d/.test(ref) || /fuse/.test(fp) || /fuse/.test(val)) {
      box(x, y, 4.2, w * 0.9, h * 0.85, [0.74, 0.36, 0.16])
    } else if (/led/.test(fp) || /led/.test(val)) {
      box(x, y, 0.9, w * 0.78, h * 0.78, [0.92, 0.92, 0.94])
      const col = /red/.test(val) ? [0.9, 0.2, 0.2] : /blue/.test(val) ? [0.2, 0.5, 0.95] : /green/.test(val) ? [0.2, 0.85, 0.35] : [0.95, 0.72, 0.18]
      cyl(x, y, 0.9, 0.6, Math.min(w, h) * 0.28, col)
    } else if (!isTH && pads.length === 2 && /^(R|C|L|D|FB)/.test(ref)) {
      const horiz = w >= h
      const bodyCol = ref.startsWith('C') ? [0.68, 0.52, 0.32] : ref.startsWith('L') ? [0.28, 0.3, 0.34] : [0.14, 0.15, 0.17]
      const bh = Math.min(1.3, Math.max(0.45, Math.min(w, h) * 0.6))
      box(x, y, bh, horiz ? w * 0.58 : w * 0.85, horiz ? h * 0.85 : h * 0.58, bodyCol)
      for (const p of pads) {
        const [rw, rh] = padDimensions(part, p)
        box(to3X(p.x), to3Y(p.y), bh * 1.02, rw * 0.82, rh * 0.82, [0.78, 0.8, 0.84])
      }
    } else if (ref.startsWith('U') || ref.startsWith('Q') || /soic|sop|qfp|qfn|dip|sot|optocoupler|moc|pc817/.test(fp)) {
      const bh = isTH ? 3.4 : Math.min(2.2, Math.max(1.0, Math.min(w, h) * 0.32))
      const zOff = isTH ? 0.5 : 0.15
      box(x, y, bh, w * 0.72, h * 0.72, [0.13, 0.14, 0.16], zOff)
      for (const p of pads) {
        const [rw, rh] = padDimensions(part, p)
        box(to3X(p.x), to3Y(p.y), zOff + bh * 0.45, Math.min(rw, 0.9), Math.min(rh, 0.9), [0.78, 0.8, 0.84])
      }
    } else {
      const bh = isTH ? 3.2 : 1.2
      box(x, y, bh, w * 0.78, h * 0.78, [0.22, 0.24, 0.28])
    }
  }
  return out
}

function buildBoardEdges(ring, midX, midY) {
  const out = { pos: [], norm: [], col: [] }
  const hz = BOARD_THICKNESS / 2
  ring.forEach((start, index) => {
    const end = ring[(index + 1) % ring.length]
    const [ax, ay, bx, by] = [start[0] - midX, midY - start[1], end[0] - midX, midY - end[1]]
    const length = Math.hypot(bx - ax, by - ay) || 1
    const normal = [(ay - by) / length, (bx - ax) / length, 0]
    for (const v of [[ax, ay, -hz], [bx, by, -hz], [bx, by, hz], [ax, ay, -hz], [bx, by, hz], [ax, ay, hz]]) {
      out.pos.push(...v)
      out.norm.push(...normal)
      out.col.push(0.62, 0.56, 0.38)
    }
  })
  return out
}

const mat4 = {
  perspective(fov, aspect, near, far) {
    const f = 1 / Math.tan(fov / 2)
    const nf = 1 / (near - far)
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0])
  },
  lookAt(eye, target, up) {
    const z0 = eye[0] - target[0], z1 = eye[1] - target[1], z2 = eye[2] - target[2]
    let len = Math.hypot(z0, z1, z2) || 1
    const zx = z0 / len, zy = z1 / len, zz = z2 / len
    const x0 = up[1] * zz - up[2] * zy, x1 = up[2] * zx - up[0] * zz, x2 = up[0] * zy - up[1] * zx
    len = Math.hypot(x0, x1, x2) || 1
    const xx = x0 / len, xy = x1 / len, xz = x2 / len
    const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx
    return new Float32Array([
      xx, yx, zx, 0,
      xy, yy, zy, 0,
      xz, yz, zz, 0,
      -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
      -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
      -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
      1
    ])
  },
  mul(a, b) {
    const out = new Float32Array(16)
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        out[j * 4 + i] = a[i] * b[j * 4] + a[i + 4] * b[j * 4 + 1] + a[i + 8] * b[j * 4 + 2] + a[i + 12] * b[j * 4 + 3]
      }
    }
    return out
  }
}

function compileProgram(gl, vsSrc, fsSrc) {
  const compile = (type, src) => {
    const s = gl.createShader(type)
    gl.shaderSource(s, src)
    gl.compileShader(s)
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s))
    return s
  }
  const p = gl.createProgram()
  gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc))
  gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc))
  gl.linkProgram(p)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p))
  return p
}

export function createPcb3DView(host) {
  const state = {
    design: null,
    maskKey: localStorage.getItem('pcb-3d-mask') || 'green',
    showParts: true,
    yaw: -0.62,
    pitch: 0.72,
    dist: 95,
    panX: 0,
    panY: 0
  }
  if (!MASKS[state.maskKey]) state.maskKey = 'green'

  host.innerHTML = `<div class="cv-pane cv-3d-pane">
    <div class="cv-bar">
      <span class="chip on">3D</span>
      <button class="btn sm" data-cam="iso">Iso</button>
      <button class="btn sm" data-cam="top">Top</button>
      <button class="btn sm" data-cam="bottom">Bottom</button>
      <button class="btn sm" data-cam="side">Side</button>
      <span class="cv-sep"></span>
      <button class="btn sm primary" data-toggle="parts">Components</button>
      <span class="cv-sep"></span>
      <div class="cv-3d-masks" title="Solder mask color">${Object.entries(MASKS).map(([k, m]) => `<button type="button" class="cv-3d-dot ${k === state.maskKey ? 'on' : ''}" data-mask="${k}" title="${m.label}" style="background:${m.dot}"></button>`).join('')}</div>
      <span style="flex:1"></span>
      <span class="mono small muted" data-3d-info></span>
    </div>
    <div class="cv-3d-stage"><canvas class="cv-3d-canvas"></canvas></div>
    <div class="cv-foot"><span class="small muted">Left-drag: Orbit · Right/Shift-drag: Pan · Wheel: Zoom</span><span style="flex:1"></span><span class="mono small muted" data-3d-angle></span></div>
  </div>`

  const canvas = host.querySelector('.cv-3d-canvas')
  const stage = host.querySelector('.cv-3d-stage')
  const infoEl = host.querySelector('[data-3d-info]')
  const angleEl = host.querySelector('[data-3d-angle]')
  const gl = canvas.getContext('webgl', { antialias: true, alpha: false })

  let texProg = null, colProg = null
  let texLoc = null, colLoc = null
  let topTex = null, botTex = null
  let topBuf = null, botBuf = null, edgeBuf = null, partBuf = null
  let edgeCount = 0, partCount = 0, faceCount = 0
  let fallbackTop = null
  let cachedPours = []
  let rafId = 0

  if (gl) {
    texProg = compileProgram(gl, `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      attribute vec2 aUv;
      uniform mat4 uMvp;
      varying vec3 vNorm;
      varying vec2 vUv;
      void main() {
        vNorm = aNorm;
        vUv = aUv;
        gl_Position = uMvp * vec4(aPos, 1.0);
      }
    `, `
      precision mediump float;
      uniform sampler2D uTex;
      varying vec3 vNorm;
      varying vec2 vUv;
      void main() {
        vec3 n = normalize(vNorm);
        vec3 l1 = normalize(vec3(0.45, 0.55, 0.85));
        vec3 l2 = normalize(vec3(-0.5, -0.4, -0.75));
        float d1 = max(dot(n, l1), 0.0);
        float d2 = max(dot(n, l2), 0.0) * 0.55;
        float amb = 0.42;
        vec4 tex = texture2D(uTex, vUv);
        gl_FragColor = vec4(tex.rgb * min(1.15, amb + d1 * 0.68 + d2), 1.0);
      }
    `)
    colProg = compileProgram(gl, `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      attribute vec3 aCol;
      uniform mat4 uMvp;
      varying vec3 vNorm;
      varying vec3 vCol;
      void main() {
        vNorm = aNorm;
        vCol = aCol;
        gl_Position = uMvp * vec4(aPos, 1.0);
      }
    `, `
      precision mediump float;
      varying vec3 vNorm;
      varying vec3 vCol;
      void main() {
        vec3 n = normalize(vNorm);
        vec3 l1 = normalize(vec3(0.45, 0.55, 0.85));
        vec3 l2 = normalize(vec3(-0.5, -0.4, -0.75));
        float d1 = max(dot(n, l1), 0.0);
        float d2 = max(dot(n, l2), 0.0) * 0.45;
        float amb = 0.36;
        gl_FragColor = vec4(vCol * min(1.2, amb + d1 * 0.72 + d2), 1.0);
      }
    `)
    texLoc = {
      mvp: gl.getUniformLocation(texProg, 'uMvp'),
      tex: gl.getUniformLocation(texProg, 'uTex'),
      pos: gl.getAttribLocation(texProg, 'aPos'),
      norm: gl.getAttribLocation(texProg, 'aNorm'),
      uv: gl.getAttribLocation(texProg, 'aUv')
    }
    colLoc = {
      mvp: gl.getUniformLocation(colProg, 'uMvp'),
      pos: gl.getAttribLocation(colProg, 'aPos'),
      norm: gl.getAttribLocation(colProg, 'aNorm'),
      col: gl.getAttribLocation(colProg, 'aCol')
    }
  }

  const makeBuf = arr => {
    const b = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, b)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), gl.STATIC_DRAW)
    return b
  }

  const uploadTex = (tex, img) => {
    if (!tex) tex = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img)
    return tex
  }

  const rebuildTextures = () => {
    if (!state.design) return
    const d = state.design
    const mask = MASKS[state.maskKey] || MASKS.green
    const topImg = drawBoardFace(d, 'F', mask, cachedPours)
    const botImg = drawBoardFace(d, 'B', mask, cachedPours)
    fallbackTop = topImg
    if (!gl) return draw()
    topTex = uploadTex(topTex, topImg)
    botTex = uploadTex(botTex, botImg)
    draw()
  }

  const rebuildGeometry = () => {
    if (!state.design) return
    const d = state.design
    const ow = Math.max(10, d.outline?.w || 50)
    const oh = Math.max(10, d.outline?.h || 40)
    const ox = Number.isFinite(d.outline?.x) ? d.outline.x : 0
    const oy = Number.isFinite(d.outline?.y) ? d.outline.y : 0
    infoEl.textContent = `${round(ow)}×${round(oh)}×${BOARD_THICKNESS}mm · ${(d.parts || []).length} parts`

    cachedPours = computeAllPours(d, boardPads(d), { step: 0.25 })
    const mask = MASKS[state.maskKey] || MASKS.green
    const topImg = drawBoardFace(d, 'F', mask, cachedPours)
    const botImg = drawBoardFace(d, 'B', mask, cachedPours)
    fallbackTop = topImg

    if (!gl) return draw()

    topTex = uploadTex(topTex, topImg)
    botTex = uploadTex(botTex, botImg)

    const ring = outlinePolygon({ ...d.outline, x: ox, y: oy, w: ow, h: oh })
    const faces = triangulate(ring).flat()
    const face = z => faces.flatMap(([px, py]) => [px - ox - ow / 2, oy + oh / 2 - py, z * BOARD_THICKNESS / 2, 0, 0, z, (px - ox) / ow, (py - oy) / oh])
    faceCount = faces.length
    const topData = face(1)
    const botData = face(-1)
    if (topBuf) gl.deleteBuffer(topBuf)
    if (botBuf) gl.deleteBuffer(botBuf)
    topBuf = makeBuf(topData)
    botBuf = makeBuf(botData)

    const packColor = mesh => {
      const n = mesh.pos.length / 3
      const interleaved = new Float32Array(n * 9)
      for (let i = 0; i < n; i++) {
        interleaved[i * 9] = mesh.pos[i * 3]
        interleaved[i * 9 + 1] = mesh.pos[i * 3 + 1]
        interleaved[i * 9 + 2] = mesh.pos[i * 3 + 2]
        interleaved[i * 9 + 3] = mesh.norm[i * 3]
        interleaved[i * 9 + 4] = mesh.norm[i * 3 + 1]
        interleaved[i * 9 + 5] = mesh.norm[i * 3 + 2]
        interleaved[i * 9 + 6] = mesh.col[i * 3]
        interleaved[i * 9 + 7] = mesh.col[i * 3 + 1]
        interleaved[i * 9 + 8] = mesh.col[i * 3 + 2]
      }
      return { buf: makeBuf(interleaved), count: n }
    }

    if (edgeBuf) gl.deleteBuffer(edgeBuf)
    const edges = packColor(buildBoardEdges(ring, ox + ow / 2, oy + oh / 2))
    edgeBuf = edges.buf
    edgeCount = edges.count

    if (partBuf) gl.deleteBuffer(partBuf)
    const parts = packColor(buildComponentMeshes(d, ox, oy, ow, oh))
    partBuf = parts.buf
    partCount = parts.count
    draw()
  }

  const resize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const rect = stage.getBoundingClientRect()
    const w = Math.max(1, Math.floor(rect.width * dpr))
    const h = Math.max(1, Math.floor(rect.height * dpr))
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    draw()
  }

  const draw = () => {
    if (!state.design) return
    angleEl.textContent = `Yaw ${Math.round((state.yaw * 180) / Math.PI)}° · Pitch ${Math.round((state.pitch * 180) / Math.PI)}°`
    if (!gl) {
      const ctx = canvas.getContext('2d')
      if (!ctx || !fallbackTop) return
      ctx.fillStyle = '#11161d'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const scale = Math.min((canvas.width * 0.85) / fallbackTop.width, (canvas.height * 0.85) / fallbackTop.height)
      const dw = fallbackTop.width * scale, dh = fallbackTop.height * scale
      ctx.drawImage(fallbackTop, (canvas.width - dw) / 2, (canvas.height - dh) / 2, dw, dh)
      return
    }
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.clearColor(0.075, 0.095, 0.125, 1)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.disable(gl.CULL_FACE)

    const cp = Math.cos(state.pitch), sp = Math.sin(state.pitch)
    const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw)
    const eye = [
      state.panX + state.dist * cp * sy,
      state.panY - state.dist * cp * cy,
      state.dist * sp
    ]
    const up = Math.abs(sp) > 0.99 ? [-sy, cy, 0] : [0, 0, 1]
    const proj = mat4.perspective(0.72, canvas.width / Math.max(1, canvas.height), 0.5, 1200)
    const viewM = mat4.lookAt(eye, [state.panX, state.panY, 0], up)
    const mvp = mat4.mul(proj, viewM)

    const drawTextured = (buf, tex) => {
      gl.useProgram(texProg)
      gl.uniformMatrix4fv(texLoc.mvp, false, mvp)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1i(texLoc.tex, 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      const stride = 8 * 4
      gl.enableVertexAttribArray(texLoc.pos); gl.vertexAttribPointer(texLoc.pos, 3, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(texLoc.norm); gl.vertexAttribPointer(texLoc.norm, 3, gl.FLOAT, false, stride, 12)
      gl.enableVertexAttribArray(texLoc.uv); gl.vertexAttribPointer(texLoc.uv, 2, gl.FLOAT, false, stride, 24)
      gl.drawArrays(gl.TRIANGLES, 0, faceCount)
    }

    const drawColored = (buf, count) => {
      if (!buf || !count) return
      gl.useProgram(colProg)
      gl.uniformMatrix4fv(colLoc.mvp, false, mvp)
      gl.bindBuffer(gl.ARRAY_BUFFER, buf)
      const stride = 9 * 4
      gl.enableVertexAttribArray(colLoc.pos); gl.vertexAttribPointer(colLoc.pos, 3, gl.FLOAT, false, stride, 0)
      gl.enableVertexAttribArray(colLoc.norm); gl.vertexAttribPointer(colLoc.norm, 3, gl.FLOAT, false, stride, 12)
      gl.enableVertexAttribArray(colLoc.col); gl.vertexAttribPointer(colLoc.col, 3, gl.FLOAT, false, stride, 24)
      gl.drawArrays(gl.TRIANGLES, 0, count)
    }

    if (topBuf && topTex) drawTextured(topBuf, topTex)
    if (botBuf && botTex) drawTextured(botBuf, botTex)
    drawColored(edgeBuf, edgeCount)
    if (state.showParts) drawColored(partBuf, partCount)
  }

  const fitCamera = (preset = 'iso') => {
    const ow = state.design?.outline?.w || 50
    const oh = state.design?.outline?.h || 40
    state.dist = Math.max(ow, oh) * 1.45
    state.panX = 0
    state.panY = 0
    if (preset === 'top') { state.yaw = 0; state.pitch = 1.54 }
    else if (preset === 'bottom') { state.yaw = Math.PI; state.pitch = -1.54 }
    else if (preset === 'side') { state.yaw = 0; state.pitch = 0.14 }
    else { state.yaw = -0.58; state.pitch = 0.72 }
    draw()
  }

  const scheduleDraw = () => {
    if (rafId) return
    rafId = requestAnimationFrame(() => {
      rafId = 0
      draw()
    })
  }

  let drag = null
  canvas.addEventListener('pointerdown', e => {
    canvas.setPointerCapture(e.pointerId)
    drag = {
      pan: e.button === 2 || e.button === 1 || e.shiftKey,
      x: e.clientX, y: e.clientY,
      yaw: state.yaw, pitch: state.pitch, panX: state.panX, panY: state.panY
    }
  })
  canvas.addEventListener('pointermove', e => {
    if (!drag) return
    const dx = e.clientX - drag.x
    const dy = e.clientY - drag.y
    if (drag.pan) {
      const k = state.dist * 0.0018
      const cy = Math.cos(state.yaw), sy = Math.sin(state.yaw)
      state.panX = drag.panX - (dx * cy - dy * sy) * k
      state.panY = drag.panY + (dy * cy + dx * sy) * k
    } else {
      state.yaw = drag.yaw + dx * 0.008
      state.pitch = Math.max(-1.55, Math.min(1.55, drag.pitch + dy * 0.008))
    }
    scheduleDraw()
  })
  canvas.addEventListener('pointerup', () => { drag = null })
  canvas.addEventListener('contextmenu', e => e.preventDefault())
  canvas.addEventListener('wheel', e => {
    e.preventDefault()
    state.dist = Math.max(12, Math.min(500, state.dist * Math.exp(e.deltaY * 0.0014)))
    scheduleDraw()
  }, { passive: false })

  host.addEventListener('click', e => {
    const cam = e.target.closest('[data-cam]')
    if (cam) return fitCamera(cam.dataset.cam)
    const mask = e.target.closest('[data-mask]')
    if (mask) {
      state.maskKey = mask.dataset.mask
      localStorage.setItem('pcb-3d-mask', state.maskKey)
      host.querySelectorAll('[data-mask]').forEach(b => b.classList.toggle('on', b === mask))
      return rebuildTextures()
    }
    const tog = e.target.closest('[data-toggle="parts"]')
    if (tog) {
      state.showParts = !state.showParts
      tog.classList.toggle('primary', state.showParts)
      return draw()
    }
  })

  const ro = new ResizeObserver(resize)
  ro.observe(stage)

  let first = true
  return {
    update(design) {
      state.design = design
      if (first) {
        first = false
        fitCamera('iso')
      }
      rebuildGeometry()
      resize()
      loadModels((design.parts || []).map(part => defOf(design, part)?.model).filter(Boolean)).then(loaded => {
        if (loaded && state.design === design) rebuildGeometry()
      })
    },
    destroy() {
      if (rafId) cancelAnimationFrame(rafId)
      ro.disconnect()
    }
  }
}
