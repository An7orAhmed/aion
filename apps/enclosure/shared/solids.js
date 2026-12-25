const MAX_STEP = 0.2
const EDGE_STEPS = 7

export const segments = radius => Math.min(128, Math.max(24, Math.ceil(Math.PI * radius / 1.2) * 4))

export function roundedRect(cx, cy, w, h, radius = 0) {
  const r = Math.max(0, Math.min(radius, w / 2 - 0.001, h / 2 - 0.001))
  const corners = [[cx + w / 2 - r, cy + h / 2 - r, 0], [cx - w / 2 + r, cy + h / 2 - r, 1], [cx - w / 2 + r, cy - h / 2 + r, 2], [cx + w / 2 - r, cy - h / 2 + r, 3]]
  if (r < 0.01) return [[cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2], [cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2]]
  const steps = segments(r) / 4
  return corners.flatMap(([x, y, quarter]) => Array.from({ length: steps + 1 }, (_, step) => {
    const angle = (quarter + step / steps) * Math.PI / 2
    return [x + r * Math.cos(angle), y + r * Math.sin(angle)]
  }))
}

export const regular = (count, radiusX, radiusY = radiusX, start = 0, [cx, cy] = [0, 0]) => Array.from({ length: count }, (_, i) => {
  const angle = start + i / count * Math.PI * 2
  return [cx + radiusX * Math.cos(angle), cy + radiusY * Math.sin(angle)]
})

export function edgeSteps(size, style = 'round') {
  if (size <= 0) return [[0, 0]]
  if (style === 'chamfer') return [[0, size], [size, 0]]
  return Array.from({ length: EDGE_STEPS + 1 }, (_, step) => {
    const angle = step / EDGE_STEPS * Math.PI / 2
    return [size * (1 - Math.cos(angle)), size * (1 - Math.sin(angle))]
  })
}

const isConvexRing = ring => ring.every((b, i) => {
  const a = ring[(i + ring.length - 1) % ring.length]
  const c = ring[(i + 1) % ring.length]
  return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) > -1e-6
})

const isBulging = levels => {
  let slope = Infinity
  for (let i = 1; i < levels.length; i++) {
    const next = (levels[i].d - levels[i - 1].d) / Math.max(1e-9, levels[i].z - levels[i - 1].z)
    if (next > slope + 1e-6) return false
    slope = next
  }
  return true
}

const splitSteps = levels => levels.flatMap((level, i) => {
  const before = levels[i - 1]
  if (!before) return [level]
  const count = Math.min(60, Math.max(1, Math.ceil(Math.abs(level.d - before.d) / MAX_STEP)))
  return Array.from({ length: count }, (_, step) => {
    const t = (step + 1) / count
    return { z: before.z + (level.z - before.z) * t, d: before.d + (level.d - before.d) * t }
  })
})

const MEMO_AGE = 8

export const createCache = () => ({ entries: new Map(), tick: 0 })

const handlesIn = (value, depth = 0) => {
  if (!value || typeof value !== 'object' || depth > 3 || ArrayBuffer.isView(value)) return []
  if (typeof value.delete === 'function' && !(value instanceof Map)) return [value]
  return Object.values(value).flatMap(entry => handlesIn(entry, depth + 1))
}

function sweep({ entries, tick }) {
  const old = [...entries].filter(([, entry]) => tick - entry.tick > entry.age)
  if (!old.length) return
  for (const [key] of old) entries.delete(key)
  const alive = new Set([...entries.values()].flatMap(entry => entry.handles))
  for (const handle of new Set(old.flatMap(([, entry]) => entry.handles))) if (!alive.has(handle)) handle.delete()
}

export function createKit(wasm, cache = null) {
  const { Manifold, CrossSection } = wasm
  const made = new Set()
  if (cache) cache.tick++
  const keep = thing => {
    made.add(thing)
    return thing
  }
  const memo = (key, make, age = MEMO_AGE) => {
    if (!cache) return make()
    let entry = cache.entries.get(key)
    if (!entry) {
      const value = make()
      entry = { value, age, handles: handlesIn(value) }
      for (const handle of entry.handles) made.delete(handle)
      cache.entries.set(key, entry)
    }
    entry.tick = cache.tick
    return entry.value
  }

  const section = rings => keep(CrossSection.evenOdd(rings))
  const grow = (shape, amount, join = 'Miter') => Math.abs(amount) < 1e-6 ? shape : keep(shape.offset(amount, join, 4, segments(Math.abs(amount))))
  const extrude = (shape, low, high) => keep(keep(shape.extrude(high - low)).translate(0, 0, low))
  const union = list => list.length === 1 ? list[0] : keep(Manifold.union(list))
  const empty = () => keep(Manifold.union([]))

  const stack = (shape, wanted) => {
    const levels = wanted.filter((level, i) => !i || level.z - wanted[i - 1].z > 1e-6)
    const rings = shape.toPolygons()
    if (!rings.length) return empty()
    if (levels.every(level => Math.abs(level.d) < 1e-6)) return extrude(shape, levels[0].z, levels.at(-1).z)
    if (rings.length === 1 && isConvexRing(rings[0])) {
      const slices = levels.map(({ z, d }) => (grow(shape, d).toPolygons()[0] || []).map(([x, y]) => [x, y, z]))
      if (isBulging(levels)) return keep(Manifold.hull(slices.flat()))
      return union(slices.slice(1).map((slice, i) => keep(Manifold.hull([...slices[i], ...slice]))))
    }
    const steps = splitSteps(levels)
    return union(steps.slice(1).map((level, i) => extrude(grow(shape, (level.d + steps[i].d) / 2), steps[i].z, level.z)))
  }

  const box = ([x0, y0, z0], [x1, y1, z1]) => keep(keep(Manifold.cube([x1 - x0, y1 - y0, z1 - z0])).translate(x0, y0, z0))
  const rod = (x, y, low, high, radius, top = radius) => keep(keep(Manifold.cylinder(high - low, radius, top, segments(Math.max(radius, top)))).translate(x, y, low))

  return {
    Manifold, CrossSection, keep, memo, section, grow, extrude, union, empty, stack, box, rod,
    add: (a, b) => keep(a.add(b)),
    cut: (a, b) => keep(a.subtract(b)),
    both: (a, b) => keep(a.intersect(b)),
    place: (solid, matrix) => keep(solid.transform(matrix)),
    mark: solid => keep(solid.asOriginal()),
    free: () => {
      for (const thing of made) thing.delete()
      made.clear()
      if (cache) sweep(cache)
    }
  }
}

export const matrixOf = ([x, y, z], [ox, oy, oz]) => [...x, 0, ...y, 0, ...z, 0, ox, oy, oz, 1]

export function rotationAxes([ax, ay, az] = [0, 0, 0]) {
  const [a, b, c] = [ax, ay, az].map(angle => angle * Math.PI / 180)
  const spin = ([x, y, z]) => {
    ;[y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)]
    ;[x, z] = [x * Math.cos(b) + z * Math.sin(b), z * Math.cos(b) - x * Math.sin(b)]
    ;[x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)]
    return [x, y, z]
  }
  return [spin([1, 0, 0]), spin([0, 1, 0]), spin([0, 0, 1])]
}

export const applyMatrix = (m, [x, y, z]) => [0, 1, 2].map(k => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k])
