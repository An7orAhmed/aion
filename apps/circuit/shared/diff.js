import { boardPads, defOf, round } from './core.js'
import { tessellateTrack, trackCornerRadius } from './geometry.js'
import { normalizePours } from './pour.js'

const TOLERANCE = 0.02
const MIN_LENGTH = 0.05
const PARALLEL = 0.99

const same = (a, b) => Math.abs(a - b) <= TOLERANCE
export const samePlace = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) <= TOLERANCE
export const sameData = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const mm = value => `${round(value)}mm`
export const lengthOf = segs => segs.reduce((sum, { a, b }) => sum + Math.hypot(b[0] - a[0], b[1] - a[1]), 0)

export function pairUp(before, after, matches) {
  const left = [...before]
  const pairs = []
  const added = []
  for (const item of after) {
    const index = left.findIndex(old => matches(old, item))
    if (index < 0) added.push(item)
    else pairs.push([left.splice(index, 1)[0], item])
  }
  return { pairs, added, removed: left }
}

const trackKey = track => JSON.stringify([track.layer, track.width, trackCornerRadius(track), track.points])

function trackPieces(track) {
  const points = tessellateTrack(track.points || [], trackCornerRadius(track))
  const segs = points.slice(1).map((b, index) => ({ a: points[index], b })).filter(({ a, b }) => a[0] !== b[0] || a[1] !== b[1])
  return { layer: track.layer, width: track.width, net: track.net || '', segs }
}

