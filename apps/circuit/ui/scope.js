import { formatValue } from '../shared/sim/value.js'
import { drawLogic, levelsOf, pulseOf } from './logic.js'

const MAX_ROWS = 60000
const MAX_NUMBERS = 8e6
const PAD = { left: 52, right: 10, top: 10, bottom: 20 }
const DIVISIONS = 5
const NARROW = 420

export function niceRange(low, high) {
  const size = Math.max(high - low, Math.abs(high) * 1e-3, 1e-6)
  const raw = size / DIVISIONS
  const decade = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 5, 10].map(factor => factor * decade).find(value => value >= raw * 0.999)
  const from = Math.floor(low / step + 1e-9)
  const to = Math.max(from + 1, Math.ceil(high / step - 1e-9))
  return { low: from * step, high: to * step, ticks: Array.from({ length: to - from + 1 }, (_, index) => (from + index) * step) }
}

export function createTrace(stride, limit = MAX_ROWS) {
  let data = new Float64Array(1024 * stride)
  let count = 0
  return {
    stride,
    add(rows) {
      const more = rows.length / stride
      if (count + more > limit) {
        const kept = Math.min(count, Math.floor(limit / 2))
        data.copyWithin(0, (count - kept) * stride, count * stride)
        count = kept
      }
      if ((count + more) * stride > data.length) {
        const grown = new Float64Array(Math.max((count + more) * stride, data.length * 2))
        grown.set(data.subarray(0, count * stride))
        data = grown
      }
      data.set(rows, count * stride)
      count += more
    },
    from(time) {
      let [low, high] = [0, count]
      while (low < high) {
        const middle = (low + high) >> 1
        if (data[middle * stride] < time) low = middle + 1
        else high = middle
      }
      return Math.max(0, low - 1)
    },
    at: (index, column) => data[index * stride + column],
    copy() {
      const held = createTrace(stride, limit)
      held.add(data.slice(0, count * stride))
      return held
    },
    count: () => count
  }
}

export function createRecord() {
  let trace = null
  return {
    trace: () => trace,
    add: rows => trace.add(rows),
    pulse: (column, span, time) => trace && pulseOf(levelsOf(trace, column, trace.from(Math.max(span, time) - span))),
    reset(stride) {
      trace = stride ? createTrace(stride, Math.min(MAX_ROWS, Math.floor(MAX_NUMBERS / stride))) : null
    }
  }
}

export function createScope(canvas, record) {
  const context = canvas.getContext('2d')
  let last = null
  let pointer = null

  const draw = ({ traces, span, time, isLogic, held = null }) => {
    last = { traces, span, time, isLogic, held }
    const trace = held || record.trace()
    const { clientWidth: width, clientHeight: height } = canvas
    if (!width || !height) return
    const ratio = devicePixelRatio || 1
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    if (!trace || !traces.length || !span) return
    const style = getComputedStyle(canvas)
    const [line, text] = [style.getPropertyValue('--line'), style.getPropertyValue('--muted')]
    const end = Math.max(span, time)
    const begin = end - span
    if (isLogic) return drawLogic({ context, width, height, trace, traces, begin, end, pointer, style })
    const first = trace.from(begin)
    let [low, high] = [Infinity, -Infinity]
    for (const { column } of traces) {
      for (let index = first; index < trace.count(); index++) {
        const value = trace.at(index, column)
        if (value < low) low = value
        if (value > high) high = value
      }
    }
    if (!Number.isFinite(low) || !Number.isFinite(high)) return
    const range = niceRange(Math.min(low, 0), Math.max(high, 0))
    const [plotW, plotH] = [width - PAD.left - PAD.right, height - PAD.top - PAD.bottom]
    const toX = value => PAD.left + (value - begin) / span * plotW
    const toY = value => PAD.top + (range.high - value) / (range.high - range.low) * plotH
    context.font = `10.5px ${style.fontFamily}`
    context.lineWidth = 1
    context.strokeStyle = line
    context.fillStyle = text
    context.textAlign = 'right'
    context.textBaseline = 'middle'
    for (const tick of range.ticks) {
      const y = Math.round(toY(tick)) + 0.5
      context.beginPath()
      context.moveTo(PAD.left, y)
      context.lineTo(width - PAD.right, y)
      context.stroke()
      context.fillText(formatValue(Math.abs(tick) < 1e-9 ? 0 : tick, 'V'), PAD.left - 6, y)
    }
    context.textBaseline = 'alphabetic'
    const columns = plotW < NARROW ? 2 : DIVISIONS
    for (let index = 0; index <= columns; index++) {
      const x = Math.round(PAD.left + index / columns * plotW) + 0.5
      context.beginPath()
      context.moveTo(x, PAD.top)
      context.lineTo(x, PAD.top + plotH)
      context.stroke()
      context.textAlign = index === 0 ? 'left' : index === columns ? 'right' : 'center'
      context.fillText(formatValue(begin + index / columns * span, 's', 4), x, height - 6)
    }
    context.save()
    context.beginPath()
    context.rect(PAD.left, PAD.top - 2, plotW, plotH + 4)
    context.clip()
    context.lineWidth = 1.6
    context.lineJoin = 'round'
    for (const { column, color } of traces) {
      context.strokeStyle = color
      context.beginPath()
      let pixel = -1
      let [least, most, close] = [0, 0, 0]
      for (let index = first; index < trace.count(); index++) {
        const x = toX(trace.at(index, 0))
        const y = toY(trace.at(index, column))
        if (pixel < 0) context.moveTo(x, y)
        if (Math.floor(x) === pixel) {
          least = Math.min(least, y)
          most = Math.max(most, y)
          close = y
          continue
        }
        if (pixel >= 0 && most > least) {
          context.lineTo(pixel + 0.5, least)
          context.lineTo(pixel + 0.5, most)
          context.lineTo(pixel + 0.5, close)
        }
        context.lineTo(x, y)
        pixel = Math.floor(x)
        least = most = close = y
      }
      if (most > least) context.lineTo(pixel + 0.5, close)
      context.stroke()
    }
    context.restore()
  }
  new ResizeObserver(() => last && draw(last)).observe(canvas)
  const point = at => {
    pointer = at
    if (last?.isLogic) draw(last)
  }
  canvas.addEventListener('pointermove', event => point(event.offsetX))
  canvas.addEventListener('pointerleave', () => point(null))
  return { draw }
}
