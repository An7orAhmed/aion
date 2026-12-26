import { times } from '../../engineering/server/matrix.js'
import { round } from '../../engineering/server/numbers.js'

const SAMPLES = 4000
const SHOWN = 20
const MAX_ORDER = 12
const trim = poly => poly.slice(Math.max(0, poly.findIndex(Boolean)))
const multiply = (a, b) => {
  const out = Array(a.length + b.length - 1).fill(0)
  a.forEach((x, i) => b.forEach((y, k) => (out[i + k] += x * y)))
  return out
}
const plus = (a, b) => {
  const size = Math.max(a.length, b.length)
  return Array.from({ length: size }, (_, i) => (a[i - size + a.length] || 0) + (b[i - size + b.length] || 0))
}
const complexTimes = ([a, b], [c, d]) => [a * c - b * d, a * d + b * c]
const complexOver = ([a, b], [c, d]) => {
  const size = c * c + d * d
  return [(a * c + b * d) / size, (b * c - a * d) / size]
}
const evaluate = (poly, at) => poly.reduce((total, item) => {
  const [re, im] = complexTimes(total, at)
  return [re + item, im]
}, [0, 0])

export function rootsOf(poly) {
  const list = trim(poly)
  const zeros = [...list].reverse().findIndex(Boolean)
  const rest = list.slice(0, list.length - zeros).map(item => item / list[0])
  const n = rest.length - 1
  const out = Array.from({ length: zeros }, () => [0, 0])
  if (n < 1) return out
  const scale = Math.abs(rest[n]) ** (1 / n)
  const even = rest.map((item, i) => item / scale ** i)
  let roots = Array.from({ length: n }, (_, i) => [1.1 * Math.cos(2 * Math.PI * i / n + 0.4), 1.1 * Math.sin(2 * Math.PI * i / n + 0.4)])
  for (let turn = 0; turn < 3000; turn++) {
    let moved = 0
    roots = roots.map((root, i) => {
      const under = roots.reduce((total, other, k) => k === i ? total : complexTimes(total, [root[0] - other[0], root[1] - other[1]]), [1, 0])
      const [re, im] = complexOver(evaluate(even, root), under)
      moved = Math.max(moved, Math.hypot(re, im))
      return [root[0] - re, root[1] - im]
    })
    if (moved < 1e-14) break
  }
  return [...out, ...roots.map(([re, im]) => [re * scale, Math.abs(im) < 1e-9 * Math.hypot(re, im) ? 0 : im * scale])]
}

function exponent(matrix) {
  const large = Math.max(...matrix.map(row => row.reduce((total, item) => total + Math.abs(item), 0)))
  const halves = Math.max(0, Math.ceil(Math.log2(large || 1)) + 1)
  const small = matrix.map(row => row.map(item => item / 2 ** halves))
  let term = matrix.map((_, i) => matrix.map((__, k) => Number(i === k)))
  let total = term
  for (let i = 1; i <= 18; i++) {
    term = times(term, small).map(row => row.map(item => item / i))
    total = total.map((row, r) => row.map((item, c) => item + term[r][c]))
  }
  for (let i = 0; i < halves; i++) total = times(total, total)
  return total
}

function stepOf(top, under, stop) {
  const n = under.length - 1
  const den = under.map(item => item / under[0])
  const num = [...Array(n + 1 - top.length).fill(0), ...top].map(item => item / under[0])
  const direct = num[0]
  const size = Math.max(...den.slice(1).map((item, i) => Math.abs(item) ** (1 / (i + 1)))) || 1
  const dt = stop / SAMPLES * size
  const scaled = den.map((item, i) => item / size ** i)
  const out = num.map((item, i) => item / size ** i).slice(1).map((item, i) => item - direct * scaled[i + 1])
  const system = Array.from({ length: n + 1 }, (_, row) => Array.from({ length: n + 1 }, (__, col) => row === n ? 0 : (row === 0 ? (col === n ? 1 : -scaled[col + 1]) : Number(col === row - 1)) * dt))
  const move = exponent(system)
  let state = Array(n + 1).fill(0)
  state[n] = 1
  const result = []
  for (let i = 0; i <= SAMPLES; i++) {
    result.push({ t: stop * i / SAMPLES, y: out.reduce((total, item, k) => total + item * state[k], direct) })
    state = move.map(row => row.reduce((total, item, k) => total + item * state[k], 0))
  }
  return result
}

