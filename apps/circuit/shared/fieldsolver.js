const LIGHT = 299792458
const EPS0 = 8.8541878128e-12
const GROWTH = 1.3
const BOX = 12
const MAX_ROUNDS = 1500
const TOLERANCE = 1e-7
const ROUGH = 1e-4
const FIXED = 0.97
const EDGE = 2e-6

function graded(from, to, startStep, endStep) {
  const span = to - from
  const [left, right] = [[0], [0]]
  let [low, high] = [startStep, endStep]
  while (left.at(-1) + right.at(-1) < span) {
    if (low <= high) {
      left.push(left.at(-1) + low)
      low *= GROWTH
    } else {
      right.push(right.at(-1) + high)
      high *= GROWTH
    }
  }
  const scale = span / (left.at(-1) + right.at(-1))
  return [...left.map(at => from + at * scale), ...right.slice(0, -1).reverse().map(at => to - at * scale)].slice(1)
}

function axis(marks, fine, farStep) {
  const stops = [...new Set(marks.map(mark => Number(mark.toFixed(6))))].sort((a, b) => a - b)
  const lines = [stops[0]]
  for (let index = 1; index < stops.length; index++) {
    const start = index === 1 ? farStep.low : fine
    const end = index === stops.length - 1 ? farStep.high : fine
    lines.push(...graded(stops[index - 1], stops[index], start, end))
  }
  return Float64Array.from(lines)
}

function geometryOf({ width, copper, below, above, left, right, pair, guard, isEven, isRough, mask }) {
  const base = below.h
  const top = base + copper
  const traces = pair ? [[-pair / 2 - width, -pair / 2, 0.5], [pair / 2, pair / 2 + width, isEven ? 0.5 : -0.5]] : [[-width / 2, width / 2, 1]]
  const [first, last] = [traces[0][0], traces.at(-1)[1]]
  const reach = BOX * Math.max(width, copper, below.plane ? below.h : 0, above?.plane ? above.h : 0, left || 0, right || 0, pair || 0, below.plane || above?.plane ? 0 : below.h)
  const cover = above ? null : mask
  const yLow = below.plane ? 0 : -reach
  const yHigh = above ? top + above.h + (above.plane ? 0 : reach) : top + reach
  const grounds = [...(left ? [[first - left - reach, first - left]] : []), ...(right ? [[last + right, last + right + reach]] : []), ...(pair && guard && guard * 2 < pair ? [[guard - pair / 2, pair / 2 - guard]] : [])]
  const [xLow, xHigh] = [first - (left || 0) - reach, last + (right || 0) + reach]
  const fine = (isRough ? 2 : 1) * Math.min(copper / 4, width / 16, below.h / 12, ...[left, right, pair, guard].filter(Boolean).map(gap => gap / 10), ...(above ? [above.h / 12] : []))
  const xs = axis([xLow, xHigh, ...traces.flatMap(([a, b]) => cover ? [a - cover.t, a, b, b + cover.t] : [a, b]), ...grounds.flatMap(([a, b]) => [a, b]).filter(x => x > xLow && x < xHigh)], fine, { low: Infinity, high: Infinity })
  const ys = axis([yLow, ...(below.plane ? [] : [0]), base, ...(cover ? [base + cover.t, top + cover.t] : []), top, ...(above ? [top + above.h] : []), yHigh], fine, { low: below.plane ? fine * 2 : Infinity, high: above?.plane ? fine * 2 : Infinity })
  const material = (x, y) => {
    if (y < base) return y > 0 ? below.er : 1
    if (above) return y < top + above.h ? above.er : 1
    if (!cover) return 1
    const isOver = [...traces, ...grounds].some(([a, b]) => x > a - cover.t && x < b + cover.t)
    return y < base + cover.t || (isOver && y < top + cover.t) ? cover.er : 1
  }
  const conductor = (x, y) => {
    if (y < base - EDGE || y > top + EDGE) return null
    const trace = traces.find(([a, b]) => x >= a - EDGE && x <= b + EDGE)
    if (trace) return trace[2]
    return grounds.some(([a, b]) => x >= a - EDGE && x <= b + EDGE) ? 0 : null
  }
  return { xs, ys, material, conductor }
}

