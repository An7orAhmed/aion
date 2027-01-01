import { formatValue } from '../shared/sim/value.js'

const LANE = { max: 34, min: 16, gap: 5 }
const PAD = { left: 10, right: 10, top: 6, bottom: 20 }
const DIVISIONS = 5
const NARROW = 420
const FLAT = 0.5
const FLAT_LEVEL = 1.4

export function levelsOf(trace, column, first) {
  let [low, high] = [Infinity, -Infinity]
  for (let index = first; index < trace.count(); index++) {
    const value = trace.at(index, column)
    if (value < low) low = value
    if (value > high) high = value
  }
  const middle = high - low < FLAT ? FLAT_LEVEL : (low + high) / 2
  const edges = []
  let isHigh = first < trace.count() && trace.at(first, column) >= middle
  const started = isHigh
  for (let index = first + 1; index < trace.count(); index++) {
    const next = trace.at(index, column) >= middle
    if (next === isHigh) continue
    isHigh = next
    edges.push({ time: trace.at(index, 0), isHigh })
  }
  return { started, edges }
}

export function pulseOf({ edges }) {
  const rises = edges.filter(({ isHigh }) => isHigh)
  if (rises.length < 2) return null
  const [from, to] = [rises[0].time, rises.at(-1).time]
  let high = 0
  for (const [index, edge] of edges.entries()) if (edge.isHigh && edge.time < to) high += edges[index + 1].time - edge.time
  return { frequency: (rises.length - 1) / (to - from), duty: high / (to - from) }
}

export function drawLogic({ context, width, height, trace, traces, begin, end, pointer, style }) {
  const [line, text, panel] = ['--line', '--muted', '--panel'].map(name => style.getPropertyValue(name))
  const plotW = width - PAD.left - PAD.right
  const lane = Math.max(LANE.min, Math.min(LANE.max, (height - PAD.top - PAD.bottom) / traces.length))
  const bottom = Math.min(height - PAD.bottom, PAD.top + lane * traces.length)
  const toX = time => PAD.left + (time - begin) / (end - begin) * plotW
  const first = trace.from(begin)
  context.font = `10.5px ${style.fontFamily}`
  context.lineWidth = 1
  context.strokeStyle = line
  context.fillStyle = text
  const columns = plotW < NARROW ? 2 : DIVISIONS
  for (let index = 0; index <= columns; index++) {
    const x = Math.round(PAD.left + index / columns * plotW) + 0.5
    context.beginPath()
    context.moveTo(x, PAD.top)
    context.lineTo(x, bottom)
    context.stroke()
    context.textAlign = index === 0 ? 'left' : index === columns ? 'right' : 'center'
    context.fillText(formatValue(begin + index / columns * (end - begin), 's', 4), x, height - 6)
  }
  const last = trace.count() ? toX(Math.min(end, trace.at(trace.count() - 1, 0))) : PAD.left
  for (const [index, { column, color, net }] of traces.entries()) {
    const [top, base] = [PAD.top + index * lane + LANE.gap, PAD.top + (index + 1) * lane - LANE.gap / 2]
    if (top > height - PAD.bottom) break
    const { started, edges } = levelsOf(trace, column, first)
    const yOf = isHigh => isHigh ? top : base
    context.strokeStyle = context.fillStyle = color
    context.lineWidth = 1.5
    context.beginPath()
    let [x, isHigh] = [Math.max(PAD.left, toX(trace.at(first, 0))), started]
    context.moveTo(x, yOf(isHigh))
    for (const edge of [...edges, { time: null, isHigh: null }]) {
      const next = edge.time === null ? last : Math.max(PAD.left, toX(edge.time))
      context.lineTo(next, yOf(isHigh))
      if (isHigh) {
        context.globalAlpha = 0.14
        context.fillRect(x, top, next - x, base - top)
        context.globalAlpha = 1
      }
      if (edge.time === null) break
      context.lineTo(next, yOf(edge.isHigh))
      ;[x, isHigh] = [next, edge.isHigh]
    }
    context.stroke()
    const size = context.measureText(net).width
    context.globalAlpha = 0.85
    context.fillStyle = panel
    context.fillRect(PAD.left + 2, top, size + 8, 14)
    context.globalAlpha = 1
    context.fillStyle = color
    context.textAlign = 'left'
    context.fillText(net, PAD.left + 6, top + 11)
  }
  if (pointer === null || pointer < PAD.left || pointer > width - PAD.right) return
  const label = formatValue(begin + (pointer - PAD.left) / plotW * (end - begin), 's', 5)
  const size = context.measureText(label).width + 10
  const at = Math.min(Math.max(pointer - size / 2, PAD.left), width - PAD.right - size)
  context.strokeStyle = text
  context.setLineDash([3, 3])
  context.beginPath()
  context.moveTo(pointer, PAD.top)
  context.lineTo(pointer, bottom)
  context.stroke()
  context.setLineDash([])
  context.fillStyle = panel
  context.fillRect(at, height - 18, size, 16)
  context.fillStyle = style.getPropertyValue('--text')
  context.textAlign = 'left'
  context.fillText(label, at + 5, height - 6)
}
