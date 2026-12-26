import { dot, randomFrom, solveOne } from '../../engineering/server/matrix.js'
import { round } from '../../engineering/server/numbers.js'

const POWERS = [-3, -2, -1, -0.5, 0.5, 1, 2, 3]
const FEW = [-2, -1, 1, 2]
const MAX_INPUTS = 4
const MAX_POINTS = 500
const EXACT = 1e-20
const TRIES = 3000

const written = (name, power) => power === 1 ? name : power === 0.5 ? `sqrt(${name})` : `${name}^${power < 0 ? `(${power})` : power}`
const sizeOf = powers => powers.reduce((total, power) => total + (power ? 1 + Math.abs(Math.abs(power) - 1) : 0), 0)

function termsOf(names, rows) {
  const lists = names.reduce((all, _, i) => all.flatMap(powers => [0, ...POWERS].map(power => [...powers, power])), [[]])
  const terms = lists.filter(powers => {
    const used = powers.filter(Boolean)
    return used.length && (used.length < 3 || used.every(power => FEW.includes(power)))
  }).map(powers => ({
    text: names.map((name, i) => powers[i] ? written(name, powers[i]) : '').filter(Boolean).join('*'),
    size: sizeOf(powers),
    at: row => powers.reduce((total, power, i) => power ? total * (power === 0.5 ? Math.sqrt(row[i]) : power === -0.5 ? 1 / Math.sqrt(row[i]) : row[i] ** power) : total, 1)
  }))
  names.forEach((name, i) => terms.push({ text: `ln(${name})`, size: 1.5, at: row => Math.log(row[i]) }))
  return terms.map(term => ({ ...term, list: rows.map(term.at) })).filter(({ list }) => list.every(Number.isFinite))
}

function fitTerms(parts, y) {
  const scales = parts.map(({ list }) => Math.sqrt(dot(list, list)) || 1)
  const columns = parts.map(({ list }, i) => list.map(item => item / scales[i]))
  const matrix = columns.map(a => columns.map(b => dot(a, b)))
  const weights = solveOne(matrix, columns.map(column => dot(column, y))).map((item, i) => item / scales[i])
  const inverse = columns.map((_, i) => solveOne(matrix, columns.map((__, k) => Number(i === k))))
  const errors = y.map((item, row) => item - parts.reduce((total, { list }, i) => total + weights[i] * list[row], 0))
  const left = errors.map((error, row) => {
    const lever = columns.reduce((total, a, i) => total + columns.reduce((sum, b, k) => sum + a[row] * inverse[i][k] * b[row], 0), 0)
    return error / Math.max(1 - lever, 1e-6)
  })
  return { weights, lost: dot(errors, errors), left: dot(left, left) }
}

const number = item => String(round(item, 5))
const textOf = (parts, weights) => parts.map(({ text }, i) => `${weights[i] < 0 ? '- ' : i ? '+ ' : ''}${number(Math.abs(weights[i]))}${text ? `*${text}` : ''}`).join(' ')

