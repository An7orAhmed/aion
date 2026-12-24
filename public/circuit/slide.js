import { copperLayers, fabRules, boardPads, newId, pointToPadDistance, round, segmentDistance, snap } from './core.js'
import { moveKeys, parseKey, segKey } from './edit.js'
import { FREE, createObstacles } from './obstacles.js'
import { patterns } from './polish.js'
import { simplifyPoints } from './router.js'
import { offAngle } from './quality.js'

const SAME = 1e-3
const STRAIGHT = 0.03
const CLAMP_STEPS = 14
const TINY = 0.1
const OCTANT = Math.PI / 4
const REACH_BACK = 4
const COST = { bend: 0.8, crooked: 8, sharp: 20, joint: 6, clash: 60, lost: 1000 }

const minus = ([ax, ay], [bx, by]) => [ax - bx, ay - by]
const along = ([x, y], [dx, dy], length) => [x + dx * length, y + dy * length]
const dot = ([ax, ay], [bx, by]) => ax * bx + ay * by
const cross = ([ax, ay], [bx, by]) => ax * by - ay * bx
const lengthOf = ([x, y]) => Math.hypot(x, y)
const unitOf = vector => vector.map(value => value / (lengthOf(vector) || 1))
const isSame = (a, b) => lengthOf(minus(a, b)) < SAME
const legsOf = points => points.slice(1).map((point, index) => [points[index], point])
const distanceTo = (point, points) => Math.min(...legsOf(points).map(([a, b]) => segmentDistance(point, a, b)))

function wayOf(from, to) {
  const vector = minus(to, from)
  if (offAngle(from, to) > STRAIGHT) return unitOf(vector)
  const angle = Math.round(Math.atan2(vector[1], vector[0]) / OCTANT) * OCTANT
  return [Math.cos(angle), Math.sin(angle)]
}

function meet(point, way, other, otherWay) {
  const slope = cross(way, otherWay)
  return Math.abs(slope) < 1e-3 ? null : along(point, way, cross(minus(other, point), otherWay) / slope)
}

function targetOf(design, keys) {
  if (design.kind !== 'pcb' || keys.size !== 1) return null
  const { id, seg } = parseKey([...keys][0])
  const track = (design.tracks || []).find(item => item.id === id)
  if (!track || (seg === null && track.points.length !== 2)) return null
  const index = seg ?? 0
  return track.points[index + 1] && !isSame(track.points[index], track.points[index + 1]) ? { track, index } : null
}

const clashCounter = (design, pads) => {
  const obstacles = createObstacles(design, pads, fabRules(design).clearance)
  const count = (track, points) => legsOf(points).filter(([from, to]) => obstacles.trackLevel(from, to, copperLayers(design).indexOf(track.layer), track.width, track.net, {}) !== FREE).length
  return { obstacles, count }
}

function extendTo(joint, path) {
  const legWay = wayOf(joint.from, joint.at)
  const options = legsOf(path).map(([from, to]) => {
    const spot = meet(from, unitOf(minus(to, from)), joint.from, legWay)
    return spot && segmentDistance(spot, from, to) < SAME && dot(minus(spot, joint.from), legWay) > SAME ? spot : null
  }).filter(Boolean).sort((one, other) => lengthOf(minus(one, joint.at)) - lengthOf(minus(other, joint.at)))
  return options.length ? options[0].map(round) : null
}

const keepsSpots = (spots, path, width) => spots.every(({ at, reach, away }) => distanceTo(at, path) <= (away <= reach ? Math.max(away, reach / 2) : reach + width / 2 - 0.02) + SAME)

function fixedSpots(design, track, boardList = boardPads(design)) {
  const pads = boardList.filter(pad => pad.net === track.net && pad.layers.includes(track.layer)).map(pad => ({ at: [pad.x, pad.y], reach: Math.min(pad.rw, pad.rh) / 2 }))
  const vias = (design.vias || []).filter(via => via.net === track.net).map(via => ({ at: [via.x, via.y], reach: via.size / 2 }))
  return [...pads, ...vias].map(spot => ({ ...spot, away: distanceTo(spot.at, track.points) })).filter(({ away, reach }) => away < reach + track.width / 2)
}

function splitAtSpots(track, index, spots, grab) {
  const points = track.points.map(point => [...point])
  const [a, b] = [points[index], points[index + 1]]
  const way = wayOf(a, b)
  const total = lengthOf(minus(b, a))
  const ends = [points[0], points.at(-1)]
  const stops = spots
    .filter(({ at, reach }) => segmentDistance(at, a, b) <= reach && !ends.some(end => lengthOf(minus(end, at)) <= reach))
    .map(({ at }) => dot(minus(at, a), way))
    .filter(position => position > SAME && position < total - SAME)
    .sort((one, other) => one - other)
  const held = grab ? dot(minus(grab, a), way) : total / 2
  points.splice(index + 1, 0, ...stops.map(position => along(a, way, position)))
  return { points, index: index + stops.filter(position => position < held).length }
}

