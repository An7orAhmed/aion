import { boardPads } from '../core.js'
import { boardHeat, trackRise } from '../heat.js'
import { computeAllPours } from '../pour.js'
import { environmentOf } from '../power.js'
import { formatValue } from '../sim/value.js'
import { isPlug } from '../sim/guess.js'
import { stackupOf } from '../stackup.js'
import { copperNet } from './copper.js'
import { fieldAt } from './magnet.js'

const COPPER_WARMS = 0.00393
const LEAST_WATTS = 1e-9
const LEAST_AMPS = 1e-9
const FIELD_CELLS = 1600
const FIELD_ROWS = 4
const PART_RISE = 0.8
const LIMIT = { board: 130, warm: 105, rise: 20, drop: 0.03, volts: 0.05, short: 2 }
const RATINGS = [[/(^|\D)0201(\D|$)/, 0.05], [/(^|\D)0402(\D|$)/, 0.063], [/(^|\D)0603(\D|$)/, 0.1], [/(^|\D)0805(\D|$)/, 0.125], [/(^|\D)1206(\D|$)/, 0.25], [/(^|\D)1210(\D|$)/, 0.5], [/(^|\D)2010(\D|$)/, 0.75], [/(^|\D)2512(\D|$)/, 1], [/axial/i, 0.25]]

const isResistor = ref => /^R\d/i.test(ref)
const ratingOf = footprint => RATINGS.find(([pattern]) => pattern.test(String(footprint ?? '').split(':').at(-1)))?.[1]
const show = value => Math.round(value * 10) / 10

function injectionsOf(copper, readers) {
  const loads = new Map()
  const known = new Map()
  for (const tap of copper.taps) if (readers.has(tap.key)) known.set(tap.key, (known.get(tap.key) || 0) + 1)
  copper.taps.forEach((tap, index) => {
    if (!known.has(tap.key)) return
    loads.set(index, readers.get(tap.key).map(({ column, share }) => [column, -share / known.get(tap.key)]))
  })
  const taps = []
  const islands = Map.groupBy([...loads.keys()], index => copper.islands[copper.taps[index].node])
  for (const [island, indexes] of islands) {
    for (const index of indexes) taps.push({ ...copper.taps[index], island, reads: loads.get(index) })
    const free = copper.taps.filter((tap, index) => copper.islands[tap.node] === island && !loads.has(index))
    const plugs = free.filter(tap => tap.isPlug)
    const feeds = plugs.length ? plugs : free.length ? [free[0]] : []
    for (const tap of feeds) taps.push({ ...tap, island, isFeed: true, part: 1 / feeds.length })
    if (!feeds.length) taps.push({ ...copper.taps[indexes[0]], island, isFeed: true, isGuess: true, part: 1 })
  }
  return { taps, isSplit: islands.size > 1 }
}

