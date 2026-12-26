import fsp from 'node:fs/promises'
import path from 'node:path'
import { exists, tilde } from '../../../core/files.js'
import { round } from '../../engineering/server/numbers.js'
import { deviation, mean, quantile } from '../../data/server/stats.js'
import { readTables } from '../../data/server/table.js'
import { MAX_POINTS, clean, transform } from './wave.js'

const HARMONICS = 10
const UNEVEN = 0.02

async function load({ file, column, time, rate }) {
  const [{ columns, rows }] = await readTables(file)
  const place = name => {
    const i = columns.indexOf(name)
    if (i < 0) throw new Error(`No column "${name}". There are: ${columns.join(', ')}`)
    return i
  }
  const [spot, clock] = [place(column), time ? place(time) : -1]
  if (!time && !(rate > 0)) throw new Error('Give "time", the column with seconds, or "rate" in samples per second')
  const bad = rows.findIndex(row => !Number.isFinite(row[spot]) || (time && !Number.isFinite(row[clock])))
  if (bad >= 0) throw new Error(`Row ${bad + 2} has no number`)
  if (rows.length < 8) throw new Error('Give 8 or more points')
  if (rows.length > MAX_POINTS) throw new Error(`Up to ${MAX_POINTS} points`)
  const y = rows.map(row => row[spot])
  if (!time) return { y, rate, columns, rows, spot }
  const gaps = rows.slice(1).map((row, i) => row[clock] - rows[i][clock])
  const gap = quantile([...gaps].sort((a, b) => a - b), 0.5)
  if (!(gap > 0)) throw new Error('The time must go up')
  const mainGap = (rows.at(-1)[clock] - rows[0][clock]) / (rows.length - 1)
  if (gaps.some(item => Math.abs(item - mainGap) > Math.max(UNEVEN, 0.5) * mainGap) || Math.abs(gap - mainGap) > UNEVEN * mainGap) throw new Error('The points are not evenly spaced in time')
  return { y, rate: 1 / mainGap, columns, rows, spot }
}

async function measure(input) {
  const { y, rate } = await load(input)
  const sorted = [...y].sort((a, b) => a - b)
  const [low, high] = [quantile(sorted, 0.05), quantile(sorted, 0.95)]
  const middle = (low + high) / 2
  const reach = (high - low) * 0.1
  const edges = []
  let isUp = y[0] > middle
  let crossed = null
  y.forEach((item, i) => {
    if (i && (y[i - 1] - middle) * (item - middle) <= 0 && item !== y[i - 1]) crossed = i - 1 + (middle - y[i - 1]) / (item - y[i - 1])
    if (isUp ? item < middle - reach : item > middle + reach) {
      isUp = !isUp
      edges.push({ at: crossed ?? i, isUp })
    }
  })
  const rises = edges.filter(edge => edge.isUp)
  const periods = rises.slice(1).map((edge, i) => edge.at - rises[i].at)
  const highs = edges.slice(0, -1).flatMap((edge, i) => edge.isUp ? [edges[i + 1].at - edge.at] : [])
  const average = mean(y)
  return {
    points: y.length,
    seconds: round(y.length / rate, 6),
    rate: round(rate, 6),
    mean: round(average, 6),
    rms: round(Math.sqrt(mean(y.map(item => item * item))), 6),
    'rms without mean': round(Math.sqrt(mean(y.map(item => (item - average) ** 2))), 6),
    min: sorted[0],
    max: sorted.at(-1),
    'peak to peak': round(sorted.at(-1) - sorted[0], 6),
    ...(periods.length ? { hertz: round(rate / mean(periods), 6), 'period jitter': `${round(deviation(periods) / rate, 3)} s`, duty: `${round(mean(highs) / mean(periods) * 100, 4)} %`, waves: periods.length } : { hertz: 'fewer than two whole waves' })
  }
}