export function slideSegment(design, keys, dx, dy, { grid = 0.25, grab = null } = {}) {
  const target = targetOf(design, keys)
  if (!target) return null
  const { track } = target
  const pads = boardPads(design)
  const spots = fixedSpots(design, track, pads)
  const { count } = clashCounter(design, pads)
  const oldClashes = new Map()
  const isBlocked = (item, path) => {
    if (!oldClashes.has(item)) oldClashes.set(item, count(item, item.points))
    return count(item, path) > oldClashes.get(item)
  }
  const { points, index } = splitAtSpots(track, target.index, spots, grab)
  const [a, b] = [points[index], points[index + 1]]
  const way = wayOf(a, b)
  const normal = [-way[1], way[0]]
  const cuts = points.length - track.points.length
  const isPinned = point => spots.some(({ at }) => isSame(at, point)) || index > target.index && isSame(point, a) || index < target.index + cuts && isSame(point, b)
  const peers = design.tracks.filter(other => other !== track && other.layer === track.layer && other.net === track.net && other.points.length > 1)
  const joints = peers.flatMap(other => [true, false].map(atStart => ({ other, atStart, at: atStart ? other.points[0] : other.points.at(-1), from: atStart ? other.points[1] : other.points.at(-2) })))
    .map(joint => ({ ...joint, away: distanceTo(joint.at, track.points) })).filter(({ away }) => away <= track.width / 2)
  const partnerAt = point => {
    const here = joints.filter(({ at }) => isSame(at, point))
    return here.length === 1 && !spots.some(({ at, reach }) => lengthOf(minus(at, point)) <= reach) ? here[0] : null
  }

  const solve = (offset, heal) => {
    const base = along(a, normal, offset)
    const link = (point, inward) => {
      const gap = dot(minus(base, point), normal)
      return along(along(point, normal, gap), way, inward * Math.abs(gap))
    }
    const settle = (outer, inward) => {
      for (let step = 0; step < outer.length; step++) {
        const [corner, next] = [outer[step], outer[step + 1]]
        if (isPinned(corner)) return [link(corner, inward), ...outer.slice(step)]
        if (!next) {
          const partner = step ? null : partnerAt(corner)
          const legWay = partner && wayOf(partner.from, corner)
          const spot = partner && meet(base, way, partner.from, legWay)
          return spot && dot(minus(spot, partner.from), legWay) > SAME ? [spot] : [link(corner, inward), corner]
        }
        if (lengthOf(minus(corner, next)) < TINY) continue
        const legWay = wayOf(next, corner)
        const spot = meet(base, way, next, legWay)
        if (!spot) return [link(corner, inward), ...outer.slice(step)]
        if (heal && offAngle(corner, next) > STRAIGHT) return [link(next, inward), ...outer.slice(step + 1)]
        if (dot(minus(spot, next), legWay) > SAME) return [spot, ...outer.slice(step + 1)]
      }
      return null
    }
    const head = settle(points.slice(0, index + 1).reverse(), 1)
    const tail = settle(points.slice(index + 1), -1)
    if (dot(minus(tail[0], head[0]), way) < SAME) return null
    const before = head.reverse().map(point => point.map(round)).filter((point, at, list) => !at || !isSame(point, list[at - 1]))
    const after = tail.map(point => point.map(round)).filter((point, at, list) => !at || !isSame(point, list[at - 1]))
    const path = [...before, ...after]
    if (!keepsSpots(spots, path, track.width) || isBlocked(track, path)) return null
    const moves = []
    for (const joint of joints) {
      if (distanceTo(joint.at, path) <= joint.away + SAME) continue
      const to = extendTo(joint, path)
      if (!to || isBlocked(joint.other, joint.atStart ? [to, ...joint.other.points.slice(1)] : [...joint.other.points.slice(0, -1), to])) return null
      moves.push({ ...joint, to })
    }
    return { path, seg: before.length - 1, moves }
  }

  const pulled = dot([dx, dy], normal)
  const isDiagonal = Math.abs(Math.abs(way[0]) - Math.abs(way[1])) < 0.01
  const wanted = isDiagonal ? snap(pulled * Math.SQRT2, grid / 4) / Math.SQRT2 : snap(pulled, grid / 4)
  if (!wanted) return new Set(keys)
  const attempt = offset => solve(offset, true) || solve(offset, false)
  let found = attempt(wanted)
  for (let step = 0, low = 0, high = wanted, isClamped = !found; isClamped && step < CLAMP_STEPS; step++) {
    const middle = (low + high) / 2
    const next = attempt(middle)
    if (next) [found, low] = [next, middle]
    else high = middle
  }
  if (!found) return new Set(keys)
  track.points = found.path
  for (const { other, atStart, to } of found.moves) other.points[atStart ? 0 : other.points.length - 1] = to
  return new Set([segKey(track.id, found.seg)])
}

