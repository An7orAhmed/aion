import { atTemperature, hasReturn, lineAt } from './crosssection.js'
import { coupling } from './fieldsolver.js'
import { classOf, isGround, isPower } from './netclass.js'
import { netSegments } from './paths.js'
import { lengthOf, pairsOf, samplesOf, show } from './signals.js'

const REACH = 2
const SLANT = 0.35
const TYPICAL_RISE = 1
const USUAL_LIMIT = 10
const DANGER = 25
const SHOWN = 12
const STACKED = 5
const STEPS = [0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.75, 1, 1.5, 2, 3]

const stepDown = gap => STEPS.findLast(step => step <= gap + 1e-6) || gap
const stepUp = gap => gap ? STEPS.find(step => step >= gap - 1e-6) || null : null
const isSignal = net => !isPower(net) && !isGround(net)
const plain = names => `${names.slice(0, 8).join(' ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`

function nearestOn({ at: [x, y], normal }, segment) {
  const length = lengthOf(segment)
  const [ux, uy] = [(segment.to[0] - segment.from[0]) / length, (segment.to[1] - segment.from[1]) / length]
  if (Math.abs(ux * normal[0] + uy * normal[1]) > SLANT) return null
  const along = (x - segment.from[0]) * ux + (y - segment.from[1]) * uy
  if (along < -0.5 || along > length + 0.5) return null
  const at = [segment.from[0] + ux * along, segment.from[1] + uy * along]
  const offset = [at[0] - x, at[1] - y]
  return { at, offset, away: Math.hypot(...offset), net: segment.net, width: segment.width, layer: segment.layer }
}

function boxesOf(segments) {
  return segments.map(segment => ({
    segment,
    low: [0, 1].map(axis => Math.min(segment.from[axis], segment.to[axis]) - segment.width / 2),
    high: [0, 1].map(axis => Math.max(segment.from[axis], segment.to[axis]) + segment.width / 2)
  }))
}

function guardOf(space, sample, partner, gap) {
  const direction = partner.offset.map(value => value / partner.away)
  const pour = space.planes.gapTo(sample.layer, sample.at, direction, null)
  const guard = pour && pour - sample.width / 2
  return guard && guard > 0 && guard < gap / 2 ? guard : null
}

function runsOf(space, net, boxes) {
  const runs = new Map()
  const stacked = new Map()
  const layerIndex = Object.fromEntries(space.stackup.layers.map(({ name }, index) => [name, index]))
  for (const sample of samplesOf(space.graph(net).segments)) {
    const reach = REACH + sample.width / 2
    const [x, y] = sample.at
    const best = new Map()
    for (const { segment, low, high } of boxes) {
      if (segment.net === net || x < low[0] - reach || y < low[1] - reach || x > high[0] + reach || y > high[1] + reach) continue
      const steps = Math.abs(layerIndex[segment.layer] - layerIndex[sample.layer])
      if (steps > 1) continue
      const found = nearestOn(sample, segment)
      if (!found) continue
      if (steps) {
        if (found.away < (sample.width + segment.width) / 2) stacked.set(segment.net, (stacked.get(segment.net) || 0) + sample.length)
        continue
      }
      const gap = found.away - (found.width + sample.width) / 2
      if (gap > 0.02 && gap < REACH && !(best.get(segment.net)?.gap <= gap)) best.set(segment.net, { ...found, gap })
    }
    for (const [other, partner] of best) runs.set(other, [...(runs.get(other) || []), { sample, partner }])
  }
  return { runs, stacked }
}

function noiseFrom(space, runs, rise, celsius) {
  let [near, strongest, far, length, bare] = [0, 0, 0, 0, 0]
  for (const { sample, partner } of runs) {
    length += sample.length
    const line = lineAt(space, sample, partner)
    if (!hasReturn(line)) {
      bare += sample.length
      continue
    }
    const guard = guardOf(space, sample, partner, partner.gap)
    const [left, right] = [line.left, line.right].map(stepUp).sort((a, b) => (a || Infinity) - (b || Infinity))
    const pair = coupling(atTemperature({ ...line, isRough: true, width: Math.round((sample.width + partner.width) * 10) / 20 || line.width, left, right, pair: stepDown(partner.gap), ...(guard && { guard: Math.min(stepDown(guard), stepDown(partner.gap) / 2.5) }) }, celsius))
    strongest = Math.max(strongest, pair.near)
    near += pair.near * Math.min(1, 2 * pair.psPerMm * sample.length / rise / 1000)
    far += pair.farPs * sample.length
  }
  return { length, bare, percent: 100 * (Math.min(near, strongest) + Math.min(0.5, Math.abs(far) / rise / 2000)) }
}

export function checkCrosstalk(pcb, space) {
  const [rows, issues, missing] = [[], [], []]
  const nets = space.routed.filter(isSignal)
  const boxes = boxesOf(nets.flatMap(net => netSegments(pcb, net)))
  const partnerOf = new Map(pairsOf(nets).pairs.flatMap(([one, other]) => [[one, other], [other, one]]))
  const celsius = Math.max(...space.temps)
  const [unknown, open, seen] = [new Set(), new Set(), new Set()]
  for (const net of nets) {
    const { runs, stacked } = runsOf(space, net, boxes)
    const rule = classOf(pcb, net)
    const limit = rule?.noise || USUAL_LIMIT
    const from = [...runs].filter(([other]) => partnerOf.get(net) !== other).map(([other, list]) => {
      const rise = classOf(pcb, other)?.rise
      return { other, isKnown: rise > 0, ...noiseFrom(space, list, rise > 0 ? rise : TYPICAL_RISE, celsius) }
    }).sort((a, b) => b.percent - a.percent)
    for (const { other, bare, length } of from) if (bare > STACKED && bare > length / 2) open.add([net, other].sort().join('/'))
    for (const [other, length] of stacked) {
      const key = [net, other].sort().join('/')
      if (length < STACKED || seen.has(key) || partnerOf.get(net) === other) continue
      seen.add(key)
      issues.push({ level: 'warn', text: `Crosstalk ${net}: runs ${show(length)}mm right over ${other} on the next layer, cross at 90° or move one`, ids: space.idsOf([net, other]) })
    }
    const solved = from.filter(({ bare, length }) => bare <= length / 2)
    if (!solved.length) continue
    const sum = list => list.reduce((all, { percent }) => all + percent, 0)
    const [sure, all] = [sum(solved.filter(({ isKnown }) => isKnown)), sum(solved)]
    rows.push({ net, percent: show(all), from: solved.slice(0, 3).map(({ other }) => other), length: show(solved[0].length), ...(solved.some(({ isKnown }) => !isKnown) && { assumed: `${TYPICAL_RISE}ns edges` }) })
    if (sure > limit) issues.push({ level: rule?.noise || sure > DANGER ? 'error' : 'warn', text: `Crosstalk ${net}: ${show(sure)}% of the swing from ${solved.filter(({ isKnown }) => isKnown).slice(0, 3).map(({ other }) => other).join(' ')}, limit ${limit}%, move them apart or put ground between`, ids: space.idsOf([net, solved[0].other]) })
    else if (all > limit) unknown.add(net)
  }
  if (unknown.size) missing.push(`Crosstalk can pass its limit with ${TYPICAL_RISE}ns edges on ${plain([...unknown])}. Set --rise in ns on the class of the nets beside them`)
  if (open.size) missing.push(`Crosstalk cannot be solved without ground near ${plain([...open])}`)
  return { rows: rows.sort((a, b) => b.percent - a.percent).slice(0, SHOWN), issues, missing }
}
