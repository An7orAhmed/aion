import { boardPads, padDimensions, segSegDistance, segmentToPadDistance } from './core.js'
import { classOf, isGround } from './netclass.js'
import { netSegments } from './paths.js'
import { show } from './signals.js'

const TOP = [15, 30, 50, 100, 150, 170, 250, 300, 500]
const SPACING = {
  inner: [[0.05, 0.05, 0.1, 0.1, 0.2, 0.2, 0.2, 0.2, 0.25], 0.0025],
  bare: [[0.1, 0.1, 0.64, 0.64, 0.64, 1.25, 1.25, 1.25, 2.5], 0.005],
  high: [[0.1, 0.1, 0.64, 1.5, 3.2, 3.2, 6.4, 12.5, 12.5], 0.025],
  mask: [[0.075, 0.075, 0.3, 0.3, 0.8, 0.8, 0.8, 0.8, 1.6], 0.00305],
  coated: [[0.075, 0.075, 0.13, 0.13, 0.4, 0.4, 0.4, 0.4, 0.8], 0.00305]
}
const WET = [[50, 1.9], [63, 2], [80, 2.1], [100, 2.2], [125, 2.4], [160, 2.5], [200, 3.2], [250, 4], [320, 5], [400, 6.3], [500, 8], [630, 10], [800, 12.5]]
const HIGH_PLACE = 3050
const ROOM = 25
const DAMP = 85
const SAFE_VOLTS = 30
const SHOWN = 12
const NAMED = /^\+?(\d+)v(\d*)(_|$)/i
const DANGEROUS = /^(hv|ac|mains|line|neutral|hot|phase|bus)([_\d]|$)/i

export function dewPoint(celsius, humidity) {
  const part = Math.log(humidity / 100) + 17.62 * celsius / (243.12 + celsius)
  return 243.12 * part / (17.62 - part)
}

export function spacingFor(volts, place) {
  const [row, slope] = SPACING[place]
  const index = TOP.findIndex(top => volts <= top)
  return index < 0 ? row.at(-1) + (volts - 500) * slope : row[index]
}

export function wetSpacing(volts) {
  const index = WET.findIndex(([top]) => volts <= top)
  if (index === 0) return volts === 50 ? 1.9 : 0
  if (index < 0) return volts / 800 * 12.5
  const [[low, from], [high, to]] = [WET[index - 1], WET[index]]
  return from + (to - from) * (volts - low) / (high - low)
}

export function voltsOf(pcb, net) {
  const own = classOf(pcb, net)?.voltage
  if (own > 0) return own
  if (isGround(net)) return 0
  const named = NAMED.exec(net)
  return named ? Number(`${named[1]}.${named[2] || 0}`) : null
}

function shapesOf(pcb, pours) {
  const flat = (net, layer, kind, a, b, half, id) => ({ net, layer, kind, a, b, half, id, low: [Math.min(a[0], b[0]) - half, Math.min(a[1], b[1]) - half], high: [Math.max(a[0], b[0]) + half, Math.max(a[1], b[1]) + half] })
  const nets = [...new Set((pcb.tracks || []).map(({ net }) => net).filter(Boolean))]
  const layers = [...new Set(['F.Cu', 'B.Cu', ...(pcb.tracks || []).map(({ layer }) => layer), ...pours.map(({ pour }) => pour.layer)])]
  const partIds = new Map((pcb.parts || []).map(({ ref, id }) => [ref, id]))
  return [
    ...nets.flatMap(net => netSegments(pcb, net)).map(({ net, layer, from, to, width, id }) => flat(net, layer, 'track', from, to, width / 2, id)),
    ...(pcb.vias || []).filter(({ net }) => net).flatMap(({ net, x, y, size, id }) => layers.map(layer => flat(net, layer, 'via', [x, y], [x, y], size / 2, id))),
    ...boardPads(pcb).filter(({ net }) => net).flatMap(pad => pad.layers.filter(layer => layers.includes(layer)).map(layer => ({ net: pad.net, layer, kind: 'pad', pad, id: partIds.get(pad.ref), low: [pad.x - pad.rw / 2, pad.y - pad.rh / 2], high: [pad.x + pad.rw / 2, pad.y + pad.rh / 2] }))),
    ...pours.flatMap(({ pour, rings }) => rings.flatMap(ring => ring.map((point, index) => flat(pour.net, pour.layer, 'pour', ring[(index + ring.length - 1) % ring.length], point, 0, pour.id))))
  ]
}

