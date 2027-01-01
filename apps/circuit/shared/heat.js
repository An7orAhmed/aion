import { outlinePolygon, pointInPolygon } from './geometry.js'

const COPPER = 390
const FR4_ACROSS = 0.8
const FR4_THROUGH = 0.3
const PLATING = 0.02
const GLOW = 0.9 * 5.670374e-8
const FINE = 0.2
const MAX_CELLS = 6000
const SHARED = 0.97
const SETTLED = 1e-6
const MAX_ROUNDS = 5000
const KELVIN = 273.15
const BOX_LOSS = 5
const BOX_ROOM = { side: 10, height: 30 }

export const AIR = ['open', 'fan', 'sealed']
export const ENVIRONMENT = { temps: [0, 25, 50], air: 'open', altitude: 0, wind: 1 }

const airDensity = altitude => (1 - 2.25577e-5 * altitude) ** 5.2559 * 288.15 / (288.15 - 0.0065 * altitude)
export const copperOhms = (length, width, thickness, celsius = 20) => 1.724e-8 * (1 + 0.00393 * (celsius - 20)) * length / (width * thickness) * 1000
export const trackRise = (amps, width, thickness, isInner) => (amps / ((isInner ? 0.024 : 0.048) * (width * thickness / 0.0254 ** 2) ** 0.725)) ** (1 / 0.44)

export const viaOhms = (length, drill) => copperOhms(length, Math.PI * (drill + PLATING), PLATING)

export function surfaceLoss(rise, ambient, { air, altitude, wind }, side) {
  const density = airDensity(altitude)
  const metres = side / 1000
  const surface = ambient + rise + KELVIN
  const glow = GLOW * (surface ** 2 + (ambient + KELVIN) ** 2) * (surface + ambient + KELVIN)
  const still = up => (up ? 1.32 : 0.59) * (Math.max(rise, 0.5) / metres) ** 0.25 * Math.sqrt(density)
  const moved = air === 'fan' ? 3.9 * Math.sqrt(wind * density / metres) : 0
  return { top: Math.max(moved, still(true)) + glow, bottom: Math.max(moved, still(false)) + glow }
}

export function boxRise(watts, { w, h }) {
  const [a, b, c] = [w + 2 * BOX_ROOM.side, h + 2 * BOX_ROOM.side, BOX_ROOM.height].map(mm => mm / 1000)
  return watts / (BOX_LOSS * 2 * (a * b + a * c + b * c))
}

function gridOf(outline) {
  const step = Math.max(0.8, Math.sqrt(outline.w * outline.h / MAX_CELLS))
  const [cols, rows] = [Math.max(2, Math.round(outline.w / step)), Math.max(2, Math.round(outline.h / step))]
  const [dx, dy] = [outline.w / cols, outline.h / rows]
  const shape = outlinePolygon(outline)
  const inside = new Uint8Array(cols * rows)
  for (let row = 0; row < rows; row++) for (let column = 0; column < cols; column++) inside[row * cols + column] = pointInPolygon([outline.x + (column + 0.5) * dx, outline.y + (row + 0.5) * dy], shape) ? 1 : 0
  const cellAt = (x, y) => {
    const [column, row] = [Math.floor((x - outline.x) / dx), Math.floor((y - outline.y) / dy)]
    return column < 0 || row < 0 || column >= cols || row >= rows ? -1 : row * cols + column
  }
  return { x: outline.x, y: outline.y, cols, rows, dx, dy, inside, cellAt }
}

function copperShare(grid, layer, { pcb, pads, pours }) {
  const share = new Float64Array(grid.cols * grid.rows)
  const area = grid.dx * grid.dy
  const add = (x, y, size) => {
    const cell = grid.cellAt(x, y)
    if (cell >= 0) share[cell] += size / area
  }
  for (const { pour, grid: { ox, oy, cols, step, mask } } of pours) if (pour.layer === layer) mask.forEach((on, index) => on && add(ox + (index % cols + 0.5) * step, oy + (Math.floor(index / cols) + 0.5) * step, step * step))
  for (const { points = [], width, layer: own } of pcb.tracks || []) if (own === layer) points.slice(1).forEach(([bx, by], index) => {
    const [ax, ay] = points[index]
    const length = Math.hypot(bx - ax, by - ay)
    if (!length) return
    const [along, across] = [length, width].map(size => Math.max(1, Math.ceil(size / FINE)))
    for (let part = 0; part < along; part++) for (let lane = 0; lane < across; lane++) {
      const [ratio, shift] = [(part + 0.5) / along, ((lane + 0.5) / across - 0.5) * width / length]
      add(ax + (bx - ax) * ratio - (by - ay) * shift, ay + (by - ay) * ratio + (bx - ax) * shift, length * width / along / across)
    }
  })
  for (const pad of pads) if (pad.layers.includes(layer)) spread(grid, pad, (cell, part) => { share[cell] += pad.rw * pad.rh * part / area })
  return share.map(value => Math.min(1, value))
}

