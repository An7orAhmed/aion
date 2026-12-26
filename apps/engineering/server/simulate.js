import { value } from './numbers.js'

const MAX_POINTS = 20000
const SHOWN = 60
const THERMAL = 0.025852
const LEAK = 1e-12

const add = (a, b) => [a[0] + b[0], a[1] + b[1]]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]]
const mul = (a, b) => [a[0] * b[0] - a[1] * b[1], a[0] * b[1] + a[1] * b[0]]
const div = (a, b) => {
  const size = b[0] * b[0] + b[1] * b[1]
  return [(a[0] * b[0] + a[1] * b[1]) / size, (a[1] * b[0] - a[0] * b[1]) / size]
}
const size = a => Math.hypot(a[0], a[1])

function solve(rows) {
  const n = rows.length
  for (let col = 0; col < n; col++) {
    let best = col
    for (let row = col + 1; row < n; row++) if (size(rows[row][col]) > size(rows[best][col])) best = row
    if (size(rows[best][col]) < 1e-18) throw new Error('No solution. Check for a floating node, a loop of voltage sources or a missing ground (node 0)')
    ;[rows[col], rows[best]] = [rows[best], rows[col]]
    for (let row = col + 1; row < n; row++) {
      if (!size(rows[row][col])) continue
      const factor = div(rows[row][col], rows[col][col])
      for (let k = col; k <= n; k++) rows[row][k] = sub(rows[row][k], mul(factor, rows[col][k]))
    }
  }
  const out = Array(n)
  for (let row = n - 1; row >= 0; row--) {
    let sum = rows[row][n]
    for (let k = row + 1; k < n; k++) sum = sub(sum, mul(rows[row][k], out[k]))
    out[row] = div(sum, rows[row][row])
  }
  return out
}

function source(words) {
  const text = words.join(' ')
  const shape = /(sin|pulse)\s*\(([^)]*)\)/i.exec(text)
  const list = shape ? shape[2].trim().split(/[\s,]+/).map(value) : []
  const ac = /\bac\s+(\S+)/i.exec(text)
  const plain = text.replace(/(sin|pulse)\s*\([^)]*\)/i, '').replace(/\bac\s+\S+/i, '').replace(/\bdc\b/i, '').trim()
  const dc = plain ? value(plain.split(/\s+/)[0]) : 0
  if (shape?.[1].toLowerCase() === 'sin') {
    const [offset = 0, peak = 0, hertz = 0, delay = 0] = list
    return { dc: offset, ac: ac ? value(ac[1]) : 0, at: t => t < delay ? offset : offset + peak * Math.sin(2 * Math.PI * hertz * (t - delay)) }
  }
  if (shape) {
    const [low = 0, high = 0, delay = 0, rise = 0, fall = 0, width = Infinity, period = Infinity] = list
    return {
      dc: low,
      ac: ac ? value(ac[1]) : 0,
      at: t => {
        if (t < delay) return low
        const p = Number.isFinite(period) ? (t - delay) % period : t - delay
        if (p < rise) return low + (high - low) * p / rise
        if (p < rise + width) return high
        return p < rise + width + fall ? high - (high - low) * (p - rise - width) / fall : low
      }
    }
  }
  return { dc, ac: ac ? value(ac[1]) : 0, at: () => dc }
}

