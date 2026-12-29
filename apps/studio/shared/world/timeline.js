import { EASES, clamp, mix, mixAll } from './math.js'
import { listOf, splitEntrance, timeOf } from './spec.js'

const REST = { at: [0, 0, 0], turn: [0, 0, 0], scale: 1, glow: null, opacity: 1, explode: 0 }

export function planMotion(thing, clock) {
  const start = { ...REST, at: thing.at ?? REST.at, turn: thing.turn ?? REST.turn, glow: thing.glow ?? null, opacity: thing.opacity ?? 1 }
  const steps = listOf(thing.move).map(step => ({ ...step, from: timeOf(step.time ?? 0, clock), length: step.for ?? 1 })).sort((a, b) => a.from - b.from)
  let last = start
  const moves = steps.map(({ from, length, ease = 'smooth', ...step }) => {
    const before = last
    last = { ...last, ...Object.fromEntries(Object.keys(REST).filter(key => step[key] !== undefined).map(key => [key, step[key]])) }
    return { from, length, ease: EASES[ease], before, after: last }
  })
  const edge = value => value === undefined ? null : (({ how, time, length }) => ({ how, from: timeOf(time, clock), length }))(splitEntrance(value))
  const [enter, exit] = [edge(thing.enter), edge(thing.exit)]
  return { start, moves, enter, exit, spin: thing.spin || 0, float: thing.float || 0, isStill: !moves.length && !enter && !exit && !thing.spin && !thing.float }
}

const blend = (a, b, k) => ({ at: mixAll(a.at, b.at, k), turn: mixAll(a.turn, b.turn, k), scale: mix(a.scale, b.scale, k), glow: a.glow === null && b.glow === null ? null : mix(a.glow ?? 0, b.glow ?? 0, k), opacity: mix(a.opacity, b.opacity, k), explode: mix(a.explode, b.explode, k) })

function edgeState(state, { how, from, length }, time, isExit, delay, tall) {
  const raw = clamp((time - from - delay) / length)
  const k = isExit ? 1 - raw : raw
  if (k >= 1) return
  if (k <= 0) {
    state.isHidden = true
    return
  }
  const out = EASES.out(k)
  if (how === 'pop') state.scale *= Math.max(0.001, isExit ? out : EASES.back(k))
  if (how === 'grow') state.stretch = Math.max(0.001, isExit ? out : EASES.back(k))
  if (how === 'drop') state.at[1] += (1 - (isExit ? out : EASES.bounce(k))) * Math.max(3, tall * 3)
  if (how === 'rise') state.at[1] -= (1 - out) * tall * 1.05
  if (how === 'left' || how === 'right') state.at[0] += (1 - out) * (how === 'left' ? -1 : 1) * Math.max(6, tall * 5)
  if (how === 'scan') state.cut = k
  if (how === 'fade') state.opacity *= k
}

export function stateAt(plan, time, { delay = 0, tall = 1, phase = 0 } = {}) {
  let state = plan.start
  for (const { from, length, ease, before, after } of plan.moves) {
    if (time < from) break
    state = blend(before, after, ease(length ? clamp((time - from) / length) : 1))
  }
  const now = { ...state, at: [...state.at], turn: [...state.turn], stretch: 1, isHidden: false }
  now.turn[1] += plan.spin * time
  now.at[1] += plan.float ? plan.float * (0.5 + 0.5 * Math.sin(time * 1.7 + phase)) : 0
  if (plan.enter) edgeState(now, plan.enter, time, false, delay, tall)
  if (plan.exit) edgeState(now, plan.exit, time, true, delay, tall)
  return now
}
