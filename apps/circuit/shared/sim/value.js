const SCALES = { T: 1e12, G: 1e9, M: 1e6, k: 1e3, K: 1e3, m: 1e-3, u: 1e-6, U: 1e-6, µ: 1e-6, μ: 1e-6, n: 1e-9, N: 1e-9, p: 1e-12, P: 1e-12, f: 1e-15 }
const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*([mM][eE][gG]|[TGMkKmuUµμnNpPf])?(\d+)?\s*(?:[oO][hH][mM]s?|Ω|Ω|[hH][zZ]|[FHVAWRs])?(?![a-zA-Z\d])/
const LETTER_POINT = /^([+-]?\d+)[RV](\d+)(?![a-z\d])/i
const WAVE = /^(sin|sine|pulse)\s*\(([^)]*)\)$/i

export function parseValue(text) {
  const clean = String(text ?? '').trim()
  const split = LETTER_POINT.exec(clean)
  if (split) return Number(`${split[1]}.${split[2]}`)
  const found = NUMBER.exec(clean)
  if (!found) return null
  const [, digits, prefix = '', tail = ''] = found
  if (tail && (!prefix || digits.includes('.'))) return null
  const scale = prefix.length === 3 ? 1e6 : SCALES[prefix] ?? 1
  const value = Number(tail ? `${digits}.${tail}` : digits) * scale
  return Number.isFinite(value) ? value : null
}

export function parseWave(text) {
  const clean = String(text ?? '').trim()
  const wave = WAVE.exec(clean)
  if (!wave) {
    const dc = parseValue(clean.replace(/^dc\s+/i, ''))
    return dc === null ? null : { wave: 0, dc }
  }
  const words = wave[2].trim().split(/[\s,]+/)
  const values = words.map(parseValue)
  if (values.includes(null)) return null
  if (/^sin/i.test(wave[1])) {
    const [dc, ampl, freq, delay = 0] = values
    return values.length >= 3 && freq > 0 && delay >= 0 ? { wave: 1, dc, ampl, freq, delay } : null
  }
  const [dc, level, delay, rise, fall, width, period] = values
  if (values.length < 7 || delay < 0 || rise < 0 || fall < 0 || width <= 0 || period < 0) return null
  return { wave: 2, dc, level, delay, rise: rise || 1e-9, fall: fall || 1e-9, width, period }
}

export function voltageOf(name) {
  const found = /(?<![a-z\d])([+-])(\d+(?:\.\d+)?)(?:V(\d+)?)?(?!\d)|(\d+(?:\.\d+)?)V(\d+)?(?!\d)/i.exec(String(name ?? ''))
  if (!found) return null
  const [, sign, signed, signedTail, whole, tail] = found
  const volts = Number(`${signed ?? whole}${signedTail || tail ? `.${signedTail || tail}` : ''}`)
  if (!Number.isFinite(volts)) return null
  return sign === '-' ? -volts : volts
}

const RATED = [[/^power/i, 'W'], [/current/i, 'A'], [/voltage/i, 'V']]
const unitOf = message => RATED.find(([pattern]) => pattern.test(message))?.[1]
export const warningText = ({ instance, message, value, limit, time }) => instance
  ? `${instance}: ${message}, ${formatValue(value, unitOf(message))} of ${formatValue(limit, unitOf(message))} at ${formatValue(time, 's')}`
  : 'Fast edges, values near them are rough'

const UNITS = [[1e9, 'G'], [1e6, 'M'], [1e3, 'k'], [1, ''], [1e-3, 'm'], [1e-6, 'µ'], [1e-9, 'n'], [1e-12, 'p']]

export function formatValue(value, unit = '', digits = 3) {
  if (!Number.isFinite(value)) return '–'
  const size = Math.abs(value)
  if (size < 1e-12) return `0 ${unit}`.trim()
  const [scale, prefix] = UNITS.find(([limit]) => size >= limit * (1 - 0.5 * 10 ** -digits)) || UNITS.at(-1)
  return `${Number((value / scale).toPrecision(digits))} ${prefix}${unit}`.trim()
}
