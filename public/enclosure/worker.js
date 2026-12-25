import loadWasm from '../vendor/manifold/manifold.js'
import { buildCase, inWorld } from './build.js'
import { checkCase } from './checks.js'
import { meshOf, readStl, rgbOf, shadeMesh } from './mesh.js'
import { ITEM_CODE } from './model.js'
import { applyMatrix } from './solids.js'

const engine = loadWasm().then(wasm => {
  wasm.setup()
  return wasm
})
const files = {}
let board = null

const boundsOf = vertices => {
  const [min, max] = [[Infinity, Infinity, Infinity], [-Infinity, -Infinity, -Infinity]]
  for (let i = 0; i < vertices.length; i += 12) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], vertices[i + k])
      max[k] = Math.max(max[k], vertices[i + k])
    }
  }
  return { min, max }
}

async function build({ id, doc, live }) {
  const built = buildCase(await engine, doc, board, files)
  try {
    const codes = new Map(doc.items.map((item, index) => [item.id, ITEM_CODE + index]))
    const parts = built.parts.map(part => {
      const mesh = meshOf(part.solid)
      if (part.matrix) for (let i = 0; i < mesh.positions.length; i += 3) mesh.positions.set(applyMatrix(part.matrix, mesh.positions.subarray(i, i + 3)), i)
      const vertices = shadeMesh(mesh, rgbOf(part.color), owner => codes.get(built.owners.get(owner)) ?? -1)
      return { id: part.id, name: part.name, color: part.color, custom: Boolean(part.custom), off: Boolean(part.off), matrix: part.matrix || null, vertices, ...boundsOf(vertices) }
    })
    const matrices = Object.fromEntries(built.parts.map(part => [part.id, part.matrix]))
    const frames = Object.fromEntries(doc.items.filter(item => built.frames[item.id]).map(item => [item.id, inWorld(built.frames[item.id], matrices[item.part])]))
    const { layout } = built
    const facts = layout && { height: layout.height, boardZ: layout.boardZ, split: layout.split, bounds: layout.bounds, lift: layout.lift, wall: layout.shell.wall }
    const report = live ? { issues: null } : checkCase(built, doc, board)
    postMessage({ id, live, parts, frames, facts, ...report }, parts.map(part => part.vertices.buffer))
  } finally {
    built.free()
  }
}

addEventListener('message', ({ data }) => {
  if (data.type === 'board') board = data.board
  else if (data.type === 'file') files[data.name] = data.bytes ? readStl(new Uint8Array(data.bytes)) : null
  else build(data).catch(error => postMessage({ id: data.id, live: data.live, error: error.message }))
})
