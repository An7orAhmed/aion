import { hasReturn, lineAt, solveAt } from './crosssection.js'
import { outlineProbe } from './geometry.js'
import { classOf, isGround, isPower } from './netclass.js'
import { FAST, clocksOf, samplesOf, show } from './signals.js'

const LIGHT = 299792458
const FACTOR = 2 * 1.316e-14
const RANGE = 3
const LOAD_PF = 10
const TOP_HZ = 1e9
const BOTTOM_HZ = 30e6
const LIMITS = [[88e6, 100], [216e6, 150], [960e6, 200], [Infinity, 500]]
const NEAR_LIMIT = 6
const EDGE = 1
const STITCH = 3
const BARE = 1

const decibel = value => 20 * Math.log10(value)
export const limitAt = hertz => LIMITS.find(([top]) => hertz <= top)[1]

export function loopField({ hertz, amps, area, range = RANGE }) {
  return FACTOR * hertz ** 2 * amps * area / range * 1e6
}

export function emission({ clock, rise, swing, parts, ohms, psPerMm }) {
  const total = parts.reduce((sum, { length }) => sum + length, 0)
  const loop = parts.reduce((sum, { length, height }) => sum + length * height, 0) / 1e6
  const farads = (total * psPerMm / ohms + LOAD_PF) * 1e-12
  let worst = null
  for (let order = 1; order * clock * 1e6 <= TOP_HZ; order++) {
    const hertz = order * clock * 1e6
    if (hertz < BOTTOM_HZ) continue
    const volts = 2 * swing / (Math.PI * order) * Math.min(1, 1 / (Math.PI * hertz * rise * 1e-9)) / Math.SQRT2
    const amps = volts * Math.min(1 / ohms, 2 * Math.PI * hertz * farads)
    const field = loopField({ hertz, amps, area: loop * Math.min(1, LIGHT / hertz / 4 / (total / 1000)) })
    const over = decibel(field / limitAt(hertz))
    if (!worst || over > worst.over) worst = { hertz, field, over }
  }
  return worst
}

const heightOf = line => {
  const planes = [line.below, line.above].filter(side => side?.plane).map(({ h }) => h + line.copper / 2)
  const sides = [line.left, line.right].filter(Boolean).map(gap => gap + line.width / 2)
  return Math.min(...planes, ...sides)
}

export function checkEmc(pcb, pads, space) {
  const [rows, issues, missing] = [[], [], []]
  const report = (level, net, text) => issues.push({ level, text: `EMC ${net}: ${text}`, ids: space.idsOf([net]) })
  const fast = space.routed.filter(net => !isPower(net) && !isGround(net) && (FAST.test(net) || classOf(pcb, net)?.rise > 0 || classOf(pcb, net)?.clock > 0))
  const edge = outlineProbe(pcb.outline)
  const grounds = [...(pcb.vias || []).filter(({ net }) => isGround(net)), ...pads.filter(pad => pad.drill && isGround(pad.net))]
  const groundLayers = new Set((pcb.pours || []).filter(({ net }) => isGround(net)).map(({ layer }) => layer)).size
  const silent = []
  for (const net of fast) {
    const rule = classOf(pcb, net) || {}
    const samples = samplesOf(space.graph(net).segments).map(sample => ({ ...sample, line: lineAt(space, sample) }))
    const total = samples.reduce((sum, { length }) => sum + length, 0)
    if (!total) continue
    const bare = samples.filter(({ line }) => !hasReturn(line)).reduce((sum, { length }) => sum + length, 0)
    const split = groundLayers && space.stackup.layers.length > 1 && (Number(pcb.layers) || 2) > 1 ? samples.filter(({ line }) => line && !line.below.plane && !line.above?.plane).reduce((sum, { length }) => sum + length, 0) : bare
    if (split > BARE) report('warn', net, `${show(split)} of ${show(total)}mm has no ground under it, the return current makes a big loop`)
    const close = Math.min(...samples.map(({ at, width }) => edge(...at) - width / 2))
    if (close < EDGE) report('warn', net, `${show(Math.max(0, close))}mm from the board edge, keep ${EDGE}mm`)
    if (groundLayers > 1) for (const via of (pcb.vias || []).filter(item => item.net === net)) {
      const away = Math.min(...grounds.map(item => Math.hypot(item.x - via.x, item.y - via.y)))
      if (away > STITCH) report('warn', net, `changes layer at ${show(via.x)},${show(via.y)} with no ground via within ${STITCH}mm`)
    }
    const isClock = clocksOf([net]).length > 0
    const hasClock = rule.clock > 0 && (isClock || !clocksOf(space.groups.find(({ rule: own }) => own.name === rule.name)?.nets || []).length)
    if (!isClock && !hasClock) continue
    if (!(rule.clock > 0 && rule.rise > 0 && rule.swing > 0)) {
      silent.push(net)
      continue
    }
    const solid = samples.filter(({ line }) => hasReturn(line))
    if (bare > BARE || !solid.length) {
      missing.push(`Emission of ${net} has no ground to return in`)
      continue
    }
    const { ohms, psPerMm } = solveAt(solid[Math.floor(solid.length / 2)].line)
    const worst = emission({ ...rule, ohms, psPerMm, parts: solid.map(({ length, line }) => ({ length, height: heightOf(line) })) })
    if (!worst) continue
    rows.push({ net, MHz: show(worst.hertz / 1e6), 'uV/m': show(worst.field), limit: limitAt(worst.hertz), 'margin dB': show(-worst.over) })
    if (worst.over > -NEAR_LIMIT) report(worst.over > 0 ? 'error' : 'warn', net, `${show(worst.field)}µV/m at ${show(worst.hertz / 1e6)}MHz in ${RANGE}m, class B limit ${limitAt(worst.hertz)}, add a series resistor or make it shorter`)
  }
  if (silent.length) missing.push(`Emission needs --clock MHz, --rise ns and --swing V on the class of ${silent.join(' ')}`)
  return { rows, issues, missing }
}
