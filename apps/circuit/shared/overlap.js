import { boardPads, defOf, segmentDistance } from './core.js'
import { tessellateTrack, trackCornerRadius } from './geometry.js'

const TOUCH = 0.01

const padCore = ({ x, y, rw, rh }) => {
  const radius = Math.min(rw, rh) / 2
  const [dx, dy] = [rw / 2 - radius, rh / 2 - radius]
  return { a: [x - dx, y - dy], b: [x + dx, y + dy], radius }
}

const side = ([ax, ay], [bx, by], [px, py]) => (bx - ax) * (py - ay) - (by - ay) * (px - ax)
const crosses = (one, other) => side(one.a, one.b, other.a) * side(one.a, one.b, other.b) < 0 && side(other.a, other.b, one.a) * side(other.a, other.b, one.b) < 0
const coreGap = (one, other) => crosses(one, other) ? 0 : Math.min(segmentDistance(one.a, other.a, other.b), segmentDistance(one.b, other.a, other.b), segmentDistance(other.a, one.a, one.b), segmentDistance(other.b, one.a, one.b))
const overlaps = (one, other) => coreGap(one, other) < one.radius + other.radius - TOUCH
const shares = (one, other) => one.some(layer => other.includes(layer))

function clashesOf(pcb, ids) {
  const refs = new Set(pcb.parts.filter(part => ids.has(part.id)).map(part => part.ref))
  const pads = boardPads(pcb).map(pad => ({ ...pad, core: padCore(pad) }))
  const mine = pads.filter(pad => refs.has(pad.ref))
  const others = pads.filter(pad => !refs.has(pad.ref))
  const tracks = pcb.tracks.filter(track => track.net && !ids.has(track.id)).map(track => {
    const points = tessellateTrack(track.points, trackCornerRadius(track), 0.05)
    return { ...track, cores: points.slice(1).map((b, index) => ({ a: points[index], b, radius: track.width / 2 })) }
  })
  const found = new Map()
  for (const pad of mine) {
    const isOther = net => !net || net !== pad.net
    for (const other of others) if (isOther(other.net) && shares(pad.layers, other.layers) && overlaps(pad.core, other.core)) found.set(`${pad.key}|${other.key}`, other.ref)
    for (const track of tracks) if (isOther(track.net) && pad.layers.includes(track.layer) && track.cores.some(core => overlaps(pad.core, core))) found.set(`${pad.key}|${track.id}`, `${track.net} track`)
    for (const via of pcb.vias) if (!ids.has(via.id) && isOther(via.net) && overlaps(pad.core, { a: [via.x, via.y], b: [via.x, via.y], radius: via.size / 2 })) found.set(`${pad.key}|${via.id}`, `${via.net || 'a'} via`)
  }
  return found
}

export function landsOn(before, after, ids) {
  const old = new Map(before.parts.map(part => [part.id, part]))
  const moved = after.parts.filter(part => ids.has(part.id) && defOf(after, part)).filter(part => {
    const was = old.get(part.id)
    return !was || ['x', 'y', 'rot', 'side', 'mirror'].some(key => (was[key] || 0) !== (part[key] || 0))
  })
  if (!moved.length) return []
  const known = clashesOf(before, ids)
  return [...new Set([...clashesOf(after, ids)].filter(([key]) => !known.has(key)).map(([, name]) => name))]
}
