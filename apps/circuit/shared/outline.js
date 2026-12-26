import { outlineBox, outlineVertices } from './geometry.js'
import { cleanCorners, shapeProblem } from './zones.js'

export const OUTLINE = 'outline'
const MIN_SIDE = 5
const DEFAULT_RADIUS = 0.8
const round = value => Math.round(value * 1000) / 1000
const radiusOf = outline => outline.radius ?? DEFAULT_RADIUS

export const isPlainOutline = outline => !outline.points && !outline.notches?.length
export const cornersOf = outline => outlineVertices(outline).map(corner => corner.map(round))

export function moveOutline(outline, dx, dy) {
  const shift = ([x, y, ...rest]) => [round(x + dx), round(y + dy), ...rest]
  const [x, y] = shift([outline.x ?? 0, outline.y ?? 0])
  return { ...outline, x, y, ...(outline.points && { points: outline.points.map(shift) }) }
}

export function outlineProblem(corners) {
  const problem = shapeProblem(corners.map(([x, y]) => [x, y]), 'board')
  if (problem) return problem
  const { w, h } = outlineBox(corners)
  return w < MIN_SIDE || h < MIN_SIDE ? `The board is ${MIN_SIDE} mm or more on each side` : ''
}

const isRectangle = corners => corners.length === 4 && corners.every(([x, y], index) => {
  const [nextX, nextY] = corners[(index + 1) % 4]
  const [afterX, afterY] = corners[(index + 2) % 4]
  return (x === nextX && nextY === afterY) || (y === nextY && nextX === afterX)
})

export function shapeOutline(outline, corners) {
  const clean = cleanCorners(corners)
  const problem = outlineProblem(clean)
  if (problem) throw new Error(problem)
  const { points, notches, ...rest } = outline
  const next = { ...rest, ...outlineBox(clean) }
  const radius = radiusOf(outline)
  const isEven = clean.every(corner => (corner[2] ?? radius) === radius)
  if (isRectangle(clean) && isEven) return next
  return { ...next, points: clean.map(([x, y, r = radius]) => r === radius ? [x, y] : [x, y, r]) }
}

export const turnOutline = (outline, turn) => shapeOutline(outline, cornersOf(outline).map(([x, y, radius]) => [...turn([x, y]), radius]))

export function resizeOutline(outline, w, h, radius = outline.radius) {
  if (![w, h].every(side => Number.isFinite(side) && side >= MIN_SIDE)) throw new Error(`The board is ${MIN_SIDE} mm or more on each side`)
  if (radius !== undefined && !(radius >= 0)) throw new Error('The corner radius is 0 or more')
  const isRounded = radius !== outline.radius
  const { x = 0, y = 0 } = outline
  const scale = ([px, py, r]) => [round(x + (px - x) * w / outline.w), round(y + (py - y) * h / outline.h), ...(r === undefined || isRounded ? [] : [r])]
  return { ...outline, w, h, ...(radius !== undefined && { radius }), ...(outline.points && { points: outline.points.map(scale) }) }
}

export function dragCorner(corners, index, [x, y], isSquare) {
  const [oldX, oldY] = corners[index]
  return corners.map(([cx, cy, r], position) => {
    if (position === index) return [x, y, r]
    return isSquare ? [cx === oldX ? x : cx, cy === oldY ? y : cy, r] : [cx, cy, r]
  })
}