function sums(terms, y) {
  const one = { text: '', size: 0, at: () => 1, list: y.map(() => 1) }
  const n = y.length
  const unit = terms.map(({ list }) => {
    const middle = list.reduce((total, item) => total + item, 0) / n
    return { raw: normal(list), flat: normal(list.map(item => item - middle)) }
  })
  const middle = y.reduce((total, item) => total + item, 0) / n
  const flatY = y.map(item => item - middle)
  const found = []
  const keep = (parts, share, count) => found.push({ parts, share, count })
  for (const kind of ['raw', 'flat']) {
    const target = kind === 'raw' ? y : flatY
    const whole = dot(target, target)
    const lists = unit.map(item => item[kind])
    const along = lists.map(list => list ? dot(list, target) : 0)
    const extra = kind === 'flat' ? [one] : []
    const best = []
    lists.forEach((list, i) => {
      if (!list) return
      keep([terms[i], ...extra], whole - along[i] ** 2, terms.length)
      for (let k = i + 1; k < lists.length; k++) {
        if (!lists[k]) continue
        const both = dot(list, lists[k])
        const under = 1 - both * both
        if (under < 1e-8) continue
        const lost = whole - (along[i] ** 2 + along[k] ** 2 - 2 * both * along[i] * along[k]) / under
        if (best.length < 30 || lost < best.at(-1).lost) {
          best.push({ i, k, lost })
          best.sort((a, b) => a.lost - b.lost)
          if (best.length > 30) best.pop()
        }
      }
    })
    for (const { i, k, lost } of best) keep([terms[i], terms[k], ...extra], lost, terms.length ** 2 / 2)
  }
  const singles = found.filter(({ count }) => count === terms.length).sort((a, b) => a.share - b.share).slice(0, 60)
  const pairs = found.filter(({ count }) => count !== terms.length)
  return [...singles, ...pairs].flatMap(({ parts, count }) => {
    try {
      const { weights, lost, left } = fitTerms(parts, y)
      return [{ text: textOf(parts, weights), size: parts.reduce((total, { size }) => total + 1 + size, 0), knobs: parts.length, count, lost, left, at: row => parts.reduce((total, part, i) => total + weights[i] * part.at(row), 0) }]
    } catch {
      return []
    }
  })
}

const normal = list => {
  const size = Math.sqrt(dot(list, list))
  return size > 1e-12 * Math.sqrt(list.length) * Math.max(...list.map(Math.abs), 1e-300) ? Float64Array.from(list, item => item / size) : null
}

function freePower(names, rows, y) {
  if (!rows.flat().every(item => item > 0) || !(y.every(item => item > 0) || y.every(item => item < 0))) return []
  if (names.some((_, i) => rows.every(row => row[i] === rows[0][i]))) return []
  const sign = Math.sign(y[0])
  const parts = [{ list: y.map(() => 1) }, ...names.map((_, i) => ({ list: rows.map(row => Math.log(row[i])) }))]
  const logs = y.map(item => Math.log(item * sign))
  const solve = skip => {
    const pick = list => list.filter((_, i) => i !== skip)
    const { weights } = fitTerms(parts.map(({ list }) => ({ list: pick(list) })), pick(logs))
    return row => sign * Math.exp(weights[0] + names.reduce((total, _, i) => total + weights[i + 1] * Math.log(row[i]), 0))
  }
  try {
    const { weights } = fitTerms(parts, logs)
    const at = solve(-1)
    const lost = rows.reduce((total, row, i) => total + (y[i] - at(row)) ** 2, 0)
    const left = rows.reduce((total, row, i) => total + (y[i] - solve(i)(row)) ** 2, 0)
    return [{ text: `${number(sign * Math.exp(weights[0]))}${names.map((name, i) => `*${written(name, Number(number(weights[i + 1])))}`).join('')}`, size: 1 + 2 * names.length, knobs: names.length + 1, count: 1, lost, left, at }]
  } catch {
    return []
  }
}

function growth(names, rows, y) {
  return names.flatMap((name, input) => {
    const x = rows.map(row => row[input])
    const width = Math.max(...x) - Math.min(...x)
    if (!width) return []
    const from = Math.min(...x)
    return [true, false].flatMap(hasBase => {
      const fit = rate => {
        const parts = [{ list: x.map(item => Math.exp(rate * (item - from))) }, ...(hasBase ? [{ list: x.map(() => 1) }] : [])]
        try {
          return { rate, ...fitTerms(parts, y) }
        } catch {
          return { rate, lost: Infinity, left: Infinity }
        }
      }
      const grid = Array.from({ length: 60 }, (_, i) => 0.02 * 1500 ** (i / 59) / width)
      return [grid, grid.map(rate => -rate)].map(rates => {
        const tried = rates.map(fit)
        const best = tried.reduce((a, b, i) => b.lost < tried[a].lost ? i : a, 0)
        let [a, b] = [rates[Math.max(0, best - 1)], rates[Math.min(rates.length - 1, best + 1)]]
        for (let i = 0; i < 80; i++) {
          const [one, two] = [a + (b - a) * 0.382, a + (b - a) * 0.618]
          if (fit(one).lost < fit(two).lost) b = two
          else a = one
        }
        const { rate, weights, lost, left } = fit((a + b) / 2)
        if (!weights) return null
        const front = weights[0] * Math.exp(-rate * from)
        return { text: `${number(front)}*exp(${number(rate)}*${name})${hasBase ? ` ${weights[1] < 0 ? '-' : '+'} ${number(Math.abs(weights[1]))}` : ''}`, size: hasBase ? 5 : 3, knobs: hasBase ? 3 : 2, count: 4, lost, left, at: row => weights[0] * Math.exp(rate * (row[input] - from)) + (hasBase ? weights[1] : 0) }
      }).filter(Boolean)
    })
  })
}