function distance(one, other) {
  if (one.pad && other.pad) return Math.hypot(...[0, 1].map(axis => Math.max(0, one.low[axis] - other.high[axis], other.low[axis] - one.high[axis])))
  if (one.pad) return distance(other, one)
  if (other.pad) return Math.max(0, segmentToPadDistance(one.a, one.b, other.pad) - one.half)
  return Math.max(0, segSegDistance(one.a, one.b, other.a, other.b) - one.half - other.half)
}

export function checkHumidity(pcb, { pours }, environment) {
  const [rows, issues, missing] = [[], [], []]
  const { humidity, coated, altitude, temps } = environment
  const isKnown = Number.isFinite(humidity)
  if (!isKnown) missing.push('No humidity set. Use env <pcb> --humidity 60, and --coated yes for a coated board')
  const dew = isKnown && humidity > 0 ? dewPoint(ROOM, humidity) : -Infinity
  const isWet = isKnown && !coated && (dew > temps[0] || humidity >= DAMP)
  if (isWet) issues.push({ level: 'warn', text: `Humidity: ${humidity >= DAMP ? `${humidity}% lets water films grow` : `a board at ${temps[0]}°C gets wet in ${ROOM}°C air with ${humidity}%, dew starts at ${show(dew)}°C`}, coat it or let it warm up before power`, ids: [] })
  const nets = new Set([...(pcb.tracks || []).map(({ net }) => net), ...Object.keys(pcb.nets || {})].filter(Boolean))
  const volts = new Map([...nets].map(net => [net, voltsOf(pcb, net)]))
  const silent = [...nets].filter(net => volts.get(net) === null && DANGEROUS.test(net))
  if (silent.length) missing.push(`Voltage nets without a number: ${silent.join(' ')}. Set --voltage on their class, the peak value`)
  const shapes = shapesOf(pcb, pours)
  const worst = new Map()
  for (const hot of shapes) {
    const own = volts.get(hot.net) || 0
    if (own <= SAFE_VOLTS) continue
    const isInner = hot.layer.startsWith('In')
    const wet = isWet && !isInner ? wetSpacing(own) : 0
    const reach = Math.max(wet, spacingFor(own, isInner ? 'inner' : coated ? 'coated' : altitude > HIGH_PLACE ? 'high' : 'bare'))
    for (const other of shapes) {
      if (other.net === hot.net || other.layer !== hot.layer || (volts.get(other.net) || 0) > own) continue
      if (other.low[0] > hot.high[0] + reach || other.low[1] > hot.high[1] + reach || other.high[0] < hot.low[0] - reach || other.high[1] < hot.low[1] - reach) continue
      const isCovered = [hot, other].every(({ kind }) => kind === 'track' || kind === 'pour')
      const place = isInner ? 'inner' : coated ? 'coated' : altitude > HIGH_PLACE ? 'high' : isCovered ? 'mask' : 'bare'
      const need = Math.max(wet, spacingFor(own, place))
      const gap = distance(hot, other)
      const key = [hot.net, other.net].sort().join('/')
      if (gap < need - 1e-3 && !(worst.get(key)?.short >= need - gap)) worst.set(key, { hot, other, own, gap, need, short: need - gap, isWetRule: wet >= need })
    }
  }
  const sameClass = ({ hot, other }) => (classOf(pcb, hot.net)?.name || 1) === (classOf(pcb, other.net)?.name || 2)
  for (const item of [...worst.values()].sort((a, b) => b.short - a.short)) {
    const { hot, other, own, gap, need, isWetRule } = item
    rows.push({ nets: [hot.net, other.net], volts: own, gap: show(gap), need: show(need) })
    issues.push({ level: sameClass(item) ? 'warn' : 'error', text: `Spacing ${hot.net} to ${other.net}: ${gap.toFixed(2)}mm on ${hot.layer} for ${own}V, needs ${need.toFixed(2)}mm${isWetRule ? ' when it gets wet, a coating helps' : ''}`, ids: [...new Set([hot.id, other.id].filter(Boolean))] })
  }
  return { rows: { ...(isKnown && { humidity, dew: Number.isFinite(dew) ? show(dew) : null, coated: Boolean(coated) }), spacing: rows.slice(0, SHOWN) }, issues, missing }
}
