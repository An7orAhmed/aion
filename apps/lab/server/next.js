import { randomFrom } from '../../engineering/server/matrix.js'
import { round } from '../../engineering/server/numbers.js'
import { deviation, mean } from '../../data/server/stats.js'
import { readRanges, spreadPoints } from './plan.js'

const LENGTHS = [0.1, 0.17, 0.3, 0.5, 0.9, 1.6]
const NOISES = [1e-6, 1e-3, 1e-2, 1e-1]
const MAX_DONE = 200
const FIRST = 2

const bell = z => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI)
export function below(z) {
  const t = 1 / (1 + 0.2316419 * Math.abs(z))
  const tail = bell(z) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))))
  return z > 0 ? 1 - tail : tail
}

function lower(matrix) {
  const out = matrix.map(row => row.map(() => 0))
  for (let i = 0; i < matrix.length; i++) {
    for (let k = 0; k <= i; k++) {
      let sum = matrix[i][k]
      for (let j = 0; j < k; j++) sum -= out[i][j] * out[k][j]
      if (i === k && !(sum > 0)) return null
      out[i][k] = i === k ? Math.sqrt(sum) : sum / out[k][k]
    }
  }
  return out
}
const down = (l, side) => side.reduce((out, item, i) => {
  let sum = item
  for (let k = 0; k < i; k++) sum -= l[i][k] * out[k]
  out.push(sum / l[i][i])
  return out
}, [])
function up(l, side) {
  const out = Array(side.length)
  for (let i = side.length - 1; i >= 0; i--) {
    let sum = side[i]
    for (let k = i + 1; k < side.length; k++) sum -= l[k][i] * out[k]
    out[i] = sum / l[i][i]
  }
  return out
}
const alike = (a, b, length) => {
  const apart = Math.sqrt(5 * a.reduce((total, item, i) => total + (item - b[i]) ** 2, 0)) / length
  return (1 + apart + apart * apart / 3) * Math.exp(-apart)
}

function learn(points, y) {
  let best = null
  for (const length of LENGTHS) {
    for (const noise of NOISES) {
      const l = lower(points.map((a, i) => points.map((b, k) => alike(a, b, length) + (i === k ? noise : 0))))
      if (!l) continue
      const half = down(l, y)
      const score = -half.reduce((total, item) => total + item * item, 0) / 2 - l.reduce((total, row, i) => total + Math.log(row[i]), 0)
      if (!best || score > best.score) best = { score, length, l, weights: up(l, half) }
    }
  }
  const { length, l, weights } = best
  return point => {
    const near = points.map(item => alike(item, point, length))
    const part = down(l, near)
    return { middle: near.reduce((total, item, i) => total + item * weights[i], 0), wide: Math.sqrt(Math.max(1e-12, 1 - part.reduce((total, item) => total + item * item, 0))) }
  }
}

export function next({ factors, done, goal, seed }) {
  const list = readRanges(factors)
  const real = point => Object.fromEntries(list.map(({ name, range: [low, high] }, i) => [name, round(low + point[i] * (high - low), 5)]))
  if (!Array.isArray(done) || done.length > MAX_DONE) throw new Error(`"done" is a list of up to ${MAX_DONE} runs`)
  done.forEach((run, i) => {
    const missing = [...list.map(({ name }) => name), 'result'].find(name => !Number.isFinite(run?.[name]))
    if (missing) throw new Error(`Run ${i + 1} needs a number for "${missing}"`)
  })
  const random = randomFrom(seed + done.length)
  const start = Math.max(FIRST, list.length + 1)
  if (done.length < start) return { try: real(spreadPoints(list.length, start, randomFrom(seed))[done.length]), why: `First ${start} runs look at the whole range` }
  const points = done.map(run => list.map(({ name, range: [low, high] }) => (run[name] - low) / (high - low)))
  const sign = goal === 'high' ? 1 : -1
  const results = done.map(({ result }) => sign * result)
  const [center, scale] = [mean(results), deviation(results) || 1]
  const guess = learn(points, results.map(item => (item - center) / scale))
  const top = (Math.max(...results) - center) / scale
  const gain = point => {
    const { middle, wide } = guess(point)
    const z = (middle - top) / wide
    return (middle - top) * below(z) + wide * bell(z)
  }
  let candidates = Array.from({ length: 1500 }, () => list.map(() => random())).map(point => ({ point, gain: gain(point) })).sort((a, b) => b.gain - a.gain).slice(0, 5)
  const winner = points[results.indexOf(Math.max(...results))].map(item => Math.min(1, Math.max(0, item)))
  candidates.push({ point: winner, gain: gain(winner) })
  for (let reach = 0.1; reach > 0.0005; reach *= 0.6) {
    candidates = candidates.map(best => {
      for (let i = 0; i < 12; i++) {
        const point = best.point.map(item => Math.min(1, Math.max(0, item + reach * (2 * random() - 1))))
        const found = gain(point)
        if (found > best.gain) best = { point, gain: found }
      }
      return best
    })
  }
  const pick = candidates.reduce((a, b) => b.gain > a.gain ? b : a)
  const { middle, wide } = guess(pick.point)
  const best = done[results.indexOf(Math.max(...results))]
  return {
    try: real(pick.point),
    expected: round(sign * (middle * scale + center), 4),
    'give or take': round(2 * wide * scale, 3),
    best: { ...Object.fromEntries(list.map(({ name }) => [name, best[name]])), result: best.result },
    'likely gain': round(pick.gain * scale, 3),
    why: pick.gain * scale < 0.002 * (Math.max(...results) - Math.min(...results) || 1) ? 'Little more to gain, repeat the best run to prove it' : 'Best mix of a high chance and an unknown spot'
  }
}
