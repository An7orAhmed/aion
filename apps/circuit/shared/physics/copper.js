import { copperOhms, viaOhms } from '../heat.js'
import { netGraph } from '../paths.js'

const MESH_CELLS = 900
const MIN_MESH = 0.8
const CONTACT = 0.198
const PAD_REACH = 0.3
const LEG_AREA = 0.28
const LEAST_OHMS = 1e-6
const MAX_PROBES = 700

function meshOf({ pour, grid }, thickness) {
  const { ox, oy, cols, rows, step, mask } = grid
  const copper = mask.reduce((sum, on) => sum + on, 0)
  const block = Math.max(Math.ceil(MIN_MESH / step), Math.ceil(Math.sqrt(copper / MESH_CELLS)))
  const labels = new Int32Array(cols * rows).fill(-1)
  const cells = []
  const queue = []
  for (let start = 0; start < labels.length; start++) {
    if (!mask[start] || labels[start] >= 0) continue
    const [left, top] = [Math.floor(start % cols / block) * block, Math.floor(Math.floor(start / cols) / block) * block]
    const cell = { layer: pour.layer, count: 0, sumX: 0, sumY: 0, x: ox + left * step, y: oy + top * step, size: block * step }
    labels[start] = cells.length
    queue.push(start)
    while (queue.length) {
      const at = queue.pop()
      const [column, row] = [at % cols, Math.floor(at / cols)]
      cell.count++
      cell.sumX += column + 0.5
      cell.sumY += row + 0.5
      for (const [x, y] of [[column - 1, row], [column + 1, row], [column, row - 1], [column, row + 1]]) {
        if (x < left || y < top || x >= Math.min(cols, left + block) || y >= Math.min(rows, top + block)) continue
        const next = y * cols + x
        if (!mask[next] || labels[next] >= 0) continue
        labels[next] = cells.length
        queue.push(next)
      }
    }
    cells.push(cell)
  }
  const joins = new Map()
  const join = (one, other, axis) => {
    if (one < 0 || other < 0 || one === other) return
    const key = `${one} ${other}`
    if (!joins.has(key)) joins.set(key, { one, other, axis, lanes: 0 })
    joins.get(key).lanes++
  }
  for (let row = 0; row < rows; row++) for (let column = 0; column < cols; column++) {
    const at = row * cols + column
    if (column + 1 < cols) join(labels[at], labels[at + 1], 0)
    if (row + 1 < rows) join(labels[at], labels[at + cols], 1)
  }
  const sheet = copperOhms(1, 1, thickness)
  const touching = (x, y, halfW, halfH) => {
    const found = new Set()
    const clampTo = (value, limit) => Math.max(0, Math.min(limit - 1, value))
    const [x0, x1] = [-halfW, halfW].map(shift => clampTo(Math.floor((x + shift - ox) / step), cols))
    const [y0, y1] = [-halfH, halfH].map(shift => clampTo(Math.floor((y + shift - oy) / step), rows))
    for (let row = y0; row <= y1; row++) for (let column = x0; column <= x1; column++) if (labels[row * cols + column] >= 0) found.add(labels[row * cols + column])
    return [...found]
  }
  return {
    layer: pour.layer,
    cells: cells.map(({ count, sumX, sumY, ...cell }) => ({ ...cell, at: [ox + sumX / count * step, oy + sumY / count * step], area: count * step * step })),
    joins: [...joins.values()].map(({ one, other, axis, lanes }) => ({ one, other, axis, width: lanes * step, g: lanes / block / sheet })),
    contact: radius => Math.max(LEAST_OHMS, sheet / (2 * Math.PI) * Math.log(Math.max(1, CONTACT * block * step / radius))),
    touching
  }
}