export function law({ inputs, result }) {
  const names = Object.keys(inputs)
  if (!names.length || names.length > MAX_INPUTS) throw new Error(`Give 1 to ${MAX_INPUTS} inputs`)
  const n = result.length
  if (n < 5 || n > MAX_POINTS) throw new Error(`Give 5 to ${MAX_POINTS} points`)
  for (const name of names) if (!Array.isArray(inputs[name]) || inputs[name].length !== n || !inputs[name].every(Number.isFinite)) throw new Error(`"${name}" needs ${n} numbers`)
  const rows = result.map((_, i) => names.map(name => inputs[name][i]))
  const middle = result.reduce((total, item) => total + item, 0) / n
  const whole = result.reduce((total, item) => total + (item - middle) ** 2, 0)
  if (!whole) throw new Error('The result never changes')
  const least = whole * EXACT
  const models = [...sums(termsOf(names, rows), result), ...freePower(names, rows, result), ...growth(names, rows, result)]
    .filter(({ knobs, lost }) => knobs <= n - 2 && Number.isFinite(lost))
    .map(model => ({ ...model, score: n * Math.log(Math.max(model.lost, least) / n) + model.knobs * Math.log(n) + 2 * Math.log(model.count) + 0.5 * model.size }))
    .sort((a, b) => a.score - b.score)
  const best = []
  for (const model of models) {
    const guesses = rows.map(model.at)
    const isSame = best.some(other => rows.every((row, i) => Math.abs(other.at(row) - guesses[i]) <= 1e-6 * Math.sqrt(whole / n)))
    if (!isSame) best.push(model)
    if (best.length === 3) break
  }
  if (!best.length) throw new Error('No formula fits, give more points')
  const random = randomFrom(1)
  const ends = names.map(name => [Math.min(...inputs[name]), Math.max(...inputs[name])])
  let [spot, gap] = [null, 0]
  for (let i = 0; best.length > 1 && i < TRIES; i++) {
    const row = ends.map(([low, high]) => low + (high - low) * 1.5 * random())
    const apart = Math.abs(best[0].at(row) - best[1].at(row))
    if (apart > gap && Number.isFinite(apart)) [spot, gap] = [row, apart]
  }
  const missed = Math.max(0, best[0].left / whole)
  return {
    found: best.map(({ text, lost, left, at }) => ({ formula: text, 'explains': `${round(Math.max(0, 1 - lost / whole) * 100, 6)} %`, 'typical miss on a new point': round(Math.sqrt(left / n), 3) })),
    trust: missed < 0.01 ? 'good inside the measured range' : missed < 0.1 ? 'fair, take more points' : 'weak, this may be noise',
    ...(spot ? { 'measure next': { at: Object.fromEntries(names.map((name, i) => [name, round(spot[i], 4)])), first: round(best[0].at(spot), 4), second: round(best[1].at(spot), 4), why: 'Here the first two formulas differ most' } } : {}),
    note: 'A formula that fits is a guess, not a proof. Test it on points that were not used'
  }
}
