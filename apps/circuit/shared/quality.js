import { pointToPadDistance, segmentDistance } from './core.js'
import { fanoutZones, inFanout } from './fanout.js'

const LATERAL = 0.03
const OFF_CENTER = 0.1
const TOUCH = 0.02
const SAMPLE = 0.05
const MIN_VISIBLE = 0.15
const JOG_RATIO = 0.6

const legsOf = track => track.points.slice(1).map((point, index) => [track.points[index], point])
const lengthOf = ([ax, ay], [bx, by]) => Math.hypot(bx - ax, by - ay)
const spot = ([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`

export function offAngle([ax, ay], [bx, by]) {
  const [dx, dy] = [Math.abs(bx - ax), Math.abs(by - ay)]
  return Math.min(dx, dy, Math.abs(dx - dy) / Math.SQRT2)
}

function visibleLength(a, b, pads) {
  const length = lengthOf(a, b)
  const near = pads.filter(pad => segmentDistance([pad.x, pad.y], a, b) < Math.max(pad.rw, pad.rh) / 2)
  if (!near.length) return length
  const steps = Math.max(1, Math.ceil(length / SAMPLE))
  let shown = 0
  for (let step = 0; step < steps; step++) {
    const ratio = (step + 0.5) / steps
    const point = [a[0] + (b[0] - a[0]) * ratio, a[1] + (b[1] - a[1]) * ratio]
    if (!near.some(pad => pointToPadDistance(point, pad) <= 1e-6)) shown++
  }
  return shown * length / steps
}

const isParallel = ([a, b], [c, d]) => {
  const [ux, uy, vx, vy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]]
  return Math.abs(ux * vy - uy * vx) < 0.05 * Math.hypot(ux, uy) * Math.hypot(vx, vy)
}

export function trackProblems(track, pads) {
  const found = []
  const own = pads.filter(pad => pad.net === track.net && pad.layers.includes(track.layer))
  const legs = legsOf(track)
  legs.forEach(([a, b], index) => {
    const shown = visibleLength(a, b, own)
    if (shown < MIN_VISIBLE) return
    if (offAngle(a, b) > LATERAL) found.push({ kind: 'angle', at: a })
    if (index && index < legs.length - 1 && lengthOf(a, b) < track.width * JOG_RATIO && isParallel(legs[index - 1], legs[index + 1])) found.push({ kind: 'jog', at: a })
    const next = legs[index + 1]?.[1]
    if (next && (b[0] - a[0]) * (next[0] - b[0]) + (b[1] - a[1]) * (next[1] - b[1]) < -1e-6) found.push({ kind: 'acute', at: b })
  })
  for (const end of [track.points[0], track.points.at(-1)]) {
    const pad = own.find(item => pointToPadDistance(end, item) <= 1e-6)
    if (pad && !legs.some(([a, b]) => segmentDistance([pad.x, pad.y], a, b) <= OFF_CENTER)) found.push({ kind: 'center', at: end, pad: pad.key })
  }
  return found
}

export function jointProblems(tracks, pads) {
  const found = []
  const seen = new Set()
  for (const track of tracks) {
    for (const [end, inner] of [[track.points[0], track.points[1]], [track.points.at(-1), track.points.at(-2)]]) {
      if (pads.some(pad => pad.net === track.net && pointToPadDistance(end, pad) <= 1e-6)) {
        const bar = tracks.find(other => other !== track && other.net === track.net && other.layer === track.layer && other.width < track.width - TOUCH && !atEnd(other, end) && onTrack(other, end))
        if (bar) found.push({ kind: 'poke', at: end, ids: [track.id, bar.id] })
        continue
      }
      for (const other of tracks) {
        if (other === track || other.net !== track.net || other.layer !== track.layer || !onTrack(other, end)) continue
        const tip = atEnd(other, end)
        if (!tip) {
          if (track.width > other.width + TOUCH && !(track.locked && other.locked)) found.push({ kind: 'poke', at: end, ids: [track.id, other.id] })
          continue
        }
        const key = [track.id, other.id].sort().join()
        if (seen.has(key)) continue
        seen.add(key)
        const [px, py, qx, qy] = [inner[0] - end[0], inner[1] - end[1], tip[0] - end[0], tip[1] - end[1]]
        const facing = (px * qx + py * qy) / (Math.hypot(px, py) * Math.hypot(qx, qy) || 1)
        const hosted = tracks.some(third => third !== track && third !== other && third.net === track.net && third.layer === track.layer && third.width >= Math.max(track.width, other.width) - TOUCH && onTrack(third, end))
        if (Math.abs(track.width - other.width) > TOUCH && facing < -0.5 && !hosted && !(track.locked && other.locked)) found.push({ kind: 'step', at: end, ids: [track.id, other.id] })
        if (!hosted && facing > 1e-3) found.push({ kind: 'acute', at: end, ids: [track.id, other.id] })
      }
    }
  }
  return found
}

const onTrack = (track, point) => legsOf(track).some(([a, b]) => segmentDistance(point, a, b) <= TOUCH)

function atEnd(track, point) {
  if (lengthOf(track.points[0], point) <= TOUCH) return track.points[1]
  return lengthOf(track.points.at(-1), point) <= TOUCH ? track.points.at(-2) : null
}

const LABELS = {
  angle: 'runs off the 45 degree angles',
  jog: 'has a tiny jog',
  acute: 'turns sharper than 90 degrees',
  center: 'misses the pad center',
  step: 'changes width in the middle of a run',
  poke: 'pokes out past a thinner track'
}

export function copperQuality(pcb, pads, zones = fanoutZones(pcb, pads)) {
  const tracks = (pcb.tracks || []).filter(track => track.points?.length > 1)
  const all = [...tracks.flatMap(track => trackProblems(track, pads).map(item => ({ ...item, ids: [track.id] }))), ...jointProblems(tracks, pads)]
  const netOf = new Map(tracks.map(track => [track.id, track.net]))
  return all.filter(({ kind, at }) => !['step', 'poke'].includes(kind) || !inFanout(zones, at)).map(item => ({ ...item, net: netOf.get(item.ids[0]) || '', text: `Track ${item.ids.join(' and ')} ${LABELS[item.kind]}${item.pad ? ` of ${item.pad}` : ''} at ${spot(item.at)}` }))
}

export function qualityTotals(found) {
  const totals = Object.fromEntries(Object.keys(LABELS).map(kind => [kind, 0]))
  for (const item of found) totals[item.kind]++
  return totals
}