export function copperNet({ pcb, net, pads, pours, stackup }) {
  const layers = stackup.layers.map(({ name }) => name)
  const thickness = Object.fromEntries(stackup.layers.map(({ name, t }) => [name, t]))
  const graph = netGraph(pcb, net, pads, layers, { isPhysical: true })
  const own = pads.filter(pad => pad.net === net)
  const meshes = pours.filter(({ pour }) => pour.net === net && layers.includes(pour.layer)).map(pour => meshOf(pour, thickness[pour.pour.layer]))
  const parent = Array.from({ length: graph.nodes.length }, (_, index) => index)
  const find = index => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]]
    return index
  }
  graph.nodes.forEach(({ links }, index) => links.forEach(({ to, piece }) => { if (!piece) parent[find(index)] = find(to) }))
  const places = []
  const numbers = new Map()
  const nodeOf = index => {
    const root = find(index)
    if (!numbers.has(root)) numbers.set(root, places.push(graph.nodes[root]) - 1)
    return numbers.get(root)
  }
  const branches = []
  graph.nodes.forEach(({ links }, index) => links.forEach(({ to, piece }) => {
    if (!piece || to < index) return
    const [a, b] = [nodeOf(index), nodeOf(to)]
    if (a === b) return
    if (piece.via) return branches.push({ a, b, g: 1 / viaOhms(stackup.gaps[piece.gap].h, piece.drill), via: true, at: graph.nodes[index].at, layers: [graph.nodes[index].layer, graph.nodes[to].layer], drill: piece.drill })
    const [from, end] = [graph.nodes[index].at, graph.nodes[to].at]
    const length = Math.hypot(end[0] - from[0], end[1] - from[1])
    branches.push({ a, b, g: 1 / Math.max(LEAST_OHMS, copperOhms(length, piece.width, thickness[piece.layer])), id: piece.id, layer: piece.layer, width: piece.width, from, to: end, length, area: piece.width * thickness[piece.layer] })
  }))
  const cells = []
  for (const mesh of meshes) {
    const base = places.length
    for (const cell of mesh.cells) {
      cells.push({ ...cell, node: places.length })
      places.push({ layer: cell.layer, at: cell.at })
    }
    const first = cells.length - mesh.cells.length
    for (const { one, other, axis, width, g } of mesh.joins) branches.push({ a: base + one, b: base + other, g, axis, cells: [first + one, first + other], width, area: width * thickness[mesh.layer], layer: mesh.layer, from: mesh.cells[one].at, to: mesh.cells[other].at })
    const tie = (node, [x, y], halfW, halfH) => {
      for (const cell of mesh.touching(x, y, halfW, halfH)) branches.push({ a: node, b: base + cell, g: 1 / mesh.contact(Math.min(halfW, halfH)), isContact: true })
    }
    own.forEach((pad, index) => {
      if (pad.layers.includes(mesh.layer)) tie(nodeOf(graph.pads[index].node), [pad.x, pad.y], pad.rw / 2 + PAD_REACH, pad.rh / 2 + PAD_REACH)
    })
    for (const { x, y, size } of (pcb.vias || []).filter(via => via.net === net)) {
      const index = graph.nodes.findIndex(node => node.layer === mesh.layer && Math.hypot(node.at[0] - x, node.at[1] - y) < 1e-4)
      if (index >= 0) tie(nodeOf(index), [x, y], size / 2, size / 2)
    }
    const tied = new Set()
    for (const { layer, width, from, to } of graph.segments) if (layer === mesh.layer) for (const point of [from, to]) {
      const index = graph.nodes.findIndex(node => node.layer === layer && Math.hypot(node.at[0] - point[0], node.at[1] - point[1]) < 1e-4)
      if (index < 0 || tied.has(index)) continue
      tied.add(index)
      tie(nodeOf(index), point, width / 2, width / 2)
    }
  }
  const legs = Map.groupBy(own.map((pad, index) => ({ ...pad, index })), ({ key }) => key)
  for (const [first, ...rest] of legs.values()) for (const pad of rest) {
    const [a, b] = [first, pad].map(({ index }) => nodeOf(graph.pads[index].node))
    const length = Math.hypot(pad.x - first.x, pad.y - first.y)
    if (a !== b) branches.push({ a, b, g: 1 / Math.max(LEAST_OHMS, copperOhms(length, LEG_AREA, 1)), isContact: true })
  }
  const taps = own.map((pad, index) => ({ ...pad, node: nodeOf(graph.pads[index].node) }))
  return { net, places, branches, cells, taps, ...createSolver(places.length, branches) }
}

function orderOf(starts, ends, first) {
  const seen = new Uint8Array(starts.length - 1)
  const degree = node => starts[node + 1] - starts[node]
  const walk = start => {
    const order = [start]
    seen[start] = 1
    for (let head = 0; head < order.length; head++) {
      const next = []
      for (let at = starts[order[head]]; at < starts[order[head] + 1]; at++) if (!seen[ends[at]]) {
        seen[ends[at]] = 1
        next.push(ends[at])
      }
      order.push(...next.sort((a, b) => degree(a) - degree(b)))
    }
    return order
  }
  const far = walk(first)
  for (const node of far) seen[node] = 0
  return walk(far.at(-1)).reverse()
}

