import { copperLayers, fabRules, boardState, pinsOf, pointToPadDistance, round, schematicNets, segmentDistance, segmentToPadDistance, verifyBoard } from './core.js'
import { isKept, releaseHand, handProblems } from './hand.js'
import { cornerRadius, isPower, netWidth } from './netclass.js'
import { createObstacles, FREE } from './obstacles.js'
import { computeAllPours, normalizePours } from './pour.js'
import { bendOptions, simplifyPoints } from './router.js'

const TOUCH = 0.01
const FINE_PAD = 0.5
const PIECE = 0.5
const MIN_WIDE_RUN = 1.5
const same = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-3
const lengthOf = points => points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point[0] - points[index][0], point[1] - points[index][1]), 0)
const segments = points => points.slice(1).map((point, index) => [points[index], point])
const onPath = (at, points, reach) => segments(points).some(([a, b]) => segmentDistance(at, a, b) <= reach)
const shapeKey = points => {
  const forward = points.map(point => point.map(round).join()).join(' ')
  const backward = [...points].reverse().map(point => point.map(round).join()).join(' ')
  return forward < backward ? forward : backward
}

function pruneDefs(design) {
  const used = new Set(design.parts.map(part => design.kind === 'sch' ? part.part : part.footprint))
  const extra = Object.keys(design.defs).filter(id => !used.has(id))
  for (const id of extra) delete design.defs[id]
  return extra.length
}

function tidyLines(lines) {
  const keyOf = (line, points) => `${line.layer || ''} ${line.net || ''} ${line.width || ''} ${shapeKey(points)}`
  const seen = new Set(lines.filter(isKept).map(line => keyOf(line, simplifyPoints(line.points))))
  let changed = 0
  const kept = lines.filter(line => {
    if (isKept(line)) return true
    const points = simplifyPoints(line.points)
    const key = keyOf(line, points)
    if (points.length < 2 || seen.has(key)) {
      changed++
      return false
    }
    seen.add(key)
    if (points.length !== line.points.length) changed++
    line.points = points
    return true
  })
  return [kept, changed]
}

function tidyBoard(pcb) {
  const [tracks, changed] = tidyLines(pcb.tracks)
  const vias = pcb.vias.filter((via, index) => isKept(via) || !pcb.vias.some((other, position) => (position < index || isKept(other)) && other !== via && other.net === via.net && same([other.x, other.y], [via.x, via.y])))
  const count = changed + pcb.vias.length - vias.length
  Object.assign(pcb, { tracks, vias })
  return count
}

function pourCover(pcb, pads) {
  const pours = computeAllPours(pcb, pads, { step: 0.25 })
  return (net, layer, [x, y]) => pours.some(({ pour, grid }) => {
    if (pour.net !== net || pour.layer !== layer) return false
    const [column, row] = [Math.floor((x - grid.ox) / grid.step), Math.floor((y - grid.oy) / grid.step)]
    return column >= 0 && row >= 0 && column < grid.cols && row < grid.rows && Boolean(grid.mask[row * grid.cols + column])
  })
}

function crossing([a, b], [c, d]) {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
  const cross = rx * sy - ry * sx
  if (Math.abs(cross) < 1e-9) return null
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / cross
  const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / cross
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + t * rx, a[1] + t * ry] : null
}

function positionOn(points, at, reach) {
  let walked = 0
  let best = null
  for (const [a, b] of segments(points)) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    const ratio = length ? Math.max(0, Math.min(1, ((at[0] - a[0]) * (b[0] - a[0]) + (at[1] - a[1]) * (b[1] - a[1])) / (length * length))) : 0
    const distance = Math.hypot(a[0] + (b[0] - a[0]) * ratio - at[0], a[1] + (b[1] - a[1]) * ratio - at[1])
    if (distance <= reach && (!best || distance < best.distance - 1e-6)) best = { distance, position: walked + length * ratio }
    walked += length
  }
  return best?.position ?? null
}

function cutAfter(points, position) {
  const kept = [points[0]]
  let walked = 0
  for (const [a, b] of segments(points)) {
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (walked + length >= position) {
      const ratio = length ? (position - walked) / length : 0
      kept.push([round(a[0] + (b[0] - a[0]) * ratio), round(a[1] + (b[1] - a[1]) * ratio)])
      break
    }
    kept.push(b)
    walked += length
  }
  return simplifyPoints(kept)
}

