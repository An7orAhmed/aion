const COUNTS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }
const CURVE_STEPS = 16

function tokens(text) {
  const commands = []
  let index = 0
  let current = null
  const skip = () => {
    while (index < text.length && /[\s,]/.test(text[index])) index++
  }
  const readNumber = () => {
    skip()
    const match = /^[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/i.exec(text.slice(index, index + 40))
    if (!match) throw new Error(`Bad SVG path near "${text.slice(index, index + 12)}"`)
    index += match[0].length
    return Number(match[0])
  }
  const readFlag = () => {
    skip()
    const flag = text[index++]
    if (flag !== '0' && flag !== '1') throw new Error('Bad arc flag in SVG path')
    return Number(flag)
  }
  for (skip(); index < text.length; skip()) {
    if (/[a-z]/i.test(text[index])) {
      current = text[index++]
      if (COUNTS[current.toUpperCase()] === undefined) throw new Error(`Unknown SVG command ${current}`)
      if (current.toUpperCase() === 'Z') {
        commands.push(['Z'])
        continue
      }
    } else if (!current || current.toUpperCase() === 'Z') throw new Error('SVG path must start with M')
    const kind = current.toUpperCase()
    const values = Array.from({ length: COUNTS[kind] }, (_, at) => kind === 'A' && (at === 3 || at === 4) ? readFlag() : readNumber())
    commands.push([current, ...values])
    if (current === 'M') current = 'L'
    if (current === 'm') current = 'l'
  }
  return commands
}

function arcPoints([x1, y1], [rx, ry, turn, large, sweep, x2, y2]) {
  if (!rx || !ry) return [[x2, y2]]
  const phi = turn * Math.PI / 180
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)]
  const [dx, dy] = [(x1 - x2) / 2, (y1 - y2) / 2]
  const [px, py] = [cos * dx + sin * dy, cos * dy - sin * dx]
  const grow = Math.max(1, Math.sqrt(px * px / (rx * rx) + py * py / (ry * ry)))
  const [a, b] = [Math.abs(rx) * grow, Math.abs(ry) * grow]
  const under = a * a * py * py + b * b * px * px
  const scale = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, under ? (a * a * b * b - under) / under : 0))
  const [ux, uy] = [scale * a * py / b, -scale * b * px / a]
  const [cx, cy] = [cos * ux - sin * uy + (x1 + x2) / 2, sin * ux + cos * uy + (y1 + y2) / 2]
  const start = Math.atan2((py - uy) / b, (px - ux) / a)
  let span = Math.atan2((-py - uy) / b, (-px - ux) / a) - start
  if (sweep && span < 0) span += Math.PI * 2
  if (!sweep && span > 0) span -= Math.PI * 2
  const steps = Math.max(2, Math.ceil(Math.abs(span) / (Math.PI / 18)))
  return Array.from({ length: steps }, (_, step) => {
    if (step === steps - 1) return [x2, y2]
    const angle = start + span * (step + 1) / steps
    return [cx + a * Math.cos(angle) * cos - b * Math.sin(angle) * sin, cy + a * Math.cos(angle) * sin + b * Math.sin(angle) * cos]
  })
}

const bezier = points => Array.from({ length: CURVE_STEPS }, (_, step) => {
  const t = (step + 1) / CURVE_STEPS
  let level = points
  while (level.length > 1) level = level.slice(1).map(([x, y], i) => [level[i][0] + (x - level[i][0]) * t, level[i][1] + (y - level[i][1]) * t])
  return level[0]
})

export function pathRings(text) {
  const rings = []
  let ring = null
  let at = [0, 0]
  let handle = null
  let last = ''
  for (const [command, ...values] of tokens(text)) {
    const kind = command.toUpperCase()
    if (kind === 'Z') {
      if (ring) at = ring[0]
      ring = null
      last = kind
      continue
    }
    const [ox, oy] = command === kind ? [0, 0] : at
    if (kind === 'M') {
      at = [ox + values[0], oy + values[1]]
      ring = [at]
      rings.push(ring)
      last = kind
      continue
    }
    if (!ring) {
      ring = [at]
      rings.push(ring)
    }
    const pairs = []
    if (!'AHV'.includes(kind)) for (let i = 0; i < values.length; i += 2) pairs.push([ox + values[i], oy + values[i + 1]])
    const mirrored = () => handle ? [2 * at[0] - handle[0], 2 * at[1] - handle[1]] : at
    let added
    if (kind === 'H') added = [[ox + values[0], at[1]]]
    else if (kind === 'V') added = [[at[0], oy + values[0]]]
    else if (kind === 'L') added = pairs
    else if (kind === 'A') added = arcPoints(at, [...values.slice(0, 5), ox + values[5], oy + values[6]])
    else {
      const isCubic = 'CS'.includes(kind)
      const isShort = 'ST'.includes(kind)
      if (isShort && !(isCubic ? 'CS' : 'QT').includes(last)) handle = null
      const curve = [at, ...(isShort ? [mirrored()] : []), ...pairs]
      handle = curve.at(-2)
      added = bezier(curve)
    }
    ring.push(...added)
    at = added.at(-1)
    last = kind
  }
  return rings.filter(points => points.length > 2)
}

export function fitRings(rings, size) {
  const xs = rings.flatMap(ring => ring.map(point => point[0]))
  const ys = rings.flatMap(ring => ring.map(point => point[1]))
  if (!xs.length) throw new Error('Empty SVG path')
  const bounds = list => list.reduce(([low, high], value) => [Math.min(low, value), Math.max(high, value)], [Infinity, -Infinity])
  const [[left, right], [top, bottom]] = [bounds(xs), bounds(ys)]
  const scale = size ? Math.min(size[0] / (right - left || 1), size[1] / (bottom - top || 1)) : 1
  return rings.map(ring => ring.map(([x, y]) => [(x - (left + right) / 2) * scale, ((top + bottom) / 2 - y) * scale]))
}