export const canSlide = (design, keys) => Boolean(targetOf(design, keys))

const isOnPad = (point, pad, layer) => pad.layers.includes(layer) && pointToPadDistance(point, pad) <= SAME
const isSharp = ([a, b, c]) => dot(minus(b, a), minus(c, b)) < -1e-6
const cornersOf = points => points.slice(2).map((point, index) => [points[index], points[index + 1], point])

function rebend(points, to, { track, spots, joints, count }) {
  const [first, second, third] = points
  const options = []
  if (third) {
    const legWay = wayOf(third, second)
    const spot = meet(to, wayOf(first, second), third, legWay)
    if (spot && dot(minus(spot, third), legWay) > SAME) options.push([to, spot.map(round), ...points.slice(2)])
  }
  for (let index = 1; index < points.length && index <= REACH_BACK; index++) for (const start of patterns(to, points[index])) options.push([...start, ...points.slice(index + 1)])
  const ranked = options.map(simplifyPoints).filter(path => path.length > 1).map(path => {
    const legs = legsOf(path)
    const cost = legs.reduce((sum, [from, end]) => sum + lengthOf(minus(end, from)) + COST.bend + (offAngle(from, end) > STRAIGHT ? COST.crooked : 0), 0)
      + cornersOf(path).filter(isSharp).length * COST.sharp
      + joints.filter(({ at, away }) => distanceTo(at, path) > away + SAME).length * COST.joint
      + (keepsSpots(spots, path, track.width) ? 0 : COST.lost)
    return { path, cost }
  }).sort((one, other) => one.cost - other.cost)
  let best = null
  for (const { path, cost } of ranked) {
    if (best && cost >= best.cost) break
    const total = cost + count(track, path) * COST.clash
    if (!best || total < best.cost) best = { path, cost: total }
  }
  return best?.path || [to, ...points.slice(1)]
}

function splitAtMovers(design, isSelected, movers) {
  for (const track of [...design.tracks]) {
    if (isSelected(track.id)) continue
    for (const { net, layers, at, reach } of movers) {
      if (net !== track.net || !layers.includes(track.layer)) continue
      const pieces = design.tracks.filter(item => item === track || item.splitFrom === track.id)
      for (const piece of pieces) {
        if ([piece.points[0], piece.points.at(-1)].some(end => lengthOf(minus(end, at)) <= reach)) continue
        const distances = legsOf(piece.points).map(([a, b]) => segmentDistance(at, a, b))
        const away = Math.min(...distances)
        if (away >= reach + piece.width / 2) continue
        const [start, finish] = [piece.points[0], piece.points.at(-1)].map(end => lengthOf(minus(end, at)) <= away + SAME)
        if (start || finish) {
          piece.points = start ? [at.map(round), ...piece.points] : [...piece.points, at.map(round)]
          continue
        }
        const leg = distances.indexOf(away)
        const [a, b] = [piece.points[leg], piece.points[leg + 1]]
        const way = unitOf(minus(b, a))
        const middle = (away <= reach / 2 ? along(a, way, dot(minus(at, a), way)) : at).map(round)
        const [head, tail] = [simplifyPoints([...piece.points.slice(0, leg + 1), middle]), simplifyPoints([middle, ...piece.points.slice(leg + 1)])]
        if (head.length < 2 || tail.length < 2) continue
        piece.points = head
        design.tracks.push({ ...piece, id: newId(design, 't'), points: tail, splitFrom: track.id })
      }
    }
  }
  for (const track of design.tracks) delete track.splitFrom
}

