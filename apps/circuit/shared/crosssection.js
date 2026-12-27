import { between } from './stackup.js'
import { solveLine } from './fieldsolver.js'

const REACH = 3
const ER_DRIFT = 2e-4
const coarse = gap => gap && (gap < 0.5 ? Math.max(0.02, Math.round(gap / 0.02) * 0.02) : Math.round(gap * 10) / 10)
const NO_PLANE = { ohms: null, er: 3, psPerMm: 5.8 }

export function planeMap(pours) {
  const byLayer = new Map()
  for (const { pour, grid, rings } of pours) byLayer.set(pour.layer, [...(byLayer.get(pour.layer) || []), { net: pour.net, grid, rings }])
  const has = (layer, [x, y], net) => (byLayer.get(layer) || []).some(({ net: own, grid }) => {
    if (own === net) return false
    const [column, row] = [Math.floor((x - grid.ox) / grid.step), Math.floor((y - grid.oy) / grid.step)]
    return column >= 0 && row >= 0 && column < grid.cols && row < grid.rows && Boolean(grid.mask[row * grid.cols + column])
  })
  const gapTo = (layer, [x, y], [dx, dy], net) => {
    let best = REACH
    for (const { net: own, rings } of byLayer.get(layer) || []) {
      if (own === net) continue
      for (const ring of rings) for (let index = 0, last = ring.length - 1; index < ring.length; last = index++) {
        const [ax, ay] = [ring[last][0] - x, ring[last][1] - y]
        const [bx, by] = [ring[index][0] - x, ring[index][1] - y]
        const [sideA, sideB] = [ax * dy - ay * dx, bx * dy - by * dx]
        if (sideA > 0 === sideB > 0) continue
        const share = sideA / (sideA - sideB)
        const away = (ax + (bx - ax) * share) * dx + (ay + (by - ay) * share) * dy
        if (away > 0 && away < best) best = away
      }
    }
    return best < REACH ? best : null
  }
  return { has, gapTo }
}

function sideOf(stackup, planes, index, step, points, net) {
  const { layers } = stackup
  for (let other = index + step; other >= 0 && other < layers.length; other += step) if (points.every(point => planes.has(layers[other].name, point, net))) return { ...between(stackup, index, other), plane: true }
  const edge = step > 0 ? layers.length - 1 : 0
  return edge === index ? null : { ...between(stackup, index, edge), plane: false }
}

export function lineAt({ stackup, planes }, { layer, width, net, at: [x, y], normal: [nx, ny] }, partner = null) {
  const index = stackup.layers.findIndex(({ name }) => name === layer)
  const spots = [-width, 0, width].map(shift => [x + nx * shift, y + ny * shift])
  const [up, down] = [-1, 1].map(step => sideOf(stackup, planes, index, step, spots, net))
  const near = side => {
    const away = planes.gapTo(layer, [x, y], side, net)
    return away && away > width / 2 ? away - width / 2 : null
  }
  let [left, right] = [near([-nx, -ny]), near([nx, ny])]
  if (partner) {
    const towards = Math.sign(partner.offset[0] * nx + partner.offset[1] * ny) || 1
    const beyond = planes.gapTo(layer, partner.at, [nx * towards, ny * towards], partner.net)
    const outer = beyond && beyond > partner.width / 2 ? beyond - partner.width / 2 : null
    if (towards > 0) right = outer
    else left = outer
  }
  const [below, above] = down ? [down, up] : [up, down]
  if (!below) return null
  return { width, copper: stackup.layers[index].t, below, above, left: coarse(left), right: coarse(right), ...(partner && { pair: coarse(partner.gap) }), mask: stackup.mask }
}

export const hasReturn = line => Boolean(line && (line.below.plane || line.above?.plane || line.left || line.right))

export function solveAt(line) {
  return hasReturn(line) ? solveLine(line) : NO_PLANE
}

export const atTemperature = (line, celsius) => {
  const warm = side => side && { ...side, er: side.er * (1 + ER_DRIFT * (celsius - 25)) }
  return line && { ...line, below: warm(line.below), above: warm(line.above) }
}
