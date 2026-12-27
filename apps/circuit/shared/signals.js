import { segmentDistance } from './core.js'
import { atTemperature, hasReturn, lineAt, solveAt } from './crosssection.js'
import { widthFor } from './fieldsolver.js'
import { classOf } from './netclass.js'
import { longestPath, netGraph } from './paths.js'
import { between } from './stackup.js'

const SAMPLE = 1
const PAIR_REACH = 1.5
const LIGHT_PS = 3.33564
const HARMLESS = 0.1
const FAST = /(^|_)(usb|clk|sck|sclk|mclk|ant|rf|eth|rmii|ddr|dqs|mipi|hdmi|lvds|pcie)(_|\d|$)/i
const LIMITS = ['impedance', 'diff', 'rise', 'skew', 'clock']
const TAIL = /(_?)(DP|DM|P|N|\+|-)$/i

const show = value => Math.round(value * 100) / 100
const spot = ([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`
const lengthOf = ({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1])

export function pairsOf(nets) {
  const groups = new Map()
  for (const net of nets) if (TAIL.test(net)) {
    const base = net.replace(TAIL, '').toLowerCase()
    groups.set(base, [...(groups.get(base) || []), net])
  }
  const pairs = [...groups.values()].filter(group => group.length === 2)
  return { pairs, single: nets.filter(net => !pairs.flat().includes(net)) }
}

function samplesOf(segments) {
  const samples = []
  for (const segment of segments) {
    const length = lengthOf(segment)
    const [ux, uy] = [(segment.to[0] - segment.from[0]) / length, (segment.to[1] - segment.from[1]) / length]
    const count = Math.max(1, Math.round(length / SAMPLE))
    for (let part = 0; part < count; part++) {
      const along = length * (part + 0.5) / count
      samples.push({ id: segment.id, net: segment.net, layer: segment.layer, width: segment.width, at: [segment.from[0] + ux * along, segment.from[1] + uy * along], normal: [-uy, ux], length: length / count })
    }
  }
  return samples
}

function partnerOf({ layer, at: [x, y], width }, segments) {
  let best = null
  for (const segment of segments) {
    if (segment.layer !== layer) continue
    const away = segmentDistance([x, y], segment.from, segment.to)
    if (best && away >= best.away) continue
    const length = lengthOf(segment)
    const ratio = Math.max(0, Math.min(1, ((x - segment.from[0]) * (segment.to[0] - segment.from[0]) + (y - segment.from[1]) * (segment.to[1] - segment.from[1])) / length ** 2))
    const at = [segment.from[0] + (segment.to[0] - segment.from[0]) * ratio, segment.from[1] + (segment.to[1] - segment.from[1]) * ratio]
    best = { away, at, net: segment.net, width: segment.width, offset: [at[0] - x, at[1] - y] }
  }
  const gap = best && best.away - (best.width + width) / 2
  return gap > 0.02 && gap < PAIR_REACH ? { ...best, gap } : null
}

function impedanceOf(space, net, rule, partnerSegments, temps) {
  const isPair = Boolean(partnerSegments)
  const target = isPair ? rule.diff : rule.impedance
  const tolerance = (rule.tolerance || 10) / 100
  const samples = samplesOf(space.graph(net).segments).map(sample => {
    const partner = isPair ? partnerOf(sample, partnerSegments) : null
    return { ...sample, partner, line: lineAt(space, sample, partner) }
  })
  const total = samples.reduce((sum, { length }) => sum + length, 0)
  if (!total) return null
  const setups = temps.map(celsius => {
    const list = samples.map(sample => {
      const { ohms, psPerMm } = solveAt(atTemperature(sample.line, celsius))
      return { ...sample, ohms: ohms && (isPair && !sample.partner ? 2 * ohms : ohms), psPerMm }
    })
    const solid = list.filter(({ ohms }) => ohms)
    const off = list.filter(({ ohms }) => !ohms || Math.abs(ohms / target - 1) > tolerance)
    const sum = items => items.reduce((all, { length }) => all + length, 0)
    const middle = solid.length ? sum(solid) / solid.reduce((all, { ohms, length }) => all + length / ohms, 0) : null
    return { celsius, ohms: middle, low: Math.min(...solid.map(({ ohms }) => ohms)), high: Math.max(...solid.map(({ ohms }) => ohms)), off, offLength: sum(off), bare: sum(list.filter(({ ohms }) => !ohms)), psPerMm: list[0].psPerMm }
  })
  const worst = setups.reduce((bad, setup) => setup.offLength > bad.offLength ? setup : bad)
  const allowed = rule.rise ? rule.rise * 1000 * HARMLESS / worst.psPerMm : total * HARMLESS
  const row = { net, kind: isPair ? 'pair' : 'single', target, tolerance: `${show(tolerance * 100)}%`, length: show(total), setups: setups.map(({ celsius, ohms, low, high }) => ({ celsius, ohms: ohms && show(ohms), low: ohms && show(low), high: ohms && show(high) })), off: show(worst.offLength), ok: worst.offLength <= allowed + 1e-6 }
  if (row.ok) return { row, issues: [] }
  const bad = worst.off.reduce((most, item) => item.length > most.length && item.ohms ? item : most, worst.off.find(({ ohms }) => ohms) || worst.off[0])
  const ids = [...new Set(worst.off.map(({ id }) => id))]
  const width = bad.line && hasReturn(bad.line) ? widthFor(target, bad.line) : null
  const advice = !bad.ohms ? 'no ground plane under it' : width ? `use width ${width.toFixed(2)}mm` : 'no width fits, bring the ground closer or change the gap'
  return { row: { ...row, ...(width && { width: show(width) }) }, issues: [{ level: 'error', text: `Impedance ${net}: ${bad.ohms ? `${show(bad.ohms)}Ω` : 'open return path'} at ${spot(bad.at)}, wanted ${target}Ω ±${show(tolerance * 100)}%, ${show(worst.offLength)} of ${show(total)}mm off at ${worst.celsius}°C, ${advice}`, ids }] }
}

function delayOf(space, net, celsius) {
  const known = new Map()
  const perMm = piece => {
    const length = lengthOf(piece)
    const at = [(piece.from[0] + piece.to[0]) / 2, (piece.from[1] + piece.to[1]) / 2]
    const key = [piece.layer, piece.width, Math.round(at[0]), Math.round(at[1])].join()
    if (!known.has(key)) known.set(key, solveAt(atTemperature(lineAt(space, { ...piece, at, normal: [(piece.from[1] - piece.to[1]) / length, (piece.to[0] - piece.from[0]) / length] }), celsius)).psPerMm)
    return known.get(key)
  }
  const { worst, isOpen } = longestPath(space.graph(net), piece => {
    if (!piece.via) return lengthOf(piece) * perMm(piece)
    const { h, er } = between(space.stackup, piece.gap, piece.gap + 1)
    return h * Math.sqrt(er) * LIGHT_PS
  })
  return worst ? { net, ps: worst.cost, from: worst.from, to: worst.to, mm: worst.pieces.filter(piece => !piece.via).reduce((sum, piece) => sum + lengthOf(piece), 0), vias: worst.pieces.filter(piece => piece.via).length, isOpen } : { net, isOpen: true }
}

function skewIssue(name, delays, limit, celsius) {
  const sorted = delays.filter(({ ps }) => ps !== undefined).sort((a, b) => a.ps - b.ps)
  if (sorted.length < 2) return null
  const [first, last] = [sorted[0], sorted.at(-1)]
  const apart = last.ps - first.ps
  return { apart, issue: apart > limit ? { level: 'error', text: `Skew ${name}: ${last.net} ${show(last.ps)}ps, ${first.net} ${show(first.ps)}ps, ${show(apart)}ps apart at ${celsius}°C, limit ${limit}ps, run tune`, nets: [first.net, last.net] } : null }
}

export function checkSignals(pcb, pads, space, temps) {
  const [impedance, timing, issues, missing] = [[], [], [], []]
  const routed = [...new Set((pcb.tracks || []).map(track => track.net).filter(Boolean))]
  const idsOf = nets => (pcb.tracks || []).filter(track => nets.includes(track.net)).map(track => track.id)
  const groups = new Map()
  for (const net of routed) {
    const rule = classOf(pcb, net)
    if (rule && LIMITS.some(key => rule[key] > 0)) groups.set(rule.name, { rule, nets: [...(groups.get(rule.name)?.nets || []), net] })
  }
  const graphs = new Map()
  space.graph = net => {
    if (!graphs.has(net)) graphs.set(net, netGraph(pcb, net, pads, space.stackup.layers.map(({ name }) => name)))
    return graphs.get(net)
  }
  const unlimited = routed.filter(net => FAST.test(net) && !LIMITS.some(key => classOf(pcb, net)?.[key] > 0))
  if (unlimited.length) missing.push(`Fast nets without a limit: ${unlimited.join(' ')}. Set --impedance, --diff, --rise, --skew or --clock on their class`)
  const hot = Math.max(...temps)
  for (const { rule, nets } of groups.values()) {
    const { pairs, single } = pairsOf(nets)
    if (rule.diff > 0) {
      if (single.length) missing.push(`No partner for the pair of ${single.join(' ')}`)
      for (const [one, other] of pairs) for (const [net, partner] of [[one, other], [other, one]]) {
        const found = impedanceOf(space, net, rule, space.graph(partner).segments, temps)
        if (found) impedance.push(found.row) && issues.push(...found.issues)
      }
    }
    if (rule.impedance > 0) for (const net of nets) {
      const found = impedanceOf(space, net, rule, null, temps)
      if (found) impedance.push(found.row) && issues.push(...found.issues)
    }
    const setups = temps.map(celsius => ({ celsius, delays: nets.map(net => delayOf(space, net, celsius)) }))
    const { delays } = setups.find(({ celsius }) => celsius === hot)
    const open = delays.filter(({ isOpen }) => isOpen).map(({ net }) => net)
    if (open.length) missing.push(`Path of ${open.join(' ')} is not all tracks, its delay is not complete`)
    for (const delay of delays) if (delay.ps !== undefined) timing.push({ net: delay.net, path: `${delay.from} to ${delay.to}`, mm: show(delay.mm), vias: delay.vias, ps: Object.fromEntries(setups.map(({ celsius, delays: list }) => [`${celsius}°C`, show(list.find(item => item.net === delay.net).ps)])) })
    if (rule.skew > 0) for (const [name, members] of rule.diff > 0 ? pairs.map(pair => [pair.join(' and '), pair]) : [[rule.name, nets]]) {
      const found = setups.map(({ celsius, delays: list }) => skewIssue(name, list.filter(({ net }) => members.includes(net)), rule.skew, celsius)).filter(Boolean).sort((a, b) => b.apart - a.apart)[0]
      if (found?.issue) issues.push({ level: 'error', text: found.issue.text, ids: idsOf(found.issue.nets) })
    }
    if (rule.diff > 0 && !(rule.skew > 0) && pairs.length) missing.push(`Pair ${rule.name} has no --skew limit in ps`)
    if (rule.rise > 0 && !(rule.impedance > 0 || rule.diff > 0)) for (const { net, ps } of delays) if (ps > rule.rise * 1000 / 6) issues.push({ level: 'warn', text: `Timing ${net}: ${show(ps)}ps is long for edges of ${rule.rise}ns, set --impedance and add a series resistor`, ids: idsOf([net]) })
    if (!(rule.clock > 0)) continue
    if (!(rule.output >= 0 && rule.setup >= 0)) {
      missing.push(`Class ${rule.name} has a clock but no --output and --setup in ns from the datasheet`)
      continue
    }
    const period = 1e6 / rule.clock
    const slowest = delays.filter(({ ps }) => ps !== undefined).sort((a, b) => b.ps - a.ps)[0]
    if (!slowest) continue
    const margin = period - (rule.output + rule.setup) * 1000 - 2 * slowest.ps
    timing.push({ class: rule.name, clock: `${rule.clock}MHz`, slowest: slowest.net, 'margin ps': show(margin) })
    if (margin < period * 0.1) issues.push({ level: margin < 0 ? 'error' : 'warn', text: `Timing ${rule.name}: ${show(margin)}ps left of ${show(period)}ps at ${hot}°C, ${slowest.net} is the slowest`, ids: idsOf([slowest.net]) })
  }
  return { impedance, timing, issues, missing }
}