export function createBoardModel({ pcb, terminals, devices, nets: simNets = {} }) {
  const environment = environmentOf(pcb)
  const stackup = stackupOf(pcb)
  const pads = boardPads(pcb)
  const pours = computeAllPours(pcb, pads, { step: 0.25 })
  const thickness = Object.fromEntries(stackup.layers.map(({ name, t }) => [name, t]))
  const heights = {}
  let depth = stackup.height / 2
  stackup.layers.forEach(({ name, t }, index) => {
    heights[name] = depth - t / 2
    depth -= t + (stackup.gaps[index]?.h || 0)
  })
  const plugs = new Set(pcb.parts.filter(part => isPlug({ ref: part.ref, part: String(part.footprint ?? '') })).map(({ ref }) => ref))
  const origins = new Set(devices.filter(({ isSource }) => isSource).map(({ ref }) => ref))
  const marked = pads.map(pad => ({ ...pad, isPlug: plugs.has(pad.ref), isSource: plugs.has(pad.ref) || origins.has(pad.ref) }))
  const readers = Map.groupBy(terminals, ({ key }) => key)
  const names = [...new Set(pads.map(({ net }) => net).filter(Boolean))]
  let nodeBase = 0
  let trackBase = 0
  let cellBase = 0
  const nets = names.flatMap(net => {
    if (!marked.some(pad => pad.net === net && readers.has(pad.key))) return []
    const copper = copperNet({ pcb, net, pads: marked, pours, stackup })
    const { taps, isSplit } = injectionsOf(copper, readers)
    const basis = taps.map(tap => copper.solve(tap.node))
    const shares = basis.map(volts => Float64Array.from(copper.branches, ({ a, b, g }) => g * (volts[a] - volts[b])))
    const tracks = copper.branches.flatMap((branch, index) => branch.length ? [{ ...branch, branch: index }] : [])
    const made = { ...copper, taps, isSplit, basis, shares, tracks, nodeBase, trackBase, cellBase, sum: new Float64Array(taps.length ** 2), old: new Float64Array(taps.length ** 2), means: new Float64Array(taps.length), warm: 1, now: null, rms: null }
    nodeBase += copper.places.length
    trackBase += tracks.length
    cellBase += copper.cells.length
    return [made]
  })
  const silent = names.filter(net => !nets.some(item => item.net === net))
  const parts = new Map(pcb.parts.map(part => [part.ref, part]))
  const powers = devices.filter(({ ref }) => parts.has(ref)).map(device => ({ ...device, total: 0, old: 0, now: 0 }))
  let weight = 0
  let oldWeight = 0
  let heat = null
  let volts = new Map()

  const readNet = ({ taps }, rows, stride, count) => {
    const amps = taps.map(() => new Float64Array(count))
    taps.forEach(({ reads }, index) => {
      if (reads) for (let row = 0; row < count; row++) for (const [column, factor] of reads) amps[index][row] += rows[row * stride + column] * factor
    })
    const totals = new Map()
    taps.forEach(({ island, reads }, index) => {
      if (!reads) return
      if (!totals.has(island)) totals.set(island, new Float64Array(count))
      const total = totals.get(island)
      for (let row = 0; row < count; row++) total[row] += amps[index][row]
    })
    taps.forEach(({ island, isFeed, part }, index) => {
      if (isFeed) for (let row = 0; row < count; row++) amps[index][row] = -totals.get(island)[row] * part
    })
    return amps
  }
  const powerOf = (net, products) => {
    const out = new Float64Array(net.branches.length)
    const active = net.taps.map((_, index) => index).filter(index => products[index * net.taps.length + index] > LEAST_AMPS ** 2)
    for (const one of active) for (const other of active) {
      if (other < one) continue
      const product = products[one * net.taps.length + other] * (one === other ? 1 : 2)
      const [first, second] = [net.shares[one], net.shares[other]]
      for (let branch = 0; branch < out.length; branch++) out[branch] += product * first[branch] * second[branch]
    }
    return out.map(value => Math.sqrt(Math.max(0, value)))
  }
  const blend = (lists, factors) => {
    const out = new Float64Array(lists[0]?.length || 0)
    lists.forEach((list, index) => {
      const factor = factors[index]
      if (factor) for (let at = 0; at < out.length; at++) out[at] += factor * list[at]
    })
    return out
  }
  const potentials = net => {
    const drop = blend(net.basis, net.means)
    const feeds = new Map()
    const sign = Math.sign(volts.get(net.net) || 0) || -1
    const score = index => Math.abs(net.means[index]) * (net.taps[index].isSource ? 1e6 : 1) * (net.means[index] * sign > 0 ? 1.001 : 1)
    net.taps.forEach(({ island }, index) => {
      const best = feeds.get(island)
      if (best === undefined || score(index) > score(best)) feeds.set(island, index)
    })
    return drop.map((value, node) => feeds.has(net.islands[node]) ? (value - drop[net.taps[feeds.get(net.islands[node])].node]) * net.warm : NaN)
  }

  const turnPage = () => {
    for (const net of nets) [net.old, net.sum] = [net.sum, new Float64Array(net.sum.length)]
    for (const device of powers) [device.old, device.total] = [device.total, 0]
    oldWeight = weight
    weight = 0
  }
  const update = ({ rows, weights, stride, tau }) => {
    const count = weights.length
    const total = weights.reduce((sum, value) => sum + value, 0)
    if (!count || !(total > 0)) return false
    if (weight >= tau) turnPage()
    weight += total
    for (const net of nets) {
      const size = net.taps.length
      const amps = net.amps = readNet(net, rows, stride, count)
      const products = new Float64Array(size ** 2)
      net.means = Float64Array.from(amps, list => list.reduce((sum, value, row) => sum + value * weights[row], 0) / total)
      for (let one = 0; one < size; one++) for (let other = one; other < size; other++) {
        let sum = 0
        for (let row = 0; row < count; row++) sum += amps[one][row] * amps[other][row] * weights[row]
        products[one * size + other] = products[other * size + one] = sum / total
        net.sum[one * size + other] += sum
        net.sum[other * size + one] = net.sum[one * size + other]
      }
      net.now = blend(net.shares, net.means)
      net.rms = powerOf(net, products)
    }
    for (const device of powers) {
      let sum = 0
      for (let row = 0; row < count; row++) for (const { current, volts: at } of device.ends) sum += (at < 0 ? 0 : rows[row * stride + at]) * rows[row * stride + current] * weights[row]
      device.now = sum / total
      device.total += sum
    }
    volts = new Map(Object.entries(simNets).map(([net, column]) => {
      let sum = 0
      if (column !== undefined && column >= 0) for (let row = 0; row < count; row++) sum += rows[row * stride + column] * weights[row]
      return [net, sum / total]
    }))
    return true
  }

  const settled = net => powerOf(net, net.sum.map((value, index) => (value + net.old[index]) / (weight + oldWeight)))
  const wattsOf = () => {
    const found = new Map()
    for (const { ref, hasHeat, total, old } of powers) if (hasHeat) found.set(ref, Math.max(0, (found.get(ref) || 0) + (total + old) / (weight + oldWeight)))
    return found
  }

  const warmUp = ({ celsius = environment.temps.at(-1), air = environment.air } = {}) => {
    if (!(weight + oldWeight)) return null
    const watts = wattsOf()
    const sources = []
    const problems = []
    const { x, y, w, h } = pcb.outline
    const isOn = ({ x: left, y: top }) => left >= x && left <= x + w && top >= y && top <= y + h
    for (const [ref, power] of watts) {
      if (!(power > LEAST_WATTS)) continue
      const part = parts.get(ref)
      const areas = marked.filter(pad => pad.ref === ref && isOn(pad)).map(pad => ({ ...pad, layer: part.side === 'B' ? 'B.Cu' : 'F.Cu' }))
      if (areas.length) sources.push({ ref, power, areas })
      else problems.push(ref)
    }
    let copperWatts = 0
    for (const net of nets) {
      const rms = net.settled = settled(net)
      let [cold, warm] = [0, 0]
      net.branches.forEach((branch, index) => {
        if (!branch.from || !rms[index]) return
        const at = [0, 1].map(axis => (branch.from[axis] + branch.to[axis]) / 2)
        const loss = rms[index] ** 2 / branch.g
        const factor = 1 + COPPER_WARMS * ((heat ? heat.onLayer(branch.layer, at) : celsius) - 20)
        cold += loss
        warm += loss * factor
        if (loss * factor > LEAST_WATTS && isOn({ x: at[0], y: at[1] })) sources.push({ power: loss * factor, areas: [{ x: at[0], y: at[1], rw: Math.max(branch.width, Math.abs(branch.from[0] - branch.to[0])), rh: Math.max(branch.width, Math.abs(branch.from[1] - branch.to[1])), layer: branch.layer }] })
      })
      if (cold) net.warm = warm / cold
      copperWatts += warm
    }
    heat = boardHeat({ pcb, pads, pours, stackup, sources, environment: { ...environment, air }, celsius })
    return { heat, watts, copperWatts, problems, celsius }
  }

  const findings = ({ heat: map, watts, problems, celsius }) => {
    const found = []
    const add = (level, text, at, ids = []) => found.push({ level, text, at, ids })
    if (map.max > LIMIT.warm) add(map.max > LIMIT.board ? 'error' : 'warn', `Board ${show(map.max)}°C, FR4 limit ${LIMIT.board}°C`, map.at)
    const temps = new Map()
    for (const [ref, power] of watts) {
      const part = parts.get(ref)
      const board = power > LEAST_WATTS && !problems.includes(ref) ? map.under(ref) : map.onLayer(part.side === 'B' ? 'B.Cu' : 'F.Cu', [part.x, part.y])
      const chip = part.heat?.rth >= 0 ? board + power * part.heat.rth : null
      temps.set(ref, { watts: power, board, chip })
      if (chip !== null && part.heat.max && chip > part.heat.max) add('error', `${ref} ${show(chip)}°C, limit ${part.heat.max}°C`, [part.x, part.y], [part.id])
      const rating = isResistor(ref) && ratingOf(part.footprint)
      if (rating && power > rating) add('error', `${ref} burns ${formatValue(power, 'W')}, its size takes ${formatValue(rating, 'W')}`, [part.x, part.y], [part.id])
    }
    for (const net of nets) {
      const totals = new Map()
      for (const { id, length } of net.tracks) totals.set(id, (totals.get(id) || 0) + length)
      const worst = net.tracks.reduce((best, track) => {
        if (totals.get(track.id) < LIMIT.short) return best
        const index = stackup.layers.findIndex(({ name }) => name === track.layer)
        const amps = net.settled[track.branch]
        const rise = trackRise(amps, track.width, thickness[track.layer], index > 0 && index < stackup.layers.length - 1)
        return !best || rise > best.rise ? { rise, amps, track } : best
      }, null)
      if (worst?.rise > LIMIT.rise) {
        const { rise, amps, track } = worst
        const at = track.from.map((value, axis) => (value + track.to[axis]) / 2)
        const total = map.onLayer(track.layer, at) + rise
        add(total > LIMIT.board ? 'error' : 'warn', `${net.net}: ${track.width} mm track with ${formatValue(amps, 'A')} gets ${rise > 200 ? 'over 200' : show(rise)}°C hotter`, at, [track.id])
      }
      const drop = potentials(net)
      const level = Math.abs(volts.get(net.net) || 0)
      const far = net.taps.reduce((best, tap) => Math.abs(drop[tap.node]) > Math.abs(drop[best.node]) ? tap : best, net.taps[0])
      const lost = Math.abs(drop[far.node])
      if (lost > Math.max(LIMIT.volts, level * LIMIT.drop)) add('warn', `${net.net} loses ${formatValue(lost, 'V')} on the way to ${far.key}`, [far.x, far.y])
      if (net.isSplit) add('error', `${net.net} is not fully routed, its currents are not real`, [net.taps[0].x, net.taps[0].y])
    }
    for (const ref of problems) add('warn', `${ref} sits outside the board, its heat is missing`, [parts.get(ref).x, parts.get(ref).y], [parts.get(ref).id])
    if (map.ambient > celsius) add('info', `Air in the box ${show(map.ambient)}°C`, null)
    return { found, temps }
  }

  const resistance = () => {
    const out = new Float32Array(nodeBase).fill(NaN)
    for (const net of nets) {
      const grounds = new Map()
      net.taps.forEach(tap => { if (!grounds.has(tap.island) || tap.isPlug && !grounds.get(tap.island).isPlug) grounds.set(tap.island, tap) })
      for (const { node } of grounds.values()) net.resistances(node).forEach((ohms, index) => { if (!Number.isNaN(ohms)) out[net.nodeBase + index] = ohms })
    }
    return out
  }

  const wires = nets.map(net => {
    const list = net.branches.flatMap((branch, index) => branch.isContact ? [] : [{ index, ends: branch.via ? [...branch.at, heights[branch.layers[0]], ...branch.at, heights[branch.layers[1]]] : [...branch.from, heights[branch.layer], ...branch.to, heights[branch.layer]] }])
    const bodies = net.taps.map(tap => {
      const part = parts.get(tap.ref)
      const side = part.side === 'B' ? -1 : 1
      const face = side * stackup.height / 2
      return [tap.x, tap.y, face, part.x, part.y, face + side * PART_RISE]
    })
    return { list, segments: Float64Array.from([...list.flatMap(({ ends }) => ends), ...bodies.flat()]), count: list.length + bodies.length }
  })
  const magnetic = height => {
    const { x, y, w, h } = pcb.outline
    const size = Math.sqrt(w * h / FIELD_CELLS)
    const [cols, rows] = [Math.max(4, Math.round(w / size)), Math.max(4, Math.round(h / size))]
    const out = new Float32Array(cols * rows)
    const count = nets[0]?.amps?.[0]?.length || 0
    const picked = [...new Set(Array.from({ length: FIELD_ROWS }, (_, index) => Math.floor((index + 0.5) * count / FIELD_ROWS)))].filter(row => row < count)
    const top = stackup.height / 2 + height
    for (const row of picked) nets.forEach((net, index) => {
      const { list, count: size } = wires[index]
      const amps = blend(net.shares, net.amps.map(values => values[row]))
      const currents = new Float64Array(size)
      list.forEach(({ index: branch }, at) => { currents[at] = amps[branch] })
      net.amps.forEach((values, at) => { currents[list.length + at] = -values[row] })
      net.field = currents
      net.peak = currents.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
      if (index < nets.length - 1) return
      const peak = Math.max(...nets.map(item => item.peak))
      const used = nets.flatMap((item, at) => [...item.field].flatMap((value, k) => Math.abs(value) > peak * 1e-4 ? [[value, ...wires[at].segments.subarray(k * 6, k * 6 + 6)]] : []))
      const segments = Float64Array.from(used.flatMap(item => item.slice(1)))
      const live = Float64Array.from(used, ([value]) => value)
      for (let at = 0; at < out.length; at++) {
        const field = fieldAt([x + (at % cols + 0.5) * w / cols, y + (Math.floor(at / cols) + 0.5) * h / rows, top], segments, live)
        out[at] += (field[0] ** 2 + field[1] ** 2 + field[2] ** 2) / picked.length
      }
    })
    return { cols, rows, values: out.map(Math.sqrt) }
  }

  const layers = () => {
    const [now, rms] = [new Float32Array(trackBase), new Float32Array(trackBase)]
    const [potential, drop] = [new Float32Array(nodeBase).fill(NaN), new Float32Array(nodeBase).fill(NaN)]
    const [density, flow] = [new Float32Array(cellBase), new Float32Array(cellBase * 2)]
    const taps = []
    for (const net of nets) {
      net.tracks.forEach(({ branch }, index) => {
        now[net.trackBase + index] = net.now[branch]
        rms[net.trackBase + index] = net.rms[branch]
      })
      const lost = potentials(net)
      const level = volts.get(net.net) || 0
      lost.forEach((value, node) => {
        drop[net.nodeBase + node] = value
        potential[net.nodeBase + node] = level + value
      })
      const sides = new Float64Array(net.cells.length * 2)
      net.branches.forEach(({ cells, axis }, index) => {
        if (cells) for (const cell of cells) {
          sides[cell * 2 + axis] += net.rms[index] / 2
          flow[(net.cellBase + cell) * 2 + axis] += net.now[index] / 2
        }
      })
      net.cells.forEach(({ layer, size }, index) => { density[net.cellBase + index] = Math.hypot(sides[index * 2], sides[index * 2 + 1]) / (size * thickness[layer]) })
      net.taps.forEach(({ key, isGuess }, index) => isGuess || taps.push([key, net.means[index]]))
    }
    return { now, rms, potential, drop, density, flow, taps, watts: powers.map(({ ref, now: value, hasHeat }) => [ref, value, hasHeat]) }
  }

  const layout = () => ({
    thickness,
    height: stackup.height,
    environment,
    silent,
    tracks: nets.flatMap(({ net, tracks, nodeBase: base }) => tracks.map(({ id, layer, width, from, to, a, b }) => ({ net, id, layer, width, from, to, a: base + a, b: base + b }))),
    cells: nets.flatMap(({ net, cells, nodeBase: base }) => cells.map(({ layer, x, y, at, size, area, node }) => ({ net, layer, x, y, at, size, area, node: base + node }))),
    pads: nets.flatMap(({ net, taps, nodeBase: base }) => taps.map(({ key, ref, x, y, rw, rh, layers: on, node }) => ({ net, key, ref, x, y, rw, rh, layers: on, node: base + node })))
  })
  return { nets, layout, update, layers, warmUp, findings, resistance, magnetic }
}
