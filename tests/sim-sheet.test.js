import assert from 'node:assert/strict'
import test from 'node:test'
import { controlOf, placeFace, slideValue, strokesOf } from '../apps/circuit/shared/sim/sheet.js'
import { pinsOf } from '../apps/circuit/shared/core.js'
import { partBox } from '../apps/circuit/shared/edit.js'
import { chipBoard, draw } from './sim-boards.js'

const liveOf = (design, ref, model, ports, kind) => {
  const part = design.parts.find(item => item.ref === ref)
  const pins = Object.fromEntries(pinsOf(design, part).map(({ x, y }, index) => [ports[index], [x, y]]))
  return { id: part.id, ref, model, pins, kind, param: 'x', label: 'X' }
}

test('a switch closes between its own contacts, turned and mirrored too', () => {
  for (const [rot, mirror] of [[0, false], [90, false], [180, true], [270, true]]) {
    const design = draw([['kitsim:SwitchSPDT', 'SW1', '', 50, 50, {}]])
    Object.assign(design.parts[0], { rot, mirror })
    const control = controlOf(design, liveOf(design, 'SW1', 'switch_spdt', ['c', 'a', 'b'], 'toggle'))
    const [[[from, a]], [[, b]]] = [strokesOf(control, 0), strokesOf(control, 1)]
    const [c, pinA, pinB] = pinsOf(design, design.parts[0]).map(({ x, y }) => [x, y])
    const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1])
    assert.ok(gap(from, c) < gap(from, pinA) && gap(a, pinA) < gap(a, pinB) && gap(b, pinB) < gap(b, pinA), `${rot} ${mirror}`)
  }
})

test('a slide stays from 0 to 100, also far outside its track', () => {
  const track = [[10, 5], [20, 5]]
  assert.deepEqual([[-50, 0], [10, 9], [15, 5], [500, 5]].map(point => slideValue(track, point)), [0, 0, 50, 100])
  assert.equal(slideValue([[20, 5], [10, 5]], [12.5, 5]), 75)
})

test('a display sits in a wide symbol, next to a narrow one, and off the other parts', () => {
  const design = chipBoard('lcd')
  const lcd = design.parts.find(({ ref }) => ref === 'LCD1')
  const size = [38, 9]
  const inside = placeFace(design, lcd, size)
  assert.ok(inside.scale < 1 && inside.x > partBox(design, lcd)[0] && inside.x + 38 * inside.scale < partBox(design, lcd)[2])
  design.defs[lcd.part] = { ...design.defs[lcd.part], draw: [{ t: 'rect', x: 0, y: -2.54, w: 7.62, h: 43 }] }
  design.parts = [lcd]
  const beside = placeFace(design, lcd, size)
  assert.equal(beside.scale, 1)
  assert.ok(beside.x > partBox(design, lcd)[2])
  const wall = draw([['basic:R', 'R9', '1k', lcd.x + 30, lcd.y + 19, {}]])
  design.parts.push({ ...wall.parts[0], id: 'wall' })
  Object.assign(design.defs, wall.defs)
  const moved = placeFace(design, lcd, size)
  assert.ok(moved.x + 38 < partBox(design, lcd)[0])
})
