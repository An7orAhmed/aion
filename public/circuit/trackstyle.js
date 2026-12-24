import { copperLayers, fabRules, boardPads, boardState, segmentDistance } from './core.js'
import { tessellateTrack, trackCornerRadius } from './geometry.js'
import { cornerRadius, matchesNet, netStyle } from './netclass.js'
import { FREE, createObstacles } from './obstacles.js'

export const TRACK_STYLES = ['curved', 'straight', 'mixed']
const CURVE_SCALES = [1, 0.65, 0.35, 0.15, 0]
const STRAIGHT_RADII = [0, 0.1, 0.2, 0.4]

const distanceToPath = (point, path) => Math.min(...path.slice(1).map((end, index) => segmentDistance(point, path[index], end)))
const roundRadius = value => Math.round(value * 1000) / 1000

function jointsOf(pcb, pads, track, path) {
  const ends = pcb.tracks.filter(other => other !== track && other.net === track.net && other.layer === track.layer).flatMap(other => [other.points[0], other.points.at(-1)])
  const vias = (pcb.vias || []).filter(via => via.net === track.net).map(via => [via.x, via.y])
  const centers = pads.filter(pad => pad.net === track.net && pad.layers.includes(track.layer)).map(pad => [pad.x, pad.y])
  return [...ends, ...vias, ...centers].map(at => ({ at, away: distanceToPath(at, path) })).filter(({ away }) => away <= track.width / 2)
}

export function fitCorners(pcb, tracks = pcb.tracks, { clearance = fabRules(pcb).clearance } = {}) {
  const pads = boardPads(pcb)
  const obstacles = createObstacles(pcb, pads, clearance)
  const result = { changed: 0, curved: 0, straight: 0, limited: [] }
  for (const track of tracks) {
    if (!(track.points?.length > 1)) continue
    const wanted = cornerRadius(pcb, track.net, track.width, trackCornerRadius({ width: track.width }))
    const isCurved = netStyle(pcb, track.net, track.width) === 'curved'
    const old = trackCornerRadius(track)
    let radius = wanted
    if (track.points.length > 2) {
      const oldPath = tessellateTrack(track.points, old, 0.02)
      const joints = jointsOf(pcb, pads, track, oldPath)
      const layer = copperLayers(pcb).indexOf(track.layer)
      const isClear = path => obstacles.pathLevel(path, layer, track.width, track.net, {}) === FREE
      const holds = path => joints.every(({ at, away }) => distanceToPath(at, path) <= Math.max(away, track.width / 4) + 1e-3)
      const options = isCurved ? CURVE_SCALES.map(scale => roundRadius(wanted * scale)) : STRAIGHT_RADII
      const mustClear = isClear(oldPath)
      radius = options.find(option => {
        const path = tessellateTrack(track.points, option, 0.02)
        return holds(path) && (!mustClear || isClear(path))
      }) ?? old
      if (isCurved ? radius === 0 : radius > 0) result.limited.push(track.id)
      result[radius > 0 ? 'curved' : 'straight']++
      if (Math.abs(radius - old) > 1e-6) result.changed++
    }
    if (track.radius === radius) continue
    obstacles.remove(track.id)
    track.radius = radius
    obstacles.addTrack(track)
  }
  return result
}

const openCount = pcb => boardState(pcb, { pours: true }).ratsnest.length

export function setTrackStyle(pcb, style, { nets, radius, clearance } = {}) {
  if (!TRACK_STYLES.includes(style)) throw new Error(`Style is ${TRACK_STYLES.join(', ')}`)
  if (radius !== undefined && !(Number.isFinite(radius) && radius > 0)) throw new Error('Radius must be above 0')
  const saved = structuredClone({ trackStyle: pcb.trackStyle, netStyles: pcb.netStyles, trackRadius: pcb.trackRadius, tracks: pcb.tracks })
  const before = openCount(pcb)
  let tracks = pcb.tracks
  if (nets) {
    const known = new Set([...Object.keys(pcb.nets || {}), ...pcb.tracks.map(track => track.net)].filter(Boolean))
    const chosen = new Set(nets.flatMap(pattern => {
      const found = [...known].filter(net => matchesNet(pattern, net))
      if (!found.length) throw new Error(`No net ${pattern}`)
      return found
    }))
    const styles = Object.fromEntries(Object.entries(pcb.netStyles || {}).filter(([net]) => !chosen.has(net)))
    if (style !== 'mixed') for (const net of chosen) styles[net] = style
    pcb.netStyles = styles
    tracks = pcb.tracks.filter(track => chosen.has(track.net))
  } else {
    pcb.trackStyle = style
    delete pcb.netStyles
  }
  if (radius !== undefined) {
    pcb.trackRadius = radius
    tracks = pcb.tracks
  }
  if (!Object.keys(pcb.netStyles || {}).length) delete pcb.netStyles
  const result = fitCorners(pcb, tracks, { clearance })
  const after = openCount(pcb)
  if (after > before) {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete pcb[key]
      else pcb[key] = value
    }
    throw new Error(`Not changed, open nets would go from ${before} to ${after}`)
  }
  return result
}
