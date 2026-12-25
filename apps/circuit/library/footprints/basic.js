import { rect, through } from '../draw.js'

const footprint = (name, desc, pads, width, height) => ({ kind: 'footprint', name, desc, pads, draw: [rect(-width / 2, -height / 2, width, height)] })

const chip = (name, length, width, padWidth, padHeight) => footprint(name, `SMD ${name}`, [-1, 1].map((side, index) => ({ num: String(index + 1), x: side * length, y: 0, w: padWidth, h: padHeight, shape: 'rect' })), width, padHeight + 0.6)

const header = count => {
  const top = -(count - 1) * 1.27
  return footprint(`PinHeader_1x${count}`, '2.54 mm header', Array.from({ length: count }, (_, index) => through(index + 1, 0, top + index * 2.54)), 2.54, count * 2.54)
}

const dualRow = (name, count, pitch, span, padWidth, padHeight, drill) => {
  const half = count / 2
  const top = -(half - 1) * pitch / 2
  const pads = Array.from({ length: count }, (_, index) => {
    const left = index < half
    const row = left ? index : count - 1 - index
    const pad = { num: String(index + 1), x: (left ? -1 : 1) * span / 2, y: top + row * pitch, w: padWidth, h: padHeight, shape: drill ? 'oval' : 'rect' }
    return drill ? { ...pad, drill } : pad
  })
  return footprint(name, `${count} pin package`, pads, span - padWidth - 0.4, half * pitch)
}

export default [
  chip('R_0603', 0.8, 1.6, 0.9, 0.95),
  chip('R_0805', 0.95, 2, 1, 1.45),
  chip('R_1206', 1.5, 3.2, 1.2, 1.8),
  chip('C_0603', 0.8, 1.6, 0.9, 0.95),
  chip('C_0805', 0.95, 2, 1, 1.45),
  chip('C_1206', 1.5, 3.2, 1.2, 1.8),
  chip('LED_0805', 0.95, 2, 1, 1.45),
  chip('D_SOD123', 1.65, 2.7, 0.9, 1.2),
  footprint('SOT23', 'Three pin SMD', [{ num: '1', x: -0.95, y: 1, w: 0.7, h: 1, shape: 'rect' }, { num: '2', x: 0, y: -1, w: 0.7, h: 1, shape: 'rect' }, { num: '3', x: 0.95, y: 1, w: 0.7, h: 1, shape: 'rect' }], 3, 1.4),
  footprint('SOT23_5', 'Five pin SMD', [{ num: '1', x: -0.95, y: 1.1, w: 0.6, h: 1, shape: 'rect' }, { num: '2', x: 0, y: 1.1, w: 0.6, h: 1, shape: 'rect' }, { num: '3', x: 0.95, y: 1.1, w: 0.6, h: 1, shape: 'rect' }, { num: '4', x: 0.95, y: -1.1, w: 0.6, h: 1, shape: 'rect' }, { num: '5', x: -0.95, y: -1.1, w: 0.6, h: 1, shape: 'rect' }], 3, 1.7),
  footprint('SOT223', 'Regulator SMD', [...[-2.3, 0, 2.3].map((x, index) => ({ num: String(index + 1), x, y: 3.1, w: 1.2, h: 2, shape: 'rect' })), { num: '2', x: 0, y: -3.1, w: 3.5, h: 2, shape: 'rect' }], 6.6, 3.6),
  footprint('TO220', 'Three pin power THT', [through(1, -2.54, 0, 1.9, 1.1), through(2, 0, 0, 1.9, 1.1), through(3, 2.54, 0, 1.9, 1.1)], 10.2, 4.6),
  ...[2, 3, 4, 6, 8].map(header),
  ...[8, 14, 16, 28].map(count => dualRow(`DIP${count}`, count, 2.54, 7.62, 2, 1.4, 0.8)),
  ...[8, 14, 16].map(count => dualRow(`SOIC${count}`, count, 1.27, 5.4, 1.55, 0.6))
]
