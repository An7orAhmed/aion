const HYSTERESIS = 0.1
const MAX_PERIODS = 8
const MAX_CROSSINGS = 4000
const QUIET = 1e-9

function periodOf({ count, at, timeAt }, first = 0) {
  let [low, high] = [Infinity, -Infinity]
  for (let index = first; index < count; index++) {
    const value = at(index)
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  const size = high - low
  if (!(size > QUIET)) return { low, high, starts: [] }
  const middle = (low + high) / 2
  const starts = []
  let isArmed = false
  for (let index = first + 1; index < count && starts.length < MAX_CROSSINGS; index++) {
    const [before, value] = [at(index - 1), at(index)]
    if (value < middle - size * HYSTERESIS) isArmed = true
    if (!isArmed || value < middle) continue
    const ratio = value === before ? 1 : Math.max(0, Math.min(1, (middle - before) / (value - before)))
    starts.push(timeAt(index - 1) + ratio * (timeAt(index) - timeAt(index - 1)))
    isArmed = false
  }
  return { low, high, starts }
}

function windowOf(series, from, to) {
  const points = []
  for (let index = 1; index < series.count; index++) {
    const [t0, t1] = [series.timeAt(index - 1), series.timeAt(index)]
    if (t1 <= from || t0 >= to || t1 <= t0) continue
    const [x0, x1] = [series.at(index - 1), series.at(index)]
    const valueAt = time => x0 + (x1 - x0) * (time - t0) / (t1 - t0)
    const [start, end] = [Math.max(t0, from), Math.min(t1, to)]
    points.push([start, valueAt(start), end, valueAt(end)])
  }
  return points
}

const mean = (pieces, span) => pieces.reduce((sum, [t0, x0, t1, x1]) => sum + (x0 + x1) / 2 * (t1 - t0), 0) / span
const square = (pieces, span) => pieces.reduce((sum, [t0, x0, t1, x1]) => sum + (x0 * x0 + x0 * x1 + x1 * x1) / 3 * (t1 - t0), 0) / span

function partOf(pieces, omega, span) {
  let [re, im] = [0, 0]
  for (const [t0, x0, t1, x1] of pieces) {
    const width = t1 - t0
    if (!width) continue
    const half = omega * width / 2
    const middle = omega * (t0 + t1) / 2
    const level = (x0 + x1) / 2
    const rise = (x1 - x0) / 2
    const even = half < 1e-4 ? 1 - half * half / 6 : Math.sin(half) / half
    const odd = half < 1e-2 ? half / 3 - half ** 3 / 30 : (Math.sin(half) - half * Math.cos(half)) / (half * half)
    const [cos, sin] = [Math.cos(middle), Math.sin(middle)]
    re += width * (level * even * cos - rise * odd * sin)
    im += width * (level * even * sin + rise * odd * cos)
  }
  return 2 * Math.hypot(re, im) / span
}

export function harmonicsOf(series, orders = 25) {
  if (series.count < 3) return null
  const { starts } = periodOf(series)
  const isPeriodic = starts.length > 1
  const used = Math.min(starts.length - 1, MAX_PERIODS)
  const to = isPeriodic ? starts.at(-1) : series.timeAt(series.count - 1)
  const from = isPeriodic ? starts.at(-1 - used) : series.timeAt(0)
  const span = to - from
  if (!(span > 0)) return null
  const pieces = windowOf(series, from, to)
  const dc = mean(pieces, span)
  const ac = Math.sqrt(Math.max(0, square(pieces, span) - dc * dc))
  if (!isPeriodic || ac < QUIET) return { dc, ac, frequency: 0, peaks: [], thd: 0, rest: ac }
  const frequency = used / span
  const peaks = Array.from({ length: orders }, (_, index) => partOf(pieces, 2 * Math.PI * frequency * (index + 1), span))
  const rest = Math.sqrt(Math.max(0, ac * ac - peaks[0] ** 2 / 2))
  return { dc, ac, frequency, peaks, thd: peaks[0] > QUIET ? rest / (peaks[0] / Math.SQRT2) : 0, rest }
}
