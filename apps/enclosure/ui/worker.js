import loadWasm from '../vendor/manifold/manifold.js'
import { buildCase, inWorld } from '../shared/build.js'
import { checkCase } from '../shared/checks.js'
import { boundsOf, meshOf, moveMesh, readStl, rgbOf, shadeMesh } from '../shared/mesh.js'
import { ITEM_CODE } from '../shared/model.js'
import { createCache } from '../shared/solids.js'

const engine = loadWasm().then(wasm => {
  wasm.setup()
  return wasm
})
const files = {}
const cache = createCache()
const codes = new Map()
const sent = new Map()
let board = null

const codeOf = id => {
  if (!codes.has(id)) codes.set(id, ITEM_CODE + codes.size)
  return codes.get(id)
}

function partData(built, part) {
  const facts = { id: part.id, name: part.name, color: part.color, custom: Boolean(part.custom), off: Boolean(part.off), matrix: part.matrix || null, loose: part.loose || null, home: part.home || null }
  const stamp = `${part.key}|${part.color}|${part.matrix}`
  if (sent.get(part.id) === stamp) return { ...facts, same: true }
  sent.set(part.id, stamp)
  const mesh = moveMesh(meshOf(part.solid), part.matrix)
  const shaded = shadeMesh(mesh, rgbOf(part.color), owner => built.owners.has(owner) ? codeOf(built.owners.get(owner)) : -1)
  return { ...facts, ...shaded, ...boundsOf(mesh.positions) }
}

async function build({ id, doc, live }) {
  const built = buildCase(await engine, doc, board, files, cache)
  try {
    const parts = built.parts.map(part => partData(built, part))
    for (const known of [...sent.keys()]) if (!parts.some(part => part.id === known)) sent.delete(known)
    const matrices = Object.fromEntries(built.parts.map(part => [part.id, part.matrix]))
    const frames = Object.fromEntries(doc.items.filter(item => built.frames[item.id]).map(item => [item.id, inWorld(built.frames[item.id], matrices[item.part])]))
    const { layout, screwSpots } = built
    const facts = layout && { height: layout.height, boardZ: layout.boardZ, roofZ: layout.roofZ, split: layout.split, bounds: layout.bounds, lift: layout.lift, wall: layout.shell.wall, floor: layout.shell.floor, roof: layout.shell.roof, edge: layout.edge, screwSpots }
    postMessage({ type: 'parts', id, live, parts, frames, facts, codes: Object.fromEntries(doc.items.map(item => [item.id, codeOf(item.id)])) }, parts.filter(part => !part.same).flatMap(part => [part.vertices.buffer, part.edges.buffer]))
    postMessage({ type: 'done', id, live, ...(!live && checkCase(built, doc, board)) })
  } finally {
    built.free()
  }
}

addEventListener('message', ({ data }) => {
  if (data.type === 'board') board = data.board
  else if (data.type === 'file') files[data.name] = data.bytes ? readStl(new Uint8Array(data.bytes)) : null
  else build(data).catch(error => postMessage({ type: 'done', id: data.id, live: data.live, error: error.message }))
})
