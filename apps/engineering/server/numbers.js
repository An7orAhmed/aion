const SCALE = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, µ: 1e-6, m: 1e-3, k: 1e3, K: 1e3, meg: 1e6, M: 1e6, G: 1e9, T: 1e12 }
const VALUE = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)(meg|[fpnuµmkKMGT])?[a-zA-ZΩ]*$/i

export function value(text) {
  const found = VALUE.exec(String(text).trim())
  if (!found) throw new Error(`Cannot read the value "${text}", write it like 4.7k or 100n`)
  const unit = found[2]?.toLowerCase() === 'meg' ? 'meg' : found[2]
  return Number(found[1]) * (SCALE[unit] ?? 1)
}

const STEPS = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']]

export function nice(number, unit = '') {
  if (!number) return `0 ${unit}`.trim()
  const [size, mark] = STEPS.find(([step]) => Math.abs(number) >= step * 0.9999995) || STEPS.at(-1)
  return `${Number((number / size).toPrecision(4))} ${mark}${unit}`.trim()
}

export const round = (number, digits = 4) => Number(number.toPrecision(digits))

const E24 = [1, 1.1, 1.2, 1.3, 1.5, 1.6, 1.8, 2, 2.2, 2.4, 2.7, 3, 3.3, 3.6, 3.9, 4.3, 4.7, 5.1, 5.6, 6.2, 6.8, 7.5, 8.2, 9.1]
export const E24_VALUES = Array.from({ length: 6 }, (_, power) => E24.map(base => round(base * 10 ** (power + 1), 3))).flat()

export const nearestE24 = wanted => {
  const power = 10 ** Math.floor(Math.log10(wanted))
  return [...E24, 10].map(base => round(base * power, 3)).reduce((best, item) => Math.abs(item - wanted) < Math.abs(best - wanted) ? item : best)
}