function capacitance({ xs, ys, material, conductor }, isAir, tolerance) {
  const [cols, rows] = [xs.length, ys.length]
  const total = cols * rows
  const [east, north, diagonal, volts, free] = [new Float64Array(total), new Float64Array(total), new Float64Array(total), new Float64Array(total), new Uint8Array(total)]
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const at = j * cols + i
    const held = conductor(xs[i], ys[j])
    const isEdge = !i || !j || i === cols - 1 || j === rows - 1
    if (held !== null) volts[at] = held
    else if (!isEdge) free[at] = 1
  }
  for (let j = 0; j < rows - 1; j++) for (let i = 0; i < cols - 1; i++) {
    const at = j * cols + i
    const [dx, dy] = [xs[i + 1] - xs[i], ys[j + 1] - ys[j]]
    const er = isAir ? 1 : material(xs[i] + dx / 2, ys[j] + dy / 2)
    east[at] += er * dy / dx / 2
    east[at + cols] += er * dy / dx / 2
    north[at] += er * dx / dy / 2
    north[at + 1] += er * dx / dy / 2
  }
  for (let at = 0; at < total; at++) diagonal[at] = east[at] + north[at] + (at % cols ? east[at - 1] : 0) + (at >= cols ? north[at - cols] : 0)

  const pivot = new Float64Array(total)
  for (let at = 0; at < total; at++) {
    if (!free[at]) continue
    let value = diagonal[at]
    const [west, south] = [at - 1, at - cols]
    if (free[west]) value -= east[west] * (east[west] + FIXED * (free[west + cols] ? north[west] : 0)) / pivot[west]
    if (free[south]) value -= north[south] * (north[south] + FIXED * (free[south + 1] ? east[south] : 0)) / pivot[south]
    pivot[at] = value
  }
  const residual = new Float64Array(total)
  const step = new Float64Array(total)
  const smooth = new Float64Array(total)
  const image = new Float64Array(total)
  const apply = (from, into) => {
    for (let at = 0; at < total; at++) if (free[at]) into[at] = diagonal[at] * from[at] - east[at] * from[at + 1] - east[at - 1] * from[at - 1] - north[at] * from[at + cols] - north[at - cols] * from[at - cols]
  }
  const precondition = () => {
    for (let at = 0; at < total; at++) if (free[at]) smooth[at] = (residual[at] + (free[at - 1] ? east[at - 1] * smooth[at - 1] : 0) + (free[at - cols] ? north[at - cols] * smooth[at - cols] : 0)) / pivot[at]
    for (let at = total - 1; at >= 0; at--) if (free[at]) smooth[at] += ((free[at + 1] ? east[at] * smooth[at + 1] : 0) + (free[at + cols] ? north[at] * smooth[at + cols] : 0)) / pivot[at]
  }
  const dot = (one, other) => {
    let sum = 0
    for (let at = 0; at < total; at++) if (free[at]) sum += one[at] * other[at]
    return sum
  }
  apply(volts, image)
  for (let at = 0; at < total; at++) if (free[at]) residual[at] = -image[at]
  precondition()
  step.set(smooth)
  let power = dot(residual, smooth)
  const goal = power * tolerance ** 2
  let round = 0
  while (power > goal && power > 0) {
    if (++round > MAX_ROUNDS) throw new Error('The field solver did not settle')
    apply(step, image)
    const share = power / dot(step, image)
    for (let at = 0; at < total; at++) if (free[at]) {
      volts[at] += share * step[at]
      residual[at] -= share * image[at]
    }
    precondition()
    const next = dot(residual, smooth)
    for (let at = 0; at < total; at++) if (free[at]) step[at] = smooth[at] + next / power * step[at]
    power = next
  }
  let energy = 0
  for (let at = 0; at < total; at++) {
    if (at % cols < cols - 1) energy += east[at] * (volts[at + 1] - volts[at]) ** 2
    if (at < total - cols) energy += north[at] * (volts[at + cols] - volts[at]) ** 2
  }
  return energy * EPS0
}

const MAX_CACHE = 4000
const cache = new Map()

export function solveLine(line) {
  const key = JSON.stringify(line, (name, value) => typeof value === 'number' ? Number(value.toFixed(4)) : value)
  const known = cache.get(key)
  if (known) return known
  if (!(line.width > 0 && line.copper > 0 && line.below?.h > 0)) throw new Error('A line needs width, copper and height')
  const geometry = geometryOf(line)
  const [filled, air] = [false, true].map(isAir => capacitance(geometry, isAir, line.isRough ? ROUGH : TOLERANCE))
  const er = filled / air
  const result = { ohms: 1 / (LIGHT * Math.sqrt(filled * air)), er, psPerMm: Math.sqrt(er) / LIGHT * 1e9 }
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value)
  cache.set(key, result)
  return result
}

export function widthFor(ohms, line, [low, high] = [0.05, 8]) {
  if (solveLine({ ...line, width: low }).ohms < ohms || solveLine({ ...line, width: high }).ohms > ohms) return null
  while (high - low > 0.002) {
    const middle = Math.sqrt(low * high)
    if (solveLine({ ...line, width: middle }).ohms > ohms) low = middle
    else high = middle
  }
  return (low + high) / 2
}

export function coupling(line) {
  const [odd, even] = [solveLine(line), solveLine({ ...line, isEven: true })]
  const [oddOhms, evenOhms] = [odd.ohms / 2, even.ohms / 2]
  return { odd: oddOhms, even: evenOhms, near: (evenOhms - oddOhms) / (evenOhms + oddOhms) / 2, farPs: even.psPerMm - odd.psPerMm, psPerMm: (even.psPerMm + odd.psPerMm) / 2 }
}
