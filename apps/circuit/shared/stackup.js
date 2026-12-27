import { copperLayers } from './profiles.js'

const OUTER = 0.035
const INNER = 0.0152
const MASK = { t: 0.015, er: 3.8 }
const BUILDS = {
  1: { heights: [1.55], er: [4.5] },
  2: { heights: [1.53], er: [4.5] },
  4: { heights: [0.1803, 1.065, 0.1803], er: [4.4, 4.6, 4.4] },
  6: { heights: [0.0889, 0.55, 0.1397, 0.55, 0.0889], er: [4.1, 4.6, 4.16, 4.6, 4.1] }
}

export function stackupProblem(count, { heights, er, copper, inner }) {
  const gaps = Math.max(1, count - 1)
  if (heights && (heights.length !== gaps || !heights.every(value => value >= 0.03 && value <= 5))) return `Give ${gaps} heights in mm, 0.03 to 5`
  if (er && (er.length !== gaps || !er.every(value => value >= 1 && value <= 15))) return `Give ${gaps} er values, 1 to 15`
  if ([copper, inner].some(value => value !== undefined && !(value >= 0.005 && value <= 0.5))) return 'Copper is a thickness in mm, 0.035 is 1oz'
  return ''
}

export function stackupOf(pcb) {
  const names = copperLayers(pcb)
  const count = Number(pcb.layers) || 2
  const own = pcb.stackup || {}
  const problem = stackupProblem(count, own)
  if (problem) throw new Error(`Stackup: ${problem}`)
  const build = BUILDS[count]
  const isKnown = Boolean(own.heights && own.er)
  const heights = own.heights || build?.heights || Array(count - 1).fill((1.6 - 2 * OUTER) / (count - 1) - INNER)
  const er = own.er || build?.er || Array(count - 1).fill(4.4)
  const layers = names.map((name, index) => ({ name, t: index && index < names.length - 1 ? own.inner ?? INNER : own.copper ?? OUTER }))
  const gaps = heights.map((h, index) => ({ h, er: er[index] }))
  return { layers, gaps, mask: MASK, source: isKnown ? 'own' : build ? 'typical JLCPCB build' : 'guess', height: gaps.reduce((sum, { h }) => sum + h, 0) + layers.reduce((sum, { t }) => sum + t, 0) }
}

export function between(stackup, from, to) {
  const [low, high] = from < to ? [from, to] : [to, from]
  const gaps = stackup.gaps.slice(low, high)
  const h = gaps.reduce((sum, gap) => sum + gap.h, 0) + stackup.layers.slice(low + 1, high).reduce((sum, layer) => sum + layer.t, 0)
  return { h, er: gaps.reduce((sum, gap) => sum + gap.h, 0) / gaps.reduce((sum, gap) => sum + gap.h / gap.er, 0) }
}