function jointsOf(pcb, pads, track) {
  const half = track.width / 2
  const peers = pcb.tracks.filter(other => other !== track && other.layer === track.layer && other.net === track.net)
  const spots = [
    ...peers.flatMap(other => [
      ...[other.points[0], other.points.at(-1)].map(at => [at, half]),
      ...segments(track.points).flatMap(mine => segments(other.points).map(theirs => crossing(mine, theirs)).filter(Boolean)).map(at => [at, TOUCH])
    ]),
    ...pcb.vias.filter(via => via.net === track.net).map(via => [[via.x, via.y], via.size / 2]),
    ...pads.filter(pad => pad.net === track.net && pad.layers.includes(track.layer) && segments(track.points).some(([a, b]) => segmentToPadDistance(a, b, pad) <= half)).map(pad => [[pad.x, pad.y], Math.max(pad.rw, pad.rh) / 2])
  ]
  return spots.map(([at, reach]) => positionOn(track.points, at, reach + TOUCH)).filter(position => position !== null)
}

function trimLoose(pcb) {
  const { pads } = boardState(pcb)
  const covered = pourCover(pcb, pads)
  const anchored = (track, end) => covered(track.net, track.layer, end)
    || pads.some(pad => pad.net === track.net && pad.layers.includes(track.layer) && pointToPadDistance(end, pad) <= TOUCH)
    || pcb.vias.some(via => via.net === track.net && Math.hypot(via.x - end[0], via.y - end[1]) <= via.size / 2 + TOUCH)
    || pcb.tracks.some(other => other !== track && other.net === track.net && other.layer === track.layer && onPath(end, other.points, other.width / 2 + TOUCH))
  const trimTrack = track => {
    if (!track.net || isKept(track)) return false
    const loose = [track.points.at(-1), track.points[0]].findIndex(end => !anchored(track, end))
    if (loose < 0) return false
    const points = loose ? [...track.points].reverse() : track.points
    const reach = Math.max(0, ...jointsOf(pcb, pads, { ...track, points }))
    if (reach >= lengthOf(points) - 0.05) return false
    const kept = reach > 0.05 ? cutAfter(points, reach) : []
    if (kept.length > 1) track.points = kept
    else pcb.tracks.splice(pcb.tracks.indexOf(track), 1)
    return true
  }
  const isOrphan = via => via.net && !isKept(via) && copperLayers(pcb).filter(layer => covered(via.net, layer, [via.x, via.y])
    || pads.some(pad => pad.layers.includes(layer) && pointToPadDistance([via.x, via.y], pad) <= via.size / 2 + TOUCH)
    || pcb.tracks.some(track => track.layer === layer && onPath([via.x, via.y], track.points, (via.size + track.width) / 2 + TOUCH))).length < 2

  let changed = 0
  for (let again = true; again && changed < 5000;) {
    again = false
    for (const track of [...pcb.tracks]) if (trimTrack(track)) {
      again = true
      changed++
    }
    const orphans = pcb.vias.filter(isOrphan)
    if (!orphans.length) continue
    pcb.vias = pcb.vias.filter(via => !orphans.includes(via))
    changed += orphans.length
    again = true
  }
  return changed
}

function openLoops(pcb) {
  const { pads } = boardState(pcb)
  let opened = 0
  for (const net of new Set(pcb.tracks.map(track => track.net))) {
    if (!net || isPower(net)) continue
    const mine = pads.filter(pad => pad.net === net)
    const refs = new Set(mine.map(pad => pad.ref))
    const board = { ...pcb, parts: pcb.parts.filter(part => refs.has(part.ref)), nets: { [net]: pcb.nets[net] || [] }, tracks: pcb.tracks.filter(track => track.net === net), vias: pcb.vias.filter(via => via.net === net), pours: [], pour: null }
    if (mine.length < 2 || board.tracks.length < mine.length) continue
    const breaks = () => boardState(board).ratsnest.length
    const before = breaks()
    for (const track of board.tracks.filter(item => !isKept(item)).sort((a, b) => lengthOf(b.points) - lengthOf(a.points))) {
      const all = board.tracks
      board.tracks = all.filter(item => item !== track)
      if (breaks() > before) {
        board.tracks = all
        continue
      }
      pcb.tracks.splice(pcb.tracks.indexOf(track), 1)
      opened++
    }
  }
  return opened
}

