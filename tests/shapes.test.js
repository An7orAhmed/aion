import assert from 'node:assert/strict'
import test from 'node:test'
import { buildParts, partShapes } from '../apps/circuit/shared/parts3d.js'

const hole = (num, x, y = 0) => ({ num, x, y, w: 1.8, h: 1.8, drill: 0.9 })
const board = (footprint, ref, value, { w, h, pads }) => ({
  kind: 'pcb', parts: [{ ref, value, footprint, x: 0, y: 0, rot: 0 }],
  defs: { [footprint]: { pads, draw: [{ t: 'rect', x: -w / 2, y: -h / 2, w, h }] } }
})
const sizeOf = design => {
  const [{ min, max }] = buildParts(design, ([x, y]) => [x, y]).boxes
  return max.map((value, i) => value - min[i])
}
const shape = design => partShapes(design)[0].shape
const cap = { w: 18, h: 8.5, pads: [hole('1', -7.5), hole('2', 7.5)] }

test('box film capacitors are boxes, ceramic discs stay discs', () => {
  for (const name of ['C_Rect_L18.0mm_W8.5mm_P15.00mm', 'my:MKP_X2_P15', 'my:cap_box']) assert.equal(shape(board(name, 'C1', '100nF', cap)), 'film', name)
  assert.equal(shape(board('my:cap', 'C1', '0.1uF X2 275VAC', cap)), 'film')
  assert.equal(shape(board('C_Disc_D5.0mm', 'C1', '100nF', cap)), 'disc')
  assert.equal(shape(board('my:cap', 'C1', '100nF', cap)), 'disc')
  const [x, y] = sizeOf(board('my:MKP_X2_P15', 'C1', '100nF', cap))
  assert.ok(Math.abs(x - 18) < 0.6 && Math.abs(y - 8.5) < 0.6, `${x} x ${y}`)
})
test('current transformers have their own shape', () => {
  const pads = [hole('1', -5, 6), hole('2', 5, 6)]
  const design = board('my:ZMCT103C', 'T1', 'ZMCT103C', { w: 18, h: 17, pads })
  assert.equal(shape(design), 'currentTransformer')
  assert.equal(shape(board('my:part', 'CT1', '5A/2.5mA', { w: 18, h: 17, pads })), 'currentTransformer')
  assert.notEqual(shape(board('my:conn', 'J1', 'direct', { w: 18, h: 17, pads })), 'currentTransformer')
  const [x, y, z] = sizeOf(design)
  assert.ok(x <= 18.6 && y <= 17.6 && z > 10, `${x} x ${y} x ${z}`)
})
