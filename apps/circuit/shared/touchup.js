import { releaseHand } from './hand.js'
import { check } from './core.js'
import { alignParts } from './align.js'
import { polishBoard } from './polish.js'
import { autoRoute } from './router.js'

const POLISH_ROUNDS = 3
const POLISH_MS = 30000

const problemsIn = design => check(design).filter(issue => issue.level === 'error' || issue.text.startsWith('Unrouted')).length

function keepIfSafe(design, work) {
  const trial = structuredClone(design)
  const before = problemsIn(design)
  const result = work(trial)
  const after = problemsIn(trial)
  const kept = after <= before
  if (kept) Object.assign(design, trial)
  return { ...result, kept, problems: [before, after] }
}

export const alignSafely = (design, { limit } = {}) => keepIfSafe(design, trial => ({ moved: alignParts(trial, { limit }).length }))

export const polishSafely = (design, { rounds = POLISH_ROUNDS, timeMs = POLISH_MS, widths, all = false, fixed = new Set() } = {}) => keepIfSafe(design, trial => {
  if (all) releaseHand(trial)
  const held = trial.tracks.filter(track => fixed.has(track.id) && !track.locked)
  for (const track of held) track.locked = true
  const flaws = polishBoard(trial, { rounds, timeMs, widths })
  for (const track of held) delete track.locked
  return { flaws: [flaws.before, flaws.after] }
})

export function routeAndPolish(design, { polishMs = POLISH_MS, ...options } = {}) {
  const fixed = new Set(options.reroute ? [] : design.tracks.map(track => track.id))
  const routed = autoRoute(design, options)
  return routed.routed ? { ...routed, polish: polishSafely(design, { timeMs: polishMs, fixed }) } : routed
}