function mergeRuns(pcb) {
  const { pads } = boardState(pcb)
  let merged = 0
  const mate = (track, end) => {
    if (pads.some(pad => pad.net === track.net && pad.layers.includes(track.layer) && pointToPadDistance(end, pad) <= TOUCH)) return null
    if (pcb.vias.some(via => same([via.x, via.y], end))) return null
    const touching = pcb.tracks.filter(other => other !== track && other.layer === track.layer && onPath(end, other.points, TOUCH))
    if (touching.length !== 1) return null
    const [other] = touching
    return !isKept(other) && other.net === track.net && other.width === track.width && (same(other.points[0], end) || same(other.points.at(-1), end)) ? other : null
  }
  for (let again = true; again;) {
    again = false
    for (const track of pcb.tracks) {
      const end = track.net && !isKept(track) && [track.points.at(-1), track.points[0]].find(point => mate(track, point))
      if (!end) continue
      const other = mate(track, end)
      const head = same(track.points.at(-1), end) ? track.points : [...track.points].reverse()
      const tail = same(other.points[0], end) ? other.points : [...other.points].reverse()
      track.points = simplifyPoints([...head, ...tail])
      pcb.tracks.splice(pcb.tracks.indexOf(other), 1)
      merged++
      again = true
      break
    }
  }
  return merged
}

const sharpTurns = points => segments(points).filter(([a, b], index, list) => {
  const next = list[index + 1]?.[1]
  return next && (b[0] - a[0]) * (next[0] - b[0]) + (b[1] - a[1]) * (next[1] - b[1]) < -1e-6
}).length

function straighten(pcb, clearance) {
  const { pads } = boardState(pcb)
  const obstacles = createObstacles(pcb, pads, clearance)
  let improved = 0
  for (const track of pcb.tracks) {
    const layer = copperLayers(pcb).indexOf(track.layer)
    const clear = points => obstacles.pathLevel(points, layer, track.width, track.net, {}) === FREE
    const isFine = end => pads.some(pad => pad.net === track.net && Math.min(pad.rw, pad.rh) < FINE_PAD && pointToPadDistance(end, pad) <= TOUCH)
    if (!track.net || isKept(track) || track.points.length < 3 || !clear(track.points)) continue
    const joints = jointsOf(pcb, pads, track).filter(position => position > TOUCH && position < lengthOf(track.points) - TOUCH)
    const fixed = new Set([0, track.points.length - 1])
    if (isFine(track.points[0])) fixed.add(1)
    if (isFine(track.points.at(-1))) fixed.add(track.points.length - 2)
    const walked = track.points.map((_, index) => lengthOf(track.points.slice(0, index + 1)))
    const holdsJoint = (from, to) => joints.some(position => position > walked[from] - TOUCH && position < walked[to] + TOUCH)
    const points = [track.points[0]]
    for (let from = 0; from < track.points.length - 1;) {
      let chosen = null
      for (let to = track.points.length - 1; to > from + 1 && !chosen; to--) {
        if ([...fixed].some(index => index > from && index < to) || holdsJoint(from, to)) continue
        const old = track.points.slice(from, to + 1)
        const options = bendOptions(track.points[from], track.points[to])
          .map(middle => simplifyPoints([track.points[from], ...middle, track.points[to]]))
          .filter(option => (lengthOf(option) < lengthOf(old) - 0.01 || option.length < old.length && lengthOf(option) <= lengthOf(old) + 1e-3) && sharpTurns([...points.slice(-2, -1), ...option, ...track.points.slice(to + 1, to + 2)]) <= sharpTurns([...points.slice(-2, -1), ...old, ...track.points.slice(to + 1, to + 2)]) && clear(option))
          .sort((a, b) => lengthOf(a) - lengthOf(b) || a.length - b.length)
        if (options.length) chosen = { to, points: options[0] }
      }
      points.push(...(chosen ? chosen.points.slice(1) : [track.points[from + 1]]))
      from = chosen ? chosen.to : from + 1
      if (chosen) improved++
    }
    const next = simplifyPoints(points)
    if (shapeKey(next) === shapeKey(track.points)) continue
    obstacles.remove(track.id)
    track.points = next
    track.radius = obstacles.safeRadius(next, layer, track.width, track.net, cornerRadius(pcb, track.net, track.width, Math.max(0.5, Math.min(2, track.width * 1.5))))
    obstacles.addTrack(track)
  }
  return improved
}

function slice(points, from, to) {
  const total = lengthOf(points)
  const tail = from > 0 ? [...cutAfter([...points].reverse(), total - from)].reverse() : points
  return cutAfter(tail, to - from)
}