function withBounds(piece) {
  const xs = piece.segs.flatMap(({ a, b }) => [a[0], b[0]])
  const ys = piece.segs.flatMap(({ a, b }) => [a[1], b[1]])
  return { ...piece, x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
}

const apart = (a, b) => a.x0 > b.x1 + TOLERANCE || b.x0 > a.x1 + TOLERANCE || a.y0 > b.y1 + TOLERANCE || b.y0 > a.y1 + TOLERANCE

function coveredRange({ a, b }, other) {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const ux = (b[0] - a[0]) / length
  const uy = (b[1] - a[1]) / length
  const along = point => (point[0] - a[0]) * ux + (point[1] - a[1]) * uy
  const offset = point => (point[1] - a[1]) * ux - (point[0] - a[0]) * uy
  let [t0, t1, d0, d1] = [along(other.a), along(other.b), offset(other.a), offset(other.b)]
  if (Math.abs(t1 - t0) < PARALLEL * Math.hypot(other.b[0] - other.a[0], other.b[1] - other.a[1])) return null
  if (t0 > t1) [t0, t1, d0, d1] = [t1, t0, d1, d0]
  const slope = (d1 - d0) / (t1 - t0)
  let from = Math.max(0, t0)
  let to = Math.min(length, t1)
  if (Math.abs(slope) > 1e-9) {
    const edges = [(-TOLERANCE - d0) / slope + t0, (TOLERANCE - d0) / slope + t0].sort((x, y) => x - y)
    from = Math.max(from, edges[0])
    to = Math.min(to, edges[1])
  } else if (Math.abs(d0) > TOLERANCE) return null
  return to > from ? [from, to] : null
}

function splitSeg(seg, ranges) {
  const { a, b } = seg
  const length = Math.hypot(b[0] - a[0], b[1] - a[1])
  const point = t => [round(a[0] + (b[0] - a[0]) * t / length), round(a[1] + (b[1] - a[1]) * t / length)]
  const open = []
  const hit = []
  let cursor = 0
  for (const [from, to] of ranges.sort((x, y) => x[0] - y[0])) {
    if (from > cursor + TOLERANCE) open.push({ a: point(cursor), b: point(from) })
    if (to > cursor) hit.push({ a: point(Math.max(cursor, from)), b: point(to) })
    cursor = Math.max(cursor, to)
  }
  if (!ranges.length) open.push(seg)
  else if (cursor < length - TOLERANCE) open.push({ a: point(cursor), b })
  return { open, hit }
}

export function splitCopper(pieces, others, sameWidth) {
  const open = []
  const hit = []
  const bounded = others.filter(item => item.segs.length).map(withBounds)
  for (const piece of pieces) {
    if (!piece.segs.length) continue
    const box = withBounds(piece)
    const near = bounded.filter(item => item.layer === piece.layer && (!sameWidth || same(item.width, piece.width)) && !apart(box, item))
    const openSegs = []
    const hitSegs = []
    let oldWidth
    for (const seg of piece.segs) {
      const ranges = []
      for (const item of near) for (const other of item.segs) {
        const range = coveredRange(seg, other)
        if (!range) continue
        ranges.push(range)
        oldWidth ??= item.width
      }
      const parts = splitSeg(seg, ranges)
      openSegs.push(...parts.open)
      hitSegs.push(...parts.hit)
    }
    if (lengthOf(openSegs) >= MIN_LENGTH) open.push({ ...piece, segs: openSegs })
    if (lengthOf(hitSegs) >= MIN_LENGTH) hit.push({ ...piece, segs: hitSegs, oldWidth })
  }
  return { open, hit }
}

function diffTracks(before, after) {
  const oldKeys = new Set(before.map(trackKey))
  const newKeys = new Set(after.map(trackKey))
  const oldPieces = before.map(trackPieces)
  const newPieces = after.map(trackPieces)
  const freshPieces = newPieces.filter((_, index) => !oldKeys.has(trackKey(after[index])))
  const gonePieces = oldPieces.filter((_, index) => !newKeys.has(trackKey(before[index])))
  const fresh = splitCopper(freshPieces, oldPieces, true).open
  const gone = splitCopper(gonePieces, newPieces, true).open
  const { open: added, hit: changed } = splitCopper(fresh, gone, false)
  const { open: removed } = splitCopper(gone, fresh, false)
  const row = (type, piece, detail) => ({
    type, what: 'track', label: piece.net || 'Track', at: piece.segs[Math.floor(piece.segs.length / 2)].a, piece,
    detail: `${piece.layer} · ${detail} · ${lengthOf(piece.segs).toFixed(1)}mm`
  })
  return [
    ...added.map(piece => row('added', piece, mm(piece.width))),
    ...removed.map(piece => row('removed', piece, mm(piece.width))),
    ...changed.map(piece => row('changed', piece, `${round(piece.oldWidth)} → ${mm(piece.width)}`))
  ]
}

function partChanges(before, after, old, part) {
  const distance = Math.hypot(part.x - old.x, part.y - old.y)
  const turn = item => (((item.rot || 0) % 360) + 360) % 360
  const side = item => item.side === 'B' ? 'B' : 'F'
  const notes = []
  if (old.ref !== part.ref) notes.push(`${old.ref} → ${part.ref}`)
  if (distance > TOLERANCE) notes.push(`moved ${distance.toFixed(2)}mm`)
  if (turn(old) !== turn(part)) notes.push(`${turn(old)}° → ${turn(part)}°`)
  if (side(old) !== side(part)) notes.push(`side ${side(old)} → ${side(part)}`)
  if (Boolean(old.mirror) !== Boolean(part.mirror)) notes.push('mirrored')
  if (old.footprint !== part.footprint) notes.push(`${old.footprint} → ${part.footprint}`)
  else if (!sameData(defOf(before, old)?.pads, defOf(after, part)?.pads)) notes.push('pads')
  const reshaped = notes.length > (old.ref !== part.ref ? 1 : 0)
  if ((old.value || '') !== (part.value || '')) notes.push(`${old.value || 'no value'} → ${part.value || 'no value'}`)
  if (!sameData(old.refPos, part.refPos)) notes.push('label')
  return { notes, reshaped }
}

function diffParts(before, after) {
  const byRef = pairUp(before.parts, after.parts, (old, part) => old.ref === part.ref)
  const renamed = pairUp(byRef.removed, byRef.added, (old, part) => old.footprint === part.footprint && samePlace(old, part))
  const pairs = [...byRef.pairs, ...renamed.pairs]
  const row = (type, part, detail, extra) => ({ type, what: 'part', label: part.ref, detail, at: [part.x, part.y], part, ...extra })
  const changed = pairs.flatMap(([old, part]) => {
    const { notes, reshaped } = partChanges(before, after, old, part)
    return notes.length ? [row('changed', part, notes.join(' · '), { old, reshaped })] : []
  })
  const rows = [
    ...renamed.added.map(part => row('added', part, part.value || part.footprint)),
    ...renamed.removed.map(part => row('removed', part, part.value || part.footprint)),
    ...changed
  ]
  return { rows, pairs }
}

const isAutoNet = name => /^N\d+$/.test(name)

function sameNet(before, after, from, to) {
  if (from === to) return true
  return isAutoNet(from) && isAutoNet(to) && sameData([...before.nets[from]].sort(), [...after.nets[to]].sort())
}

function diffNets(before, after, pairs) {
  const newRef = new Map(pairs.map(([old, part]) => [old.ref, part.ref]))
  const oldNets = new Map(boardPads(before).filter(pad => newRef.has(pad.ref)).map(pad => [`${newRef.get(pad.ref)}.${pad.num}`, pad.net]))
  const groups = new Map()
  for (const pad of boardPads(after)) {
    const from = oldNets.get(pad.key)
    if (from === undefined || sameNet(before, after, from, pad.net)) continue
    const key = JSON.stringify([from, pad.net])
    if (!groups.has(key)) groups.set(key, { from, to: pad.net, pads: [] })
    groups.get(key).pads.push(pad)
  }
  return [...groups.values()].map(({ from, to, pads }) => ({
    type: 'changed', what: 'net', label: `${from || 'no net'} → ${to || 'no net'}`,
    detail: [...new Set(pads.map(pad => pad.key))].join(' '), at: [pads[0].x, pads[0].y], pads
  }))
}

function diffVias(before, after) {
  const { pairs, added, removed } = pairUp(before, after, samePlace)
  const size = via => `${round(via.size)}/${mm(via.drill)}`
  const row = (type, via, detail = size(via)) => ({ type, what: 'via', label: via.net || 'Via', detail, at: [via.x, via.y], via })
  return [
    ...added.map(via => row('added', via)),
    ...removed.map(via => row('removed', via)),
    ...pairs.filter(([old, via]) => !same(old.size, via.size) || !same(old.drill, via.drill)).map(([old, via]) => row('changed', via, `${size(old)} → ${size(via)}`))
  ]
}

export function diffTexts(before, after, what = 'text', key = 'text') {
  const equal = pairUp(before, after, (old, note) => old[key] === note[key] && samePlace(old, note) && old.size === note.size)
  const { pairs, added, removed } = pairUp(equal.removed, equal.added, (old, note) => old[key] === note[key] || samePlace(old, note))
  const row = (type, note, detail = '', old) => ({ type, what, label: note[key], detail, at: [note.x, note.y], note, old })
  const describe = (old, note) => [old[key] !== note[key] && `was ${old[key]}`, !samePlace(old, note) && 'moved', old.size !== note.size && 'size'].filter(Boolean).join(' · ')
  return [
    ...added.map(note => row('added', note)),
    ...removed.map(note => row('removed', note)),
    ...pairs.map(([old, note]) => row('changed', note, describe(old, note), old))
  ]
}

function diffBoard(before, after) {
  const center = [after.outline.x + after.outline.w / 2, after.outline.y + after.outline.h / 2]
  const shape = ({ x, y, w, h, radius, notches, points }) => [x, y, w, h, radius, notches, points]
  const size = ({ w, h }) => `${round(w)} × ${mm(h)}`
  const rows = sameData(shape(before.outline), shape(after.outline)) ? [] : [{
    type: 'changed', what: 'outline', label: 'Board', at: center, old: before.outline, outline: after.outline,
    detail: size(before.outline) === size(after.outline) ? 'shape' : `${size(before.outline)} → ${size(after.outline)}`
  }]
  const { pairs, added, removed } = pairUp(normalizePours(before), normalizePours(after), (old, pour) => old.layer === pour.layer && old.net === pour.net && (old.points || pour.points ? old.id === pour.id : true))
  const settings = ({ id, ...rest }) => rest
  const row = (type, pour, detail = '') => ({ type, what: 'pour', label: `${pour.points ? 'Zone' : 'Pour'} ${pour.net}`, detail: [pour.layer, detail].filter(Boolean).join(' · '), at: pour.points?.[0] || center })
  return [
    ...rows,
    ...added.map(pour => row('added', pour)),
    ...removed.map(pour => row('removed', pour)),
    ...pairs.filter(([old, pour]) => !sameData(settings(old), settings(pour))).map(([, pour]) => row('changed', pour, 'settings'))
  ]
}

export function diffBoards(before, after) {
  const { rows, pairs } = diffParts(before, after)
  return [
    ...diffBoard(before, after),
    ...rows,
    ...diffNets(before, after, pairs),
    ...diffTracks(before.tracks || [], after.tracks || []),
    ...diffVias(before.vias || [], after.vias || []),
    ...diffTexts(before.texts || [], after.texts || [])
  ]
}
