import { check, round } from './core.js'
import { netLengths } from './lengths.js'
import { classOf, matchesNet } from './netclass.js'

const HEIGHTS = [1, 1.5, 2, 3, 4, 6]
const MARGIN = 1
const EXACT = 0.01
const MAX_CHECKS = 60

const legsOf = ({ points }) => points.slice(1).map((to, index) => ({ index, from: points[index], to, length: Math.hypot(to[0] - points[index][0], to[1] - points[index][1]) }))

function meander({ from, to, length }, { count, height, pitch, side, start }) {
  const [ux, uy] = [(to[0] - from[0]) / length, (to[1] - from[1]) / length]
  const at = (along, out) => [from[0] + ux * along - uy * out * side, from[1] + uy * along + ux * out * side].map(round)
  const points = []
  for (let bump = 0; bump < count; bump++) {
    const x = start + bump * pitch * 2
    points.push(at(x, 0), at(x, height), at(x + pitch, height), at(x + pitch, 0))
  }
  return points
}

const problems = design => check(design, { passes: 1 }).filter(issue => issue.level === 'error' || issue.text.startsWith('Unrouted')).length

export function lengthenNet(pcb, net, goal) {
  const lengthNow = () => netLengths(pcb).get(net) || 0
  const start = lengthNow()
  if (!start) throw new Error(`No track on ${net}`)
  const missing = goal - start
  if (missing <= EXACT) return { net, from: start, to: start, ok: true }
  const before = problems(pcb)
  let checks = 0
  const legs = pcb.tracks.filter(track => track.net === net && !track.hand && !track.locked).flatMap(track => legsOf(track).map(leg => ({ track, leg }))).sort((a, b) => b.leg.length - a.leg.length)
  for (const { track, leg } of legs) {
    const pitch = Math.max(track.width * 3, track.width + 0.3)
    const room = Math.floor((leg.length - 2 * MARGIN + pitch) / (2 * pitch))
    const plans = HEIGHTS.map(height => ({ height, count: Math.ceil(missing / (2 * height)) })).filter(({ count }) => count > 0 && count <= room).sort((a, b) => a.count * a.height - b.count * b.height || a.height - b.height)
    for (const { height, count } of plans) for (const side of [1, -1]) for (const spot of [0.5, 0, 1]) {
      if (++checks > MAX_CHECKS) return { net, from: start, to: start, ok: false }
      const spare = leg.length - 2 * MARGIN - (2 * count - 1) * pitch
      const old = track.points
      const place = size => {
        track.points = [...old.slice(0, leg.index + 1), ...meander(leg, { count, height: size, pitch, side, start: MARGIN + spare * spot }), ...old.slice(leg.index + 1)]
        return lengthNow()
      }
      let [low, high] = [0.05, height * 1.6]
      if (place(high) >= goal) {
        while (high - low > 0.001) {
          const middle = (low + high) / 2
          if (place(middle) < goal) low = middle
          else high = middle
        }
        const length = place(high)
        if (Math.abs(length - goal) < 0.05 && problems(pcb) <= before) return { net, track: track.id, from: start, to: length, ok: true }
      }
      track.points = old
    }
  }
  return { net, from: start, to: start, ok: false }
}

export function tuneClass(pcb, name) {
  const rule = pcb.classes?.[name]
  if (!rule) throw new Error(`No class ${name}`)
  const lengths = [...netLengths(pcb)].filter(([net]) => rule.nets.some(pattern => matchesNet(pattern, net)) && classOf(pcb, net)?.name === name)
  if (lengths.length < 2) throw new Error(`${name} needs two routed nets or more`)
  const goal = Math.max(...lengths.map(([, length]) => length))
  return lengths.map(([net]) => lengthenNet(pcb, net, goal))
}
