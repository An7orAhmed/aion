import { boardPads } from './core.js'

const ROW_TOLERANCE = 0.2
const ROW_REACH = 6
const NET_REACH = 25
const MIN_PAD_GAP = 1e-3
const isMechanical = part => /^(H|HS|MH|J|K|T|SW)\d/i.test(part.ref)

const fix = value => Math.round(value * 100) / 100

function alignAxis(pcb, axis, limit) {
  const pads = boardPads(pcb)
  const groups = new Map(pcb.parts.map(part => [part.ref, { offsets: new Map([[part.ref, 0]]), pinned: isMechanical(part) || part.locked ? 0 : null }]))
  const pairs = []
  pads.forEach((one, index) => {
    for (const other of pads.slice(index + 1)) {
      if (one.ref === other.ref) continue
      const gap = Math.abs(one[axis] - other[axis])
      const distance = Math.hypot(one.x - other.x, one.y - other.y)
      const isNet = one.net && one.net === other.net
      if (isNet ? gap <= limit * 2 && distance <= NET_REACH : gap <= ROW_TOLERANCE && distance <= ROW_REACH) pairs.push({ one, other, distance: distance + (isNet ? 0 : NET_REACH) })
    }
  })
  pairs.sort((a, b) => a.distance - b.distance)
  const shiftOf = group => {
    if (group.pinned !== null) return group.pinned
    const values = [...group.offsets.values()]
    return -(Math.min(...values) + Math.max(...values)) / 2
  }
  for (const { one, other } of pairs) {
    const [mine, theirs] = [groups.get(one.ref), groups.get(other.ref)]
    if (mine === theirs) continue
    const lift = one[axis] + mine.offsets.get(one.ref) - other[axis] - theirs.offsets.get(other.ref)
    if (mine.pinned !== null && theirs.pinned !== null && Math.abs(mine.pinned - theirs.pinned + lift) > 1e-3) continue
    const offsets = new Map([...mine.offsets, ...[...theirs.offsets].map(([ref, offset]) => [ref, offset + lift])])
    const joined = { offsets, pinned: mine.pinned ?? (theirs.pinned === null ? null : theirs.pinned - lift) }
    const shift = shiftOf(joined)
    if ([...offsets.values()].some(offset => Math.abs(offset + shift) > limit + 1e-6)) continue
    for (const ref of offsets.keys()) groups.set(ref, joined)
  }
  return new Map(pcb.parts.map(part => {
    const group = groups.get(part.ref)
    return [part.ref, group.offsets.get(part.ref) + shiftOf(group)]
  }))
}

const padGap = (a, b) => Math.hypot(Math.max(0, Math.abs(a.x - b.x) - (a.rw - Math.min(a.rw, a.rh) + b.rw - Math.min(b.rw, b.rh)) / 2), Math.max(0, Math.abs(a.y - b.y) - (a.rh - Math.min(a.rw, a.rh) + b.rh - Math.min(b.rw, b.rh)) / 2)) - (Math.min(a.rw, a.rh) + Math.min(b.rw, b.rh)) / 2

function tightPairs(before, after, clearance) {
  const refs = new Set()
  after.forEach((one, index) => after.slice(index + 1).forEach((other, offset) => {
    if (one.ref === other.ref || one.net && one.net === other.net || Math.abs(one.x - other.x) > 10 || Math.abs(one.y - other.y) > 10) return
    const gap = padGap(one, other)
    if (gap < clearance && gap < padGap(before[index], before[index + 1 + offset]) - MIN_PAD_GAP) [one.ref, other.ref].forEach(ref => refs.add(ref))
  }))
  return refs
}

export function alignParts(pcb, { limit = 0.3, clearance = 0.7 } = {}) {
  const start = new Map(pcb.parts.map(part => [part.ref, [part.x, part.y]]))
  const before = boardPads(pcb)
  const [shiftX, shiftY] = [alignAxis(pcb, 'x', limit), alignAxis(pcb, 'y', limit)]
  for (const part of pcb.parts) {
    part.x = fix(part.x + shiftX.get(part.ref))
    part.y = fix(part.y + shiftY.get(part.ref))
  }
  for (let again = true; again;) {
    again = false
    for (const ref of tightPairs(before, boardPads(pcb), clearance)) {
      const part = pcb.parts.find(item => item.ref === ref)
      const [x, y] = start.get(ref)
      if (part.x === x && part.y === y) continue
      Object.assign(part, { x, y })
      again = true
    }
  }
  return pcb.parts.filter(part => start.get(part.ref).some((value, index) => Math.abs(value - [part.x, part.y][index]) > 1e-6))
    .map(part => ({ ref: part.ref, dx: fix(part.x - start.get(part.ref)[0]), dy: fix(part.y - start.get(part.ref)[1]) }))
}