function spread(grid, { x, y, rw, rh }, add) {
  const { cols, rows, dx, dy, x: left, y: top, inside } = grid
  const [x0, y0] = [x - rw / 2 - left, y - rh / 2 - top]
  const overlap = (index, size, start, length) => Math.max(0, Math.min((index + 1) * size, start + length) - Math.max(index * size, start)) / length
  const span = (start, length, size, count) => [Math.max(0, Math.floor(start / size)), Math.min(count - 1, Math.floor((start + length) / size))]
  const [[firstColumn, lastColumn], [firstRow, lastRow]] = [span(x0, rw, dx, cols), span(y0, rh, dy, rows)]
  for (let row = firstRow; row <= lastRow; row++) for (let column = firstColumn; column <= lastColumn; column++) {
    const part = overlap(column, dx, x0, rw) * overlap(row, dy, y0, rh)
    if (part > 0 && inside[row * cols + column]) add(row * cols + column, part)
  }
}

export function boardHeat({ pcb, pads, pours, stackup, sources, environment, celsius, loss = surfaceLoss }) {
  const { outline } = pcb
  const grid = gridOf(outline)
  const { cols, rows, dx, dy, inside } = grid
  const flat = cols * rows
  const count = stackup.layers.length
  const total = flat * count
  const shares = stackup.layers.map(({ name }) => copperShare(grid, name, { pcb, pads, pours }))
  const sheet = stackup.layers.map(({ t }, index) => {
    const board = ((stackup.gaps[index - 1]?.h || 0) + (stackup.gaps[index]?.h || 0)) / 2
    return shares[index].map(share => (COPPER * t * share + FR4_ACROSS * board) / 1000)
  })
  const barrels = new Float64Array(flat)
  const holes = [...(pcb.vias || []), ...pads.filter(pad => pad.drill)]
  for (const { x, y, drill } of holes) {
    const cell = grid.cellAt(x, y)
    if (cell >= 0) barrels[cell] += Math.PI * drill * PLATING
  }
  const [east, south, down] = [new Float64Array(total), new Float64Array(total), new Float64Array(total)]
  const serial = (a, b) => 2 * a * b / (a + b)
  for (let layer = 0; layer < count; layer++) for (let cell = 0; cell < flat; cell++) {
    if (!inside[cell]) continue
    const at = layer * flat + cell
    if ((cell + 1) % cols && inside[cell + 1]) east[at] = serial(sheet[layer][cell], sheet[layer][cell + 1]) * dy / dx
    if (cell + cols < flat && inside[cell + cols]) south[at] = serial(sheet[layer][cell], sheet[layer][cell + cols]) * dx / dy
    if (layer < count - 1) down[at] = (FR4_THROUGH * dx * dy + COPPER * barrels[cell]) / stackup.gaps[layer].h / 1000
  }
  const watts = new Float64Array(total)
  const spots = new Map()
  let lost = 0
  for (const { ref, power, areas } of sources) {
    const size = areas.reduce((sum, { rw, rh }) => sum + rw * rh, 0)
    const cells = new Map()
    for (const area of areas) spread(grid, area, (cell, part) => {
      const at = stackup.layers.findIndex(({ name }) => name === area.layer) * flat + cell
      cells.set(at, (cells.get(at) || 0) + part * area.rw * area.rh / size)
    })
    const placed = [...cells.values()].reduce((sum, value) => sum + value, 0)
    if (!placed) {
      lost += power
      continue
    }
    for (const [at, part] of cells) watts[at] += power * part / placed
    if (ref) spots.set(ref, [...cells].map(([at, part]) => [at, part / placed]))
  }
  if (lost) throw new Error('A heat source sits outside the board')
  const power = watts.reduce((sum, value) => sum + value, 0)
  const ambient = celsius + (environment.air === 'sealed' ? boxRise(power, outline) : 0)
  const side = 4 * outline.w * outline.h / (2 * (outline.w + outline.h))
  const cellArea = dx * dy / 1e6
  const rise = new Float64Array(total)
  const leak = new Float64Array(total)
  const settle = () => {
    let mean = 0
    let cells = 0
    for (let cell = 0; cell < flat; cell++) if (inside[cell]) {
      mean += (rise[cell] + rise[total - flat + cell]) / 2
      cells++
    }
    const { top, bottom } = loss(mean / cells, ambient, environment, side)
    for (let cell = 0; cell < flat; cell++) if (inside[cell]) {
      leak[cell] = top * cellArea
      leak[total - flat + cell] = bottom * cellArea
    }
    solveHeat({ east, south, down, leak, watts, rise, cols, flat, total })
    return mean / cells
  }
  let before = -1
  for (let round = 0; round < 25; round++) {
    const mean = settle()
    if (Math.abs(mean - before) < 0.02) break
    before = mean
  }
  let hottest = 0
  for (let at = 0; at < total; at++) if (rise[at] > rise[hottest]) hottest = at
  const cell = hottest % flat
  const out = rise.reduce((sum, value, at) => sum + value * leak[at], 0)
  return {
    power, out, ambient,
    max: ambient + rise[hottest],
    at: [outline.x + (cell % cols + 0.5) * dx, outline.y + (Math.floor(cell / cols) + 0.5) * dy],
    grid: { x: outline.x, y: outline.y, cols, rows, dx, dy, inside },
    face: name => {
      const first = stackup.layers.findIndex(layer => layer.name === name) * flat
      return Float32Array.from(rise.subarray(first, first + flat), value => ambient + value)
    },
    under: ref => ambient + (spots.get(ref) || []).reduce((sum, [at, part]) => sum + rise[at] * part, 0),
    onLayer: (name, [x, y]) => {
      const cell = grid.cellAt(x, y)
      return ambient + (cell < 0 ? 0 : rise[stackup.layers.findIndex(layer => layer.name === name) * flat + cell])
    }
  }
}