function marginsOf(top, under, around) {
  const at = w => complexOver(evaluate(top, [0, w]), evaluate(under, [0, w]))
  const gain = w => Math.log(Math.hypot(...at(w)))
  const across = (f, from, to) => {
    let [a, b, first] = [from, to, f(from)]
    for (let i = 0; i < 80; i++) {
      const middle = Math.sqrt(a * b)
      if (Math.sign(f(middle)) === Math.sign(first)) a = middle
      else b = middle
    }
    return Math.sqrt(a * b)
  }
  const [low, high] = [Math.min(...around) / 1e4, Math.max(...around) * 1e4]
  const points = Array.from({ length: 6000 }, (_, i) => low * (high / low) ** (i / 5999))
  let [phase, room] = [null, null]
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]]
    if (gain(a) * gain(b) < 0) {
      const w = across(gain, a, b)
      const [re, im] = at(w)
      const angle = Math.atan2(im, re) * 180 / Math.PI + 180
      const margin = angle > 180 ? angle - 360 : angle
      if (!phase || Math.abs(margin) < Math.abs(phase.margin)) phase = { margin, w }
    }
    const [one, two] = [at(a), at(b)]
    if (one[1] * two[1] < 0 && one[0] < 0 && two[0] < 0) {
      const w = across(x => at(x)[1], a, b)
      const margin = -20 * Math.log10(Math.hypot(...at(w)))
      if (!room || Math.abs(margin) < Math.abs(room.margin)) room = { margin, w }
    }
  }
  return {
    'phase margin': phase ? `${round(phase.margin, 4)}° at ${round(phase.w, 4)} rad/s` : 'none, the gain never crosses 1',
    'gain margin': room ? `${round(room.margin, 4)} dB at ${round(room.w, 4)} rad/s` : 'no limit found'
  }
}

export function control({ top, under, kp, ki, kd, filter, loop, stop }) {
  const [num, den] = [trim(top), trim(under)]
  if (!num.length || !den.length) throw new Error('"top" and "under" need a number that is not 0')
  if (num.length > den.length) throw new Error('"top" has a higher power of s than "under", such a thing cannot be built')
  if (den.length > MAX_ORDER) throw new Error(`Up to order ${MAX_ORDER - 1}`)
  const lag = kd ? filter ?? Math.abs(kd / (kp || 1)) / 10 : 0
  if (lag < 0 || (kd && !lag)) throw new Error('"filter" must be above 0 seconds')
  const parts = ki ? [plus(multiply([kp, ki], [lag, 1]), [kd, 0, 0]), multiply([1, 0], [lag, 1])] : [plus(multiply([kp], [lag, 1]), [kd, 0]), [lag, 1]]
  const open = { top: trim(multiply(num, trim(parts[0]).length ? trim(parts[0]) : [0])), under: trim(multiply(den, trim(parts[1]))) }
  if (!open.top.length) throw new Error('All gains are 0')
  const whole = loop ? { top: open.top, under: trim(plus(open.under, open.top)) } : open
  const poles = rootsOf(whole.under)
  if (!poles.length) throw new Error('This has no dynamics, it is only a gain')
  const isStable = poles.every(([re, im]) => re < -1e-9 * Math.max(1e-9, Math.hypot(re, im)))
  const shownPoles = poles.map(([re, im]) => im ? `${round(re, 4)} ${im < 0 ? '-' : '+'} ${round(Math.abs(im), 4)}i` : `${round(re, 4)}`)
  const sizes = [...rootsOf(open.under), ...rootsOf(open.top), ...poles].map(pole => Math.hypot(...pole)).filter(Boolean)
  const margins = loop && sizes.length ? marginsOf(open.top, open.under, sizes) : {}
  if (!isStable) return { stable: false, poles: shownPoles, ...margins, note: 'It swings up or never settles. Lower the gains' }
  const until = stop ?? 8 / Math.min(...poles.map(([re]) => Math.abs(re)))
  if (!(until > 0)) throw new Error('"stop" must be above 0')
  const list = stepOf(whole.top, whole.under, until)
  const end = whole.top.length && whole.under.at(-1) ? whole.top.at(-1) / whole.under.at(-1) : 0
  const peak = list.reduce((best, item) => item.y * Math.sign(end || 1) > best.y * Math.sign(end || 1) ? item : best)
  const reach = part => list.find(({ y }) => y / end >= part)?.t
  const late = list.findLastIndex(({ y }) => Math.abs(y - end) > 0.02 * Math.abs(end))
  return {
    stable: true,
    end: round(end, 5),
    ...(loop ? { 'error left': `${round(Math.abs(1 - end) * 100, 3)} %` } : {}),
    ...(end ? {
      overshoot: `${round(Math.max(0, peak.y / end - 1) * 100, 3)} %`,
      'rise time': reach(0.9) === undefined ? 'longer than shown' : `${round(reach(0.9) - reach(0.1), 3)} s`,
      'settles in': late === list.length - 1 ? 'longer than shown' : `${round(list[late + 1].t, 3)} s`
    } : {}),
    ...margins,
    poles: shownPoles,
    step: Array.from({ length: SHOWN + 1 }, (_, i) => list[i * SAMPLES / SHOWN]).map(({ t, y }) => [round(t, 4), round(y, 4)])
  }
}