async function spectrum({ peaks: wanted, ...input }) {
  const { y, rate } = await load(input)
  const average = mean(y)
  let n = 1
  while (n < y.length * 4 && n < MAX_POINTS) n *= 2
  if (n < y.length) n *= 2
  const [real, imaginary] = [new Float64Array(n), new Float64Array(n)]
  const weight = i => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / y.length)
  y.forEach((item, i) => (real[i] = (item - average) * weight(i)))
  transform(real, imaginary)
  const size = Array.from({ length: n / 2 }, (_, i) => Math.hypot(real[i], imaginary[i]) * 4 / y.length)
  const apart = Math.ceil(2 * n / y.length)
  const tops = size.flatMap((item, i) => i > apart / 2 && i < size.length - 1 && item >= size[i - 1] && item > size[i + 1] ? [i] : []).sort((a, b) => size[b] - size[a])
  const picked = []
  for (const top of tops) {
    if (picked.length >= Math.min(30, Math.max(1, wanted))) break
    if (picked.every(other => Math.abs(other - top) > apart)) picked.push(top)
  }
  if (!picked.length) throw new Error('The signal is flat')
  const exact = i => {
    const [a, b, c] = [size[i - 1], size[i], size[i + 1]]
    const move = (a - c) / (2 * (a - 2 * b + c)) || 0
    return { place: i + move, level: b - (a - c) * move / 4 }
  }
  const first = exact(picked[0])
  const around = place => {
    const from = Math.max(1, Math.round(place - apart / 2))
    return Math.max(...size.slice(from, Math.round(place + apart / 2) + 1))
  }
  const harmonics = Array.from({ length: HARMONICS - 1 }, (_, i) => first.place * (i + 2)).filter(place => place < size.length - apart).map(around)
  return {
    peaks: picked.map(exact).map(({ place, level }) => ({ hertz: round(place * rate / n, 6), size: round(level, 4), 'dB to first': round(20 * Math.log10(level / first.level), 3) })),
    mean: round(average, 5),
    ...(harmonics.length ? { distortion: `${round(Math.sqrt(harmonics.reduce((total, item) => total + item * item, 0)) / first.level * 100, 3)} %` } : {}),
    'finest step': `${round(rate / y.length, 3)} Hz`,
    'highest hertz': round(rate / 2, 6),
    note: 'Real waves above the highest hertz fold back and look like lower ones'
  }
}

async function filter({ kind, cutoff, order, live, out, ...input }) {
  if (!/\.csv$/i.test(out) || exists(out)) throw new Error('"out" must be a new .csv file')
  const { y, rate, columns, rows, spot } = await load(input)
  if (!(cutoff > 0 && cutoff < rate / 2)) throw new Error(`"cutoff" must be between 0 and ${round(rate / 2)} Hz`)
  if (!Number.isInteger(order) || order < 1 || order > 8) throw new Error('"order" is 1 to 8')
  const result = clean(y, { kind, order, cutoff, rate, live })
  if (!result.every(Number.isFinite)) throw new Error('The cutoff is too low for this order')
  const quoted = item => /[",\n]/.test(String(item ?? '')) ? `"${String(item).replaceAll('"', '""')}"` : item ?? ''
  const name = `${columns[spot]} ${kind} ${cutoff} Hz`
  await fsp.mkdir(path.dirname(out), { recursive: true })
  await fsp.writeFile(out, `${[[...columns, name], ...rows.map((row, i) => [...row, result[i]])].map(row => row.map(quoted).join(',')).join('\n')}\n`, { flag: 'wx' })
  const size = list => Math.sqrt(mean([...list].map(item => item * item)))
  return { file: tilde(out), column: name, points: y.length, 'rms before': round(size(y), 5), 'rms after': round(size(result), 5), note: live ? 'Runs forward like in a device, so it adds delay' : 'Runs forward and back, so no delay, and twice as strong. A device cannot do this live' }
}

export const tools = { measure, spectrum, filter }