function moveWithTracks(design, keys, dx, dy, options) {
  if (!dx && !dy) return new Set(keys)
  const parsed = [...keys].map(parseKey)
  const whole = new Set(parsed.filter(({ seg }) => seg === null).map(({ id }) => id))
  const cut = new Set(parsed.filter(({ seg }) => seg !== null).map(({ id }) => id))
  const isSelected = id => whole.has(id) || cut.has(id)
  const movedRefs = new Set(design.parts.filter(part => whole.has(part.id)).map(part => part.ref))
  const movedPads = boardPads(design).filter(pad => movedRefs.has(pad.ref))
  const movedVias = (design.vias || []).filter(via => whole.has(via.id)).map(via => ({ net: via.net, x: via.x, y: via.y, size: via.size }))
  const movers = [
    ...movedPads.filter(pad => pad.net).map(pad => ({ net: pad.net, layers: pad.layers, at: [pad.x, pad.y], reach: Math.min(pad.rw, pad.rh) / 2 })),
    ...movedVias.filter(via => via.net).map(via => ({ net: via.net, layers: copperLayers(design), at: [via.x, via.y], reach: via.size / 2 }))
  ]
  splitAtMovers(design, isSelected, movers)
  const movedLegs = parsed.flatMap(({ id, seg }) => {
    const track = design.tracks.find(item => item.id === id)
    return track ? (seg === null ? legsOf(track.points) : [[track.points[seg], track.points[seg + 1]]]).filter(([, end]) => end).map(leg => ({ track, leg })) : []
  })
  const isSameNet = (one, other) => !one || !other || one === other
  const follows = (track, end) => movedPads.some(pad => isSameNet(pad.net, track.net) && isOnPad(end, pad, track.layer))
    || movedVias.some(via => isSameNet(via.net, track.net) && lengthOf(minus(end, [via.x, via.y])) <= via.size / 2)
    || movedLegs.some(({ track: other, leg }) => other.layer === track.layer && isSameNet(other.net, track.net) && segmentDistance(end, ...leg) <= other.width / 2)
  const followers = design.tracks.filter(track => !isSelected(track.id) && track.points.length > 1)
    .map(track => ({ track, old: track.points, start: follows(track, track.points[0]), end: follows(track, track.points.at(-1)) }))
    .filter(({ start, end }) => start || end)
  const selected = moveKeys(design, keys, dx, dy, { ...options, rubber: false })
  if (!followers.length) return selected

  const shift = ([x, y]) => [round(x + dx), round(y + dy)]
  const pads = boardPads(design)
  const stillPads = pads.filter(pad => !movedRefs.has(pad.ref))
  const still = { ...design, vias: (design.vias || []).filter(via => !whole.has(via.id)) }
  const { obstacles, count } = clashCounter(design, pads)
  for (const { track } of followers) obstacles.remove(track.id)
  const following = new Map(followers.map(item => [item.track, item]))
  const jointsOn = (track, path) => design.tracks.filter(other => other !== track && !isSelected(other.id) && other.net === track.net && other.layer === track.layer && other.points.length > 1)
    .flatMap(other => [true, false].filter(atStart => !following.get(other)?.[atStart ? 'start' : 'end']).map(atStart => ({ other, atStart, at: atStart ? other.points[0] : other.points.at(-1), from: atStart ? other.points[1] : other.points.at(-2) })))
    .map(joint => ({ ...joint, away: distanceTo(joint.at, path) })).filter(({ away }) => away <= track.width / 2)

  for (const { track, old, start, end } of followers) {
    const spots = fixedSpots(still, track, stillPads)
    const joints = jointsOn(track, old)
    if (start && end && !spots.length) track.points = old.map(shift)
    else {
      if (start) track.points = rebend(track.points, shift(old[0]), { track, spots, joints, count })
      if (end) track.points = rebend([...track.points].reverse(), shift(old.at(-1)), { track, spots, joints, count }).reverse()
    }
    for (const joint of joints) {
      if (distanceTo(joint.at, track.points) <= joint.away + SAME) continue
      const { other, atStart } = joint
      const to = extendTo(joint, track.points)
      const outward = atStart ? other.points : [...other.points].reverse()
      if (!following.has(other)) obstacles.remove(other.id)
      const near = to || track.points.reduce((best, point) => lengthOf(minus(point, joint.at)) < lengthOf(minus(best, joint.at)) ? point : best)
      const next = to ? [to, ...outward.slice(1)] : rebend(outward, near, { track: other, spots: fixedSpots(still, other, stillPads), joints: [], count })
      other.points = atStart ? next : next.reverse()
      if (!following.has(other)) obstacles.addTrack(other)
    }
    obstacles.addTrack(track)
  }
  return selected
}

export function dragKeys(design, keys, dx, dy, options = {}) {
  if (design.kind !== 'pcb' || options.rubber === false) return moveKeys(design, keys, dx, dy, options)
  return slideSegment(design, keys, dx, dy, options) || moveWithTracks(design, keys, dx, dy, options)
}