function widenSupply(pcb, clearance, net) {
  const { pads } = boardState(pcb)
  const obstacles = createObstacles(pcb, pads, clearance)
  let counter = 0
  let widened = 0
  const freshId = () => {
    do counter++
    while (pcb.tracks.some(track => track.id === `t${counter}`))
    return `t${counter}`
  }
  for (const track of [...pcb.tracks]) {
    const wanted = netWidth(pcb, net)
    if (track.net !== net || isKept(track) || track.width >= wanted - 0.01) continue
    const layer = copperLayers(pcb).indexOf(track.layer)
    const total = lengthOf(track.points)
    const count = Math.ceil(total / PIECE)
    const fits = Array.from({ length: count }, (_, index) => {
      const piece = slice(track.points, index * total / count, (index + 1) * total / count)
      const onSmallPad = pads.some(pad => pad.net === track.net && Math.min(pad.rw, pad.rh) < wanted && segments(piece).some(([a, b]) => segmentToPadDistance(a, b, pad) < wanted / 2))
      return !onSmallPad && obstacles.pathLevel(piece, layer, wanted, track.net, {}) === FREE
    })
    const runs = []
    fits.forEach((wide, index) => {
      if (runs.at(-1)?.wide === wide) runs.at(-1).to = index + 1
      else runs.push({ wide, from: index, to: index + 1 })
    })
    for (const run of runs) if (run.wide && (run.to - run.from) * total / count < MIN_WIDE_RUN) run.wide = false
    const joined = runs.reduce((list, run) => {
      if (list.at(-1)?.wide === run.wide) list.at(-1).to = run.to
      else list.push({ ...run })
      return list
    }, [])
    if (!joined.some(run => run.wide)) continue
    const pieces = joined.map((run, index) => {
      const points = slice(track.points, run.from * total / count, run.to * total / count)
      const width = run.wide ? wanted : track.width
      return { ...track, id: index ? '' : track.id, width, points, radius: obstacles.safeRadius(points, layer, width, track.net, cornerRadius(pcb, track.net, width, Math.max(0.5, Math.min(2, width * 1.5)))) }
    })
    obstacles.remove(track.id)
    pcb.tracks.splice(pcb.tracks.indexOf(track), 1)
    for (const piece of pieces) {
      piece.id ||= freshId()
      pcb.tracks.push(piece)
      obstacles.addTrack(piece)
    }
    widened += joined.filter(run => run.wide).length
  }
  return widened
}

function boardScore(pcb, clearance) {
  const { issues } = verifyBoard(pcb, { passes: 2, clearance })
  return { issues, errors: issues.filter(issue => issue.level === 'error').length, open: issues.filter(issue => issue.text.startsWith('Unrouted')).length }
}

const boardTotals = pcb => ({ tracks: pcb.tracks.length, vias: pcb.vias.length, length: Math.round(pcb.tracks.reduce((sum, track) => sum + lengthOf(track.points), 0) * 10) / 10 })

function cleanBoard(pcb, clearance) {
  const before = boardTotals(pcb)
  const start = boardScore(pcb, clearance)
  let score = start
  const steps = []
  const attempt = (name, action) => {
    const saved = structuredClone({ tracks: pcb.tracks, vias: pcb.vias })
    const count = action(pcb, clearance)
    if (!count) return
    const next = boardScore(pcb, clearance)
    if (next.errors > score.errors || next.open > score.open) {
      Object.assign(pcb, saved)
      steps.push({ name, count: 0, undone: true })
      return
    }
    score = next
    steps.push({ name, count })
  }
  attempt('duplicates and split points', tidyBoard)
  attempt('loose ends', trimLoose)
  attempt('loops', openLoops)
  attempt('joined runs', mergeRuns)
  attempt('straighter runs', (board, gap) => {
    let total = 0
    for (let pass = 0, count = 1; count && pass < 4; pass++) total += count = straighten(board, gap)
    return total
  })
  const poured = new Set(normalizePours(pcb).map(pour => pour.net))
  for (const net of new Set(pcb.tracks.map(track => track.net))) {
    if (isPower(net) && !poured.has(net)) attempt(`wider ${net}`, (board, gap) => widenSupply(board, gap, net))
  }
  attempt('leftovers', board => trimLoose(board) + tidyBoard(board))
  return { steps, before, after: boardTotals(pcb), start: { errors: start.errors, open: start.open }, score: { errors: score.errors, open: score.open }, kept: pcb.tracks.concat(pcb.vias).filter(isKept).length, broken: handProblems(pcb, score.issues) }
}