function readNetlist(text) {
  const parts = []
  for (const raw of text.split(/\n|;/)) {
    const line = raw.trim()
    if (!line || /^[*#.]/.test(line)) continue
    const [name, a, b, ...rest] = line.split(/\s+/)
    const kind = name[0].toUpperCase()
    if (!'RCLVID'.includes(kind)) throw new Error(`"${name}" is not supported. Use R, C, L, V, I or D`)
    if (!a || !b || (!rest.length && kind !== 'D')) throw new Error(`Line "${line}" needs: name node node value`)
    if (parts.some(part => part.name === name)) throw new Error(`"${name}" is used twice`)
    const part = { name, kind, a, b }
    if (kind === 'V' || kind === 'I') part.source = source(rest)
    else if (kind !== 'D') {
      part.value = value(rest[0])
      if (!(part.value > 0)) throw new Error(`"${name}" must be above 0`)
    }
    parts.push(part)
  }
  if (!parts.length) throw new Error('The netlist is empty')
  const nodes = [...new Set(parts.flatMap(({ a, b }) => [a, b]))].filter(node => node !== '0' && node.toLowerCase() !== 'gnd')
  const place = node => nodes.indexOf(node)
  const branches = parts.filter(({ kind }) => kind === 'V' || kind === 'L')
  return { parts, nodes, place, branches }
}

function build({ parts, nodes, place, branches }, { mode, omega = 0, time = 0, step = 0, state, guess }) {
  const n = nodes.length + branches.length
  const rows = Array.from({ length: n }, () => Array.from({ length: n + 1 }, () => [0, 0]))
  const put = (row, col, amount) => row >= 0 && col >= 0 && (rows[row][col] = add(rows[row][col], amount))
  const conduct = (a, b, g) => {
    put(a, a, g)
    put(b, b, g)
    put(a, b, [-g[0], -g[1]])
    put(b, a, [-g[0], -g[1]])
  }
  const inject = (a, b, amount) => {
    if (a >= 0) rows[a][n] = sub(rows[a][n], [amount, 0])
    if (b >= 0) rows[b][n] = add(rows[b][n], [amount, 0])
  }
  nodes.forEach((_, i) => put(i, i, [LEAK, 0]))
  for (const part of parts) {
    const a = place(part.a)
    const b = place(part.b)
    if (part.kind === 'R') conduct(a, b, [1 / part.value, 0])
    if (part.kind === 'C') {
      if (mode === 'ac') conduct(a, b, [0, omega * part.value])
      if (mode === 'tran') {
        const g = 2 * part.value / step
        const last = state.get(part.name)
        conduct(a, b, [g, 0])
        inject(a, b, -(g * last.volts + last.amps))
      }
    }
    if (part.kind === 'I') inject(a, b, mode === 'ac' ? part.source.ac : mode === 'tran' ? part.source.at(time) : part.source.dc)
    if (part.kind === 'D') {
      const v = guess.get(part.name)
      const g = LEAK * Math.exp(v / THERMAL) / THERMAL + LEAK
      conduct(a, b, [g, 0])
      if (mode !== 'ac') inject(a, b, LEAK * (Math.exp(v / THERMAL) - 1) - g * v)
    }
    if (part.kind === 'V' || part.kind === 'L') {
      const row = nodes.length + branches.indexOf(part)
      put(a, row, [1, 0])
      put(b, row, [-1, 0])
      put(row, a, [1, 0])
      put(row, b, [-1, 0])
      if (part.kind === 'V') rows[row][n] = [mode === 'ac' ? part.source.ac : mode === 'tran' ? part.source.at(time) : part.source.dc, 0]
      else if (mode === 'ac') put(row, row, [0, -omega * part.value])
      else if (mode === 'tran') {
        const r = 2 * part.value / step
        const last = state.get(part.name)
        put(row, row, [-r, 0])
        rows[row][n] = [-(r * last.amps + last.volts), 0]
      }
    }
  }
  return rows
}

const across = (net, answer, { a, b }) => {
  const at = node => net.place(node) >= 0 ? answer[net.place(node)][0] : 0
  return at(a) - at(b)
}

function settle(net, options, guess) {
  const diodes = net.parts.filter(({ kind }) => kind === 'D')
  for (let round = 0; round < 300; round++) {
    const answer = solve(build(net, { ...options, guess }))
    let isDone = true
    for (const diode of diodes) {
      const old = guess.get(diode.name)
      const wanted = across(net, answer, diode)
      const next = wanted > 0.6 && wanted > old + 2 * THERMAL ? old + THERMAL * Math.log1p((wanted - old) / THERMAL) : Math.max(wanted, -200)
      if (Math.abs(next - old) > 1e-6) isDone = false
      guess.set(diode.name, next)
    }
    if (isDone) return answer
  }
  throw new Error('The diodes did not settle. Add a series resistor')
}

const round = number => Number(number.toPrecision(5))
const report = (net, answer) => ({
  volts: Object.fromEntries(net.nodes.map((node, i) => [node, round(answer[i][0])])),
  amps: Object.fromEntries(net.branches.map((part, i) => [part.name, round(answer[net.nodes.length + i][0])]))
})
const thin = list => list.length <= SHOWN ? list : Array.from({ length: SHOWN }, (_, i) => list[Math.round(i * (list.length - 1) / (SHOWN - 1))])

export function simulate({ netlist, analysis, from, to, points, stop, step, watch }) {
  const net = readNetlist(netlist)
  const shown = watch?.length ? watch : net.nodes
  for (const node of shown) if (!net.nodes.includes(node)) throw new Error(`No node "${node}". Nodes: ${net.nodes.join(', ')}`)
  const guess = new Map(net.parts.filter(({ kind }) => kind === 'D').map(({ name }) => [name, 0.6]))
  const start = settle(net, { mode: 'dc' }, guess)
  if (analysis === 'dc') return report(net, start)

  if (analysis === 'ac') {
    if (!net.parts.some(part => part.source?.ac)) throw new Error('Give one source an AC size, like: V1 in 0 ac 1')
    const low = value(from)
    const high = value(to)
    if (!(low > 0 && high > low)) throw new Error('"from" must be above 0 and below "to"')
    const count = Math.min(Math.max(2, points), 500)
    return {
      sweep: Array.from({ length: count }, (_, i) => {
        const hertz = low * (high / low) ** (i / (count - 1))
        const answer = solve(build(net, { mode: 'ac', omega: 2 * Math.PI * hertz, guess }))
        return { hertz: round(hertz), ...Object.fromEntries(shown.flatMap(node => {
          const v = answer[net.place(node)]
          return [[`${node} dB`, round(20 * Math.log10(size(v) || 1e-20))], [`${node} deg`, round(Math.atan2(v[1], v[0]) * 180 / Math.PI)]]
        })) }
      })
    }
  }

  const end = value(stop)
  const dt = step ? value(step) : end / 1000
  const count = Math.round(end / dt)
  if (!(count >= 1 && count <= MAX_POINTS)) throw new Error(`stop / step must be 1 to ${MAX_POINTS}`)
  const state = new Map()
  for (const part of net.parts) {
    if (part.kind === 'C') state.set(part.name, { volts: across(net, start, part), amps: 0 })
    if (part.kind === 'L') state.set(part.name, { volts: 0, amps: start[net.nodes.length + net.branches.indexOf(part)][0] })
  }
  const rows = [{ seconds: 0, ...Object.fromEntries(shown.map(node => [node, round(start[net.place(node)][0])])) }]
  for (let i = 1; i <= count; i++) {
    const time = i * dt
    const answer = settle(net, { mode: 'tran', time, step: dt, state }, guess)
    for (const part of net.parts) {
      const last = state.get(part.name)
      if (!last) continue
      const volts = across(net, answer, part)
      const amps = part.kind === 'C' ? 2 * part.value / dt * (volts - last.volts) - last.amps : answer[net.nodes.length + net.branches.indexOf(part)][0]
      state.set(part.name, { volts, amps })
    }
    rows.push({ seconds: round(time), ...Object.fromEntries(shown.map(node => [node, round(answer[net.place(node)][0])])) })
  }
  const facts = Object.fromEntries(shown.map(node => {
    const list = rows.map(row => row[node])
    return [node, { min: Math.min(...list), max: Math.max(...list), average: round(list.reduce((sum, item) => sum + item, 0) / list.length), end: list.at(-1) }]
  }))
  return { facts, steps: count, samples: thin(rows) }
}
