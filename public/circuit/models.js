import { transform } from './core.js'

const cache = new Map()

export const modelOf = name => cache.get(name)

export async function loadModels(names) {
  const missing = [...new Set(names)].filter(name => /^[a-z0-9_-]+$/i.test(name) && !cache.has(name))
  await Promise.all(missing.map(async name => {
    const mesh = await fetch(`/circuit/models/${name}.json`).then(res => res.ok ? res.json() : null).catch(() => null)
    cache.set(name, mesh)
  }))
  return missing.length > 0
}

export function pushModel(out, mesh, part, toBoard, baseZ, side) {
  const origin = { rot: part.rot, side: part.side, x: 0, y: 0 }
  for (const { color, pos, norm, index } of mesh.groups) {
    for (const vertex of index) {
      const at = vertex * 3
      const [x, y] = toBoard(transform(part, pos[at] / 100, -pos[at + 1] / 100))
      const [nx, ny] = transform(origin, norm[at] / 100, -norm[at + 1] / 100)
      out.pos.push(x, y, baseZ + side * pos[at + 2] / 100)
      out.norm.push(nx, -ny, side * norm[at + 2] / 100)
      out.col.push(...color)
    }
  }
}
