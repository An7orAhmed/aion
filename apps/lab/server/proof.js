import { inverse, times } from '../../engineering/server/matrix.js'
import { round } from '../../engineering/server/numbers.js'
import { chance, deviation, mean } from '../../data/server/stats.js'
import { readTables } from '../../data/server/table.js'

const LARGE = 10000

export function reachOf(share, freedom) {
  let [low, high] = [0, 1e4]
  for (let i = 0; i < 100; i++) {
    const middle = (low + high) / 2
    if (chance(middle, freedom) > share) low = middle
    else high = middle
  }
  return (low + high) / 2
}

export function size({ difference, deviation: wide, power, error }) {
  if (!(difference > 0 && wide > 0)) throw new Error('"difference" and "deviation" must be above 0')
  if (!(power >= 50 && power < 100 && error > 0 && error < 50)) throw new Error('"power" is 50 to 99, "error" is above 0 and below 50')
  const wanted = freedom => Math.ceil(2 * ((reachOf(error / 100, freedom) + reachOf(2 * (1 - power / 100), freedom)) * wide / difference) ** 2 - 1e-9)
  let each = Math.max(2, wanted(LARGE))
  while (each < LARGE / 2 && wanted(2 * each - 2) > each) each++
  return { 'in each group': each, total: 2 * each, effect: round(difference / wide, 3), note: `Finds a real difference of ${difference} in ${power} % of cases, false alarm in ${error} %` }
}

export function pool({ studies }) {
  if (!Array.isArray(studies) || studies.length < 2) throw new Error('Give 2 or more studies')
  const list = studies.map((study, i) => {
    const error = study.error ?? (study.high - study.low) / 3.919928
    if (!Number.isFinite(study.effect) || !(error > 0)) throw new Error(`Study ${i + 1} needs "effect" and "error", or "low" and "high" of its 95 % range`)
    return { name: study.name || `study ${i + 1}`, effect: study.effect, spread: error ** 2 }
  })
  const join = extra => {
    const weights = list.map(({ spread }) => 1 / (spread + extra))
    const total = weights.reduce((sum, item) => sum + item, 0)
    return { weights, total, effect: list.reduce((sum, { effect }, i) => sum + effect * weights[i], 0) / total }
  }
  const fixed = join(0)
  const freedom = list.length - 1
  const q = list.reduce((sum, { effect }, i) => sum + fixed.weights[i] * (effect - fixed.effect) ** 2, 0)
  const under = fixed.total - fixed.weights.reduce((sum, item) => sum + item ** 2, 0) / fixed.total
  const between = Math.max(0, (q - freedom) / under)
  const { weights, total, effect } = join(between)
  const error = Math.sqrt(1 / total)
  const differ = q > 0 ? Math.max(0, (q - freedom) / q) * 100 : 0
  const range = [effect - 1.959964 * error, effect + 1.959964 * error]
  return {
    effect: round(effect, 5),
    '95 % range': range.map(item => round(item, 5)),
    p: round(chance(effect / error, LARGE), 3),
    result: range[0] > 0 || range[1] < 0 ? 'The studies together show an effect' : 'No clear effect',
    'studies differ': `${round(differ, 3)} %`,
    weights: Object.fromEntries(list.map(({ name }, i) => [name, `${round(weights[i] / total * 100, 3)} %`])),
    note: `${differ > 50 ? 'The studies do not agree well, look for the reason. ' : ''}${list.length < 5 ? 'Few studies, the range is likely wider than shown. ' : ''}Use log values for ratios like odds ratio. Unpublished studies are missing here`
  }
}

