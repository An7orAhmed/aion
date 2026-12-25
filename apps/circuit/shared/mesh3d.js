export const BOARD_THICKNESS = 1.6
export const VERTEX_SIZE = 12

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = v => {
  const length = Math.hypot(...v) || 1
  return v.map(value => value / length)
}

export const rectRing = (cx, cy, w, h) => [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]]

export const stadiumRing = (cx, cy, w, h, steps = 8) => {
  const r = Math.min(w, h) / 2
  const [dx, dy] = [w / 2 - r, h / 2 - r]
  const wide = w >= h
  return [0, 1].flatMap(half => Array.from({ length: steps + 1 }, (_, step) => {
    const angle = (wide ? -Math.PI / 2 : 0) + half * Math.PI + step / steps * Math.PI
    const sign = half ? -1 : 1
    return [cx + sign * dx + r * Math.cos(angle), cy + sign * dy + r * Math.sin(angle)]
  }))
}

export function createBuilder(vertices, frame, id = -1) {
  const { origin, ax, ay, side } = frame
  const point = (x, y, z) => [origin[0] + x * ax[0] + y * ay[0], origin[1] + x * ax[1] + y * ay[1], side * (BOARD_THICKNESS / 2 + z)]
  const direction = ([x, y, z]) => [x * ax[0] + y * ay[0], x * ax[1] + y * ay[1], side * z]

  const vertex = (at, normal, [r, g, b, metal = 0, rough = 0.6]) => vertices.push(at[0], at[1], at[2], normal[0], normal[1], normal[2], r, g, b, metal, rough, id)

  const triangle = (a, b, c, material, normals) => {
    const flat = normals ? null : unit(cross(sub(b, a), sub(c, a)))
    vertex(a, normals?.[0] || flat, material)
    vertex(b, normals?.[1] || flat, material)
    vertex(c, normals?.[2] || flat, material)
  }

  const quad = (a, b, c, d, material, normals) => {
    triangle(a, b, c, material, normals && [normals[0], normals[1], normals[2]])
    triangle(a, c, d, material, normals && [normals[0], normals[2], normals[3]])
  }

  const loft = (layers, material, { caps = true } = {}) => {
    const rings = layers.map(({ ring, z }) => ring.map(([x, y]) => point(x, y, z)))
    const count = rings[0].length
    for (let level = 1; level < rings.length; level++) {
      for (let i = 0; i < count; i++) {
        const next = (i + 1) % count
        quad(rings[level - 1][i], rings[level - 1][next], rings[level][next], rings[level][i], material)
      }
    }
    if (!caps) return
    for (const ring of [rings[0], rings.at(-1)]) {
      for (let i = 2; i < count; i++) triangle(ring[0], ring[i - 1], ring[i], material)
    }
  }

  const block = (cx, cy, z, w, h, height, material, bevel = 0) => {
    const layers = [{ ring: rectRing(cx, cy, w, h), z }]
    if (bevel) layers.push({ ring: rectRing(cx, cy, w, h), z: z + height - bevel })
    layers.push({ ring: rectRing(cx, cy, w - bevel * 2, h - bevel * 2), z: z + height })
    loft(layers, material)
  }

  const revolve = (from, axis, profile, material, { segs = 24, soft = false, start = 0, sweep = Math.PI * 2 } = {}) => {
    const u = unit(cross(axis, Math.abs(axis[2]) > 0.9 ? [0, 1, 0] : [0, 0, 1]))
    const v = cross(axis, u)
    const slopes = profile.slice(1).map(([r, t], index) => unit([t - profile[index][1], profile[index][0] - r]))
    const slopeAt = (segment, end) => {
      const other = slopes[segment + (end ? 1 : -1)]
      return soft && other ? unit([slopes[segment][0] + other[0], slopes[segment][1] + other[1]]) : slopes[segment]
    }
    const spoke = angle => u.map((value, i) => value * Math.cos(angle) + v[i] * Math.sin(angle))
    const place = (ray, [r, t]) => point(...from.map((value, i) => value + axis[i] * t + ray[i] * r))
    const lean = (ray, [out, along]) => direction(ray.map((value, i) => value * out + axis[i] * along))
    for (let i = 0; i < segs; i++) {
      const a = spoke(start + i / segs * sweep)
      const b = spoke(start + (i + 1) / segs * sweep)
      for (let k = 0; k < slopes.length; k++) {
        const [low, high] = [slopeAt(k, false), slopeAt(k, true)]
        quad(place(a, profile[k]), place(b, profile[k]), place(b, profile[k + 1]), place(a, profile[k + 1]), material, [lean(a, low), lean(b, low), lean(b, high), lean(a, high)])
      }
    }
  }

  const post = (cx, cy, z, radius, height, material, bevel = 0, options) => revolve([cx, cy, 0], [0, 0, 1], bevel
    ? [[0, z], [radius, z], [radius, z + height - bevel], [radius - bevel, z + height], [0, z + height]]
    : [[0, z], [radius, z], [radius, z + height], [0, z + height]], material, options)

  const strip = (path, width, thick, material, y = 0) => {
    const normals = path.slice(1).map(([x, z], i) => unit([path[i][1] - z, x - path[i][0]]))
    const sections = path.map(([x, z], i) => {
      const [nx, nz] = unit([0, 1].map(k => (normals[i - 1] || normals[i])[k] + (normals[i] || normals[i - 1])[k]))
      const half = thick / 2
      return [[x + nx * half, y - width / 2, z + nz * half], [x + nx * half, y + width / 2, z + nz * half], [x - nx * half, y + width / 2, z - nz * half], [x - nx * half, y - width / 2, z - nz * half]].map(at => point(...at))
    })
    for (let i = 1; i < sections.length; i++) {
      for (let k = 0; k < 4; k++) quad(sections[i - 1][k], sections[i - 1][(k + 1) % 4], sections[i][(k + 1) % 4], sections[i][k], material)
    }
    quad(...sections[0], material)
    quad(...sections.at(-1), material)
  }

  const turn = (cx, cy, angle = 0) => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)]
    return createBuilder(vertices, {
      origin: point(cx, cy, 0).slice(0, 2),
      ax: [ax[0] * c + ay[0] * s, ax[1] * c + ay[1] * s],
      ay: [ay[0] * c - ax[0] * s, ay[1] * c - ax[1] * s],
      side
    }, id)
  }

  return { point, direction, vertex, triangle, quad, loft, block, revolve, post, strip, turn }
}
