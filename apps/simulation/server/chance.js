import { compile, knownOf } from '../../engineering/server/formula.js'
import { randomFrom } from '../../engineering/server/matrix.js'
import { round, value } from '../../engineering/server/numbers.js'
import { deviation, mean, quantile } from '../../data/server/stats.js'

const MAX_RUNS = 500000

function readSpread(name, input) {
  if (Array.isArray(input) && input.length === 2) {
    const [low, high] = input.map(value)
    if (!(low < high)) throw new Error(`"${name}" needs [low, high]`)
    return random => low + (high - low) * random()
  }
  if (input && typeof input === 'object') {
    const [middle, wide] = [value(input.mean), value(input.deviation)]
    if (!(wide >= 0)) throw new Error(`"${name}" needs a deviation of 0 or more`)
    return random => middle + wide * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random())
  }
  const [, base, percent] = /^\s*(\S+)\s+(\d*\.?\d+)\s*%\s*$/.exec(input) || []
  if (!base) throw new Error(`Write "${name}" like "10k 5%", [low, high] or {"mean": 5, "deviation": 0.1}`)
  const middle = value(base)
  return random => middle * (1 + Number(percent) / 100 * (2 * random() - 1))
}

export function chance({ expression, spread, values, low, high, runs, seed }) {
  const { run, names } = compile(expression)
  const known = knownOf(values)
  const parts = Object.entries(spread).map(([name, input]) => ({ name, draw: readSpread(name, input), seen: [] }))
  if (!parts.length) throw new Error('"spread" is empty')
  const wrong = parts.find(({ name }) => !names.has(name))
  if (wrong) throw new Error(`"${wrong.name}" is not in the formula`)
  const missing = [...names].filter(name => !(name in known) && !(name in spread))
  if (missing.length) throw new Error(`Give a value for ${missing.join(', ')}`)
  const count = Math.min(Math.max(100, Math.round(runs)), MAX_RUNS)
  const random = randomFrom(seed)
  const results = []
  let broken = 0
  for (let i = 0; i < count; i++) {
    const now = Object.assign(Object.create(null), known)
    for (const part of parts) now[part.name] = part.draw(random)
    const result = run(now)
    if (!Number.isFinite(result)) {
      broken++
      continue
    }
    results.push(result)
    for (const part of parts) part.seen.push(now[part.name])
  }
  if (results.length < 2) throw new Error('The formula gives no number with these values')
  const [middle, wide] = [mean(results), deviation(results)]
  const share = ({ seen }) => {
    const center = mean(seen)
    const both = seen.reduce((total, item, i) => total + (item - center) * (results[i] - middle), 0) / (seen.length - 1)
    const own = deviation(seen)
    return own && wide ? (both / own / wide) ** 2 : 0
  }
  const sorted = Float64Array.from(results).sort()
  const isInside = item => (low === undefined || item >= low) && (high === undefined || item <= high)
  return {
    mean: round(middle, 6),
    deviation: round(wide, 4),
    '95 % lie in': [quantile(sorted, 0.025), quantile(sorted, 0.975)].map(item => round(item, 6)),
    min: round(sorted[0], 6),
    max: round(sorted.at(-1), 6),
    ...(low !== undefined || high !== undefined ? { 'inside limits': `${round(results.filter(isInside).length / count * 100, 5)} %` } : {}),
    'who causes the spread': Object.fromEntries(parts.map(part => [part.name, share(part)]).sort(([, a], [, b]) => b - a).map(([name, part]) => [name, `${Math.round(part * 100)} %`])),
    runs: count,
    ...(broken ? { 'runs without a number': broken } : {})
  }
}