const netKey = design => {
  const nets = schematicNets(design)
  return JSON.stringify(Object.entries(nets).map(([name, pins]) => [/^N\d+$/.test(name) ? '' : name, pins.join()]).sort((a, b) => a[1] < b[1] ? -1 : 1))
}

function absorbWires(sch) {
  const isInside = ([a, b], [c, d]) => segmentDistance(a, c, d) < 1e-3 && segmentDistance(b, c, d) < 1e-3
  const kept = sch.wires.filter((wire, index) => !segments(wire.points).every(piece => sch.wires.some((other, position) => position !== index && segments(other.points).some(line => isInside(piece, line) && (!isInside(line, piece) || position < index)))))
  const removed = sch.wires.length - kept.length
  sch.wires = kept
  return removed
}

function trimWires(sch) {
  let removed = 0
  for (let again = true; again;) {
    const ends = [...sch.parts.flatMap(part => pinsOf(sch, part)).map(pin => [pin.x, pin.y]), ...sch.labels.map(label => [label.x, label.y])]
    const anchored = (wire, end) => ends.some(point => same(point, end)) || sch.wires.some(other => other !== wire && onPath(end, other.points, TOUCH))
    const carries = wire => ends.some(point => onPath(point, wire.points, TOUCH)) || sch.wires.some(other => other !== wire && [other.points[0], other.points.at(-1)].some(end => onPath(end, wire.points, TOUCH)))
    const loose = sch.wires.find(wire => !carries(wire) || lengthOf(wire.points) < 2.6 && [wire.points[0], wire.points.at(-1)].some(end => !anchored(wire, end)) && !ends.some(point => onPath(point, wire.points, TOUCH)))
    again = Boolean(loose)
    if (!loose) continue
    sch.wires.splice(sch.wires.indexOf(loose), 1)
    removed++
  }
  return removed
}

function mergeWires(sch) {
  const pins = sch.parts.flatMap(part => pinsOf(sch, part)).map(pin => [pin.x, pin.y])
  let merged = 0
  for (let again = true; again;) {
    again = false
    for (const wire of sch.wires) for (const end of [wire.points.at(-1), wire.points[0]]) {
      const touching = sch.wires.filter(other => other !== wire && onPath(end, other.points, TOUCH))
      if (again || touching.length !== 1 || pins.some(pin => same(pin, end))) continue
      const [other] = touching
      if (!same(other.points[0], end) && !same(other.points.at(-1), end)) continue
      const head = same(wire.points.at(-1), end) ? wire.points : [...wire.points].reverse()
      const tail = same(other.points[0], end) ? other.points : [...other.points].reverse()
      wire.points = simplifyPoints([...head, ...tail])
      sch.wires.splice(sch.wires.indexOf(other), 1)
      merged++
      again = true
    }
  }
  return merged
}

function dropLabels(sch) {
  const pins = sch.parts.flatMap(part => pinsOf(sch, part)).map(pin => [pin.x, pin.y])
  const kept = sch.labels.filter((label, index) => {
    const at = [label.x, label.y]
    if (sch.labels.slice(0, index).some(other => other.name === label.name && same([other.x, other.y], at))) return false
    return pins.some(pin => same(pin, at)) || sch.wires.some(wire => onPath(at, wire.points, TOUCH))
  })
  const removed = sch.labels.length - kept.length
  sch.labels = kept
  return removed
}

function cleanSheet(sch) {
  const totals = () => ({ wires: sch.wires.length, labels: sch.labels.length })
  const before = totals()
  const nets = netKey(sch)
  const steps = []
  const attempt = (name, action) => {
    const saved = structuredClone({ wires: sch.wires, labels: sch.labels })
    const count = action(sch)
    if (!count) return
    const undone = netKey(sch) !== nets
    if (undone) Object.assign(sch, saved)
    steps.push({ name, count: undone ? 0 : count, undone })
  }
  attempt('duplicates and split points', () => {
    const [wires, changed] = tidyLines(sch.wires)
    sch.wires = wires
    return changed
  })
  attempt('overlapping wires', absorbWires)
  attempt('loose wires', trimWires)
  attempt('joined wires', mergeWires)
  attempt('loose or repeated labels', dropLabels)
  return { steps, before, after: totals() }
}

export function cleanDesign(design, { clearance = fabRules(design).clearance, all = false } = {}) {
  if (all) releaseHand(design)
  const result = design.kind === 'sch' ? cleanSheet(design) : cleanBoard(design, clearance)
  const pruned = pruneDefs(design)
  if (pruned) result.steps.push({ name: 'unused part data', count: pruned })
  return result
}