export async function effects({ file, inputs, result }) {
  const [{ columns, rows }] = await readTables(file)
  const place = name => {
    const i = columns.indexOf(name)
    if (i < 0) throw new Error(`No column "${name}". There are: ${columns.join(', ')}`)
    return i
  }
  const [spots, target] = [inputs.map(place), place(result)]
  const good = rows.filter(row => [...spots, target].every(i => Number.isFinite(row[i])))
  if (!good.length) throw new Error('No row has numbers in all these columns')
  const ends = spots.map((spot, i) => {
    const list = good.map(row => row[spot])
    const [low, high] = [Math.min(...list), Math.max(...list)]
    if (low === high) throw new Error(`"${inputs[i]}" never changes`)
    return [low, high]
  })
  const singles = inputs.map((name, i) => ({ name, at: row => row[i] }))
  const pairs = inputs.flatMap((a, i) => inputs.slice(i + 1).map((b, k) => ({ name: `${a} with ${b}`, at: row => row[i] * row[i + 1 + k] })))
  const scaled = good.map(row => spots.map((spot, i) => 2 * (row[spot] - ends[i][0]) / (ends[i][1] - ends[i][0]) - 1))
  const y = good.map(row => row[target])
  const attempt = terms => {
    const table = scaled.map(row => [1, ...terms.map(({ at }) => at(row))])
    const turned = table[0].map((_, col) => table.map(row => row[col]))
    const back = inverse(times(turned, table), 'The runs do not separate these inputs, use lab.plan')
    const weights = times(back, times(turned, y.map(item => [item]))).map(([item]) => item)
    const lost = table.reduce((sum, row, i) => sum + (y[i] - row.reduce((total, item, k) => total + item * weights[k], 0)) ** 2, 0)
    return { terms, back, weights, lost, freedom: y.length - terms.length - 1 }
  }
  let fit = null
  if (y.length > singles.length + pairs.length + 1) {
    try {
      fit = attempt([...singles, ...pairs])
    } catch {}
  }
  if (!fit) {
    if (y.length <= singles.length + 1) throw new Error(`Give more than ${singles.length + 1} runs`)
    fit = attempt(singles)
  }
  const { terms, back, weights, lost, freedom } = fit
  const middle = mean(y)
  const whole = y.reduce((sum, item) => sum + (item - middle) ** 2, 0)
  const noise = lost / freedom
  const list = terms.map(({ name }, i) => {
    const error = Math.sqrt(noise * back[i + 1][i + 1])
    const p = error > 1e-12 * Math.abs(weights[i + 1]) ? chance(weights[i + 1] / error, freedom) : weights[i + 1] ? 0 : 1
    return { name, change: round(2 * weights[i + 1], 4), p: round(p, 3), real: p < 0.05 }
  }).sort((a, b) => Math.abs(b.change) - Math.abs(a.change))
  return {
    runs: y.length,
    explains: whole ? `${round((1 - lost / whole) * 100, 4)} %` : 'the result never changes',
    effects: list,
    ...(fit.terms.length === singles.length && pairs.length ? { missing: 'Too few or unsuited runs to see how inputs work together' } : {}),
    note: '"change" is the change of the result from the lowest to the highest value. Straight lines only'
  }
}

export function judge(values, check) {
  const [, sign, text] = /^\s*(<=?|>=?)\s*(-?\d*\.?\d+(?:e[-+]?\d+)?)\s*$/i.exec(check) || []
  if (!sign) throw new Error('"check" is like ">10" or "<=0.5"')
  const limit = Number(text)
  const isGood = item => ({ '<': item < limit, '<=': item <= limit, '>': item > limit, '>=': item >= limit })[sign]
  if (values === null) return null
  if (values.length < 3) return { verdict: 'open', why: `${3 - values.length} more value${values.length === 2 ? '' : 's'} needed` }
  const middle = mean(values)
  const wide = reachOf(0.05, values.length - 1) * deviation(values) / Math.sqrt(values.length)
  const [low, high] = [middle - wide, middle + wide]
  const verdict = isGood(low) && isGood(high) ? 'holds' : !isGood(low) && !isGood(high) ? 'fails' : 'not clear'
  return { verdict, mean: round(middle, 5), '95 % range': [round(low, 5), round(high, 5)], ...(verdict === 'not clear' ? { why: 'The limit lies inside the range, measure more' } : {}) }
}