function factorOf(order, starts, ends, gains, diagonal) {
  const size = order.length - 1
  const place = new Map(order.map((node, index) => [node, index]))
  const firsts = new Int32Array(size)
  const offsets = new Int32Array(size + 1)
  for (let row = 0; row < size; row++) {
    let first = row
    for (let at = starts[order[row]]; at < starts[order[row] + 1]; at++) first = Math.min(first, place.get(ends[at]))
    firsts[row] = first
    offsets[row + 1] = offsets[row] + row - first
  }
  const lower = new Float64Array(offsets[size])
  const pivots = new Float64Array(size)
  for (let row = 0; row < size; row++) {
    const [first, base] = [firsts[row], offsets[row] - firsts[row]]
    for (let at = starts[order[row]]; at < starts[order[row] + 1]; at++) {
      const column = place.get(ends[at])
      if (column < row) lower[base + column] -= gains[at]
    }
    for (let column = first; column < row; column++) {
      const other = offsets[column] - firsts[column]
      let value = lower[base + column]
      for (let k = Math.max(first, firsts[column]); k < column; k++) value -= lower[base + k] * lower[other + k]
      lower[base + column] = value
    }
    let pivot = diagonal[order[row]]
    for (let column = first; column < row; column++) {
      const value = lower[base + column] / pivots[column]
      pivot -= value * lower[base + column]
      lower[base + column] = value
    }
    pivots[row] = pivot
  }
  return values => {
    for (let row = 0; row < size; row++) {
      const base = offsets[row] - firsts[row]
      let value = values[row]
      for (let column = firsts[row]; column < row; column++) value -= lower[base + column] * values[column]
      values[row] = value
    }
    for (let row = 0; row < size; row++) values[row] /= pivots[row]
    for (let row = size - 1; row >= 0; row--) {
      const base = offsets[row] - firsts[row]
      const value = values[row]
      if (value) for (let column = firsts[row]; column < row; column++) values[column] -= lower[base + column] * value
    }
    return values
  }
}

function createSolver(size, branches) {
  const starts = new Int32Array(size + 1)
  for (const { a, b } of branches) {
    starts[a + 1]++
    starts[b + 1]++
  }
  for (let index = 0; index < size; index++) starts[index + 1] += starts[index]
  const [ends, gains, fill] = [new Int32Array(starts[size]), new Float64Array(starts[size]), starts.slice()]
  const diagonal = new Float64Array(size)
  for (const { a, b, g } of branches) for (const [from, to] of [[a, b], [b, a]]) {
    ends[fill[from]] = to
    gains[fill[from]++] = g
    diagonal[from] += g
  }
  const islands = new Int32Array(size).fill(-1)
  const members = []
  for (let start = 0; start < size; start++) {
    if (islands[start] >= 0) continue
    const order = orderOf(starts, ends, start)
    for (const node of order) islands[node] = members.length
    members.push({ order, solve: null })
  }
  const solve = node => {
    const member = members[islands[node]]
    const { order } = member
    member.solve ||= factorOf(order, starts, ends, gains, diagonal)
    const at = order.indexOf(node)
    const values = new Float64Array(order.length)
    if (at < order.length - 1) {
      values[at] = 1
      member.solve(values)
    }
    const volts = new Float64Array(size)
    order.forEach((place, index) => { volts[place] = index < order.length - 1 ? values[index] : 0 })
    return volts
  }
  const resistances = ground => {
    const nodes = members[islands[ground]].order.filter(node => node !== ground)
    const out = new Float64Array(size).fill(NaN)
    const base = solve(ground)
    out[ground] = 0
    const stride = Math.max(1, Math.ceil(nodes.length / MAX_PROBES))
    for (let index = 0; index < nodes.length; index += stride) out[nodes[index]] = base[ground] + solve(nodes[index])[nodes[index]] - 2 * base[nodes[index]]
    for (let isOpen = stride > 1; isOpen;) {
      isOpen = false
      for (const node of nodes) {
        if (!Number.isNaN(out[node])) continue
        let [sum, weight] = [0, 0]
        for (let at = starts[node]; at < starts[node + 1]; at++) if (!Number.isNaN(out[ends[at]])) {
          sum += out[ends[at]] * gains[at]
          weight += gains[at]
        }
        if (weight) out[node] = sum / weight
        else isOpen = true
      }
    }
    return out
  }
  return { islands, solve, resistances }
}