function solveHeat({ east, south, down, leak, watts, rise, cols, flat, total }) {
  const diagonal = new Float64Array(total)
  for (let at = 0; at < total; at++) diagonal[at] = leak[at] + east[at] + south[at] + down[at] + (at ? east[at - 1] : 0) + (at >= cols ? south[at - cols] : 0) + (at >= flat ? down[at - flat] : 0)
  const pivot = new Float64Array(total)
  for (let at = 0; at < total; at++) {
    if (!diagonal[at]) continue
    let value = diagonal[at]
    const [west, north, above] = [at ? east[at - 1] : 0, at >= cols ? south[at - cols] : 0, at >= flat ? down[at - flat] : 0]
    if (west) value -= west * (west + SHARED * (south[at - 1] + down[at - 1])) / pivot[at - 1]
    if (north) value -= north * (north + SHARED * (east[at - cols] + down[at - cols])) / pivot[at - cols]
    if (above) value -= above * (above + SHARED * (east[at - flat] + south[at - flat])) / pivot[at - flat]
    pivot[at] = value
  }
  const [residual, smooth, step, image] = [new Float64Array(total), new Float64Array(total), new Float64Array(total), new Float64Array(total)]
  const apply = (from, into) => {
    for (let at = 0; at < total; at++) {
      let value = diagonal[at] * from[at]
      if (east[at]) value -= east[at] * from[at + 1]
      if (south[at]) value -= south[at] * from[at + cols]
      if (down[at]) value -= down[at] * from[at + flat]
      if (at && east[at - 1]) value -= east[at - 1] * from[at - 1]
      if (at >= cols && south[at - cols]) value -= south[at - cols] * from[at - cols]
      if (at >= flat && down[at - flat]) value -= down[at - flat] * from[at - flat]
      into[at] = value
    }
  }
  const precondition = () => {
    for (let at = 0; at < total; at++) {
      if (!pivot[at]) continue
      let value = residual[at]
      if (at && east[at - 1]) value += east[at - 1] * smooth[at - 1]
      if (at >= cols && south[at - cols]) value += south[at - cols] * smooth[at - cols]
      if (at >= flat && down[at - flat]) value += down[at - flat] * smooth[at - flat]
      smooth[at] = value / pivot[at]
    }
    for (let at = total - 1; at >= 0; at--) {
      if (!pivot[at]) continue
      let value = 0
      if (east[at]) value += east[at] * smooth[at + 1]
      if (south[at]) value += south[at] * smooth[at + cols]
      if (down[at]) value += down[at] * smooth[at + flat]
      smooth[at] += value / pivot[at]
    }
  }
  const dot = (one, other) => {
    let sum = 0
    for (let at = 0; at < total; at++) sum += one[at] * other[at]
    return sum
  }
  residual.set(watts)
  precondition()
  const goal = dot(residual, smooth) * SETTLED ** 2
  apply(rise, image)
  for (let at = 0; at < total; at++) residual[at] = diagonal[at] ? watts[at] - image[at] : 0
  precondition()
  step.set(smooth)
  let power = dot(residual, smooth)
  for (let round = 0; power > goal; round++) {
    if (round > MAX_ROUNDS) throw new Error('The heat solver did not settle')
    apply(step, image)
    const share = power / dot(step, image)
    for (let at = 0; at < total; at++) {
      rise[at] += share * step[at]
      residual[at] -= share * image[at]
    }
    precondition()
    const next = dot(residual, smooth)
    for (let at = 0; at < total; at++) step[at] = smooth[at] + next / power * step[at]
    power = next
  }
}
