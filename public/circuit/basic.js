const line = (...pts) => ({ t: 'line', pts })
const rect = (x, y, w, h) => ({ t: 'rect', x, y, w, h })
const circle = (x, y, r) => ({ t: 'circle', x, y, r })
const pin = (num, name, x, y, type = 'passive') => ({ num: String(num), name, x, y, type })
const symbol = (name, prefix, footprint, desc, pins, draw) => ({ kind: 'symbol', name, prefix, footprint, desc, pins, draw })
const footprint = (name, desc, pads, width, height) => ({ kind: 'footprint', name, desc, pads, draw: [rect(-width / 2, -height / 2, width, height)] })

const twoPins = (names = ['1', '2']) => [pin(1, names[0], -5.08, 0), pin(2, names[1], 5.08, 0)]
const leads = gap => [line([-5.08, 0], [-gap, 0]), line([gap, 0], [5.08, 0])]
const diode = [...leads(1.27), line([-1.27, -1.27], [1.27, 0], [-1.27, 1.27], [-1.27, -1.27]), line([1.27, -1.27], [1.27, 1.27])]
const transistor = [circle(0, 0, 3.2), line([-5.08, 0], [-1.27, 0]), line([-1.27, -2], [-1.27, 2]), line([-1.27, -0.8], [2.54, -2.54], [2.54, -5.08]), line([-1.27, 0.8], [2.54, 2.54], [2.54, 5.08])]
const transistorPins = names => [pin(1, names[0], -5.08, 0, 'input'), pin(2, names[1], 2.54, -5.08), pin(3, names[2], 2.54, 5.08)]

const chip = (name, length, width, padWidth, padHeight) => footprint(name, `SMD ${name}`, [-1, 1].map((side, index) => ({ num: String(index + 1), x: side * length, y: 0, w: padWidth, h: padHeight, shape: 'rect' })), width, padHeight + 0.6)

const through = (num, x, y, size = 1.7, drill = 1) => ({ num: String(num), x, y, w: size, h: size, drill, shape: num === 1 ? 'rect' : 'circle' })

const header = count => {
  const top = -(count - 1) * 1.27
  return footprint(`PinHeader_1x${count}`, '2.54 mm header', Array.from({ length: count }, (_, index) => through(index + 1, 0, top + index * 2.54)), 2.54, count * 2.54)
}

const headerSymbol = count => {
  const top = -Math.floor((count - 1) / 2) * 2.54
  return symbol(`Conn_1x${count}`, 'J', `basic:PinHeader_1x${count}`, `${count} pin connector`, Array.from({ length: count }, (_, index) => pin(index + 1, String(index + 1), -5.08, top + index * 2.54)), [rect(-2.54, top - 1.27, 5.08, count * 2.54), ...Array.from({ length: count }, (_, index) => line([-5.08, top + index * 2.54], [-2.54, top + index * 2.54]))])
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

const parts = [
  symbol('R', 'R', 'basic:R_0805', 'Resistor', twoPins(), [rect(-2.54, -1.02, 5.08, 2.04), ...leads(2.54)]),
  symbol('C', 'C', 'basic:C_0805', 'Capacitor', twoPins(), [...leads(0.64), line([-0.64, -2.03], [-0.64, 2.03]), line([0.64, -2.03], [0.64, 2.03])]),
  symbol('L', 'L', 'basic:R_0805', 'Inductor', twoPins(), [rect(-2.54, -0.76, 5.08, 1.52), ...leads(2.54), line([-2.54, 0], [2.54, 0])]),
  symbol('D', 'D', 'basic:D_SOD123', 'Diode', twoPins(['A', 'K']), diode),
  symbol('LED', 'D', 'basic:LED_0805', 'Light emitting diode', twoPins(['A', 'K']), [...diode, line([0, -1.8], [1.5, -3.3]), line([1.4, -1.6], [2.9, -3.1])]),
  symbol('SW', 'SW', 'basic:PinHeader_1x2', 'Push button', twoPins(), [...leads(2.54), circle(-2.04, 0, 0.5), circle(2.04, 0, 0.5), line([-2.5, -1.5], [2.5, -1.5]), line([0, -1.5], [0, -3])]),
  symbol('NPN', 'Q', 'basic:SOT23', 'NPN transistor', transistorPins(['B', 'C', 'E']), [...transistor, line([1.5, 1.2], [2.3, 2.4], [0.9, 2.5])]),
  symbol('PNP', 'Q', 'basic:SOT23', 'PNP transistor', transistorPins(['B', 'C', 'E']), [...transistor, line([0.7, -1.6], [-0.4, -1.1], [0.4, -0.3])]),
  symbol('NMOS', 'Q', 'basic:SOT23', 'N channel MOSFET', transistorPins(['G', 'D', 'S']), [...transistor, line([0.6, 0.9], [-0.6, 1.1], [0, 2.1])]),
  symbol('PMOS', 'Q', 'basic:SOT23', 'P channel MOSFET', transistorPins(['G', 'D', 'S']), [...transistor, line([-0.6, 0.9], [0.6, 1.1], [0, 2.1])]),
  symbol('OPAMP', 'U', 'basic:SOIC8', 'Operational amplifier', [pin(1, 'OUT', 7.62, 0, 'output'), pin(2, 'IN-', -7.62, -2.54, 'input'), pin(3, 'IN+', -7.62, 2.54, 'input')], [line([-5.08, -5.08], [5.08, 0], [-5.08, 5.08], [-5.08, -5.08]), line([-7.62, -2.54], [-5.08, -2.54]), line([-7.62, 2.54], [-5.08, 2.54]), line([5.08, 0], [7.62, 0]), line([-3.8, -2.54], [-2.5, -2.54]), line([-3.8, 2.54], [-2.5, 2.54]), line([-3.15, 1.89], [-3.15, 3.19])]),
  symbol('XTAL', 'Y', 'basic:R_0805', 'Crystal', twoPins(), [...leads(1.9), line([-1.9, -1.8], [-1.9, 1.8]), line([1.9, -1.8], [1.9, 1.8]), rect(-1.1, -2.2, 2.2, 4.4)]),
  symbol('REG', 'U', 'basic:SOT223', 'Voltage regulator', [pin(1, 'GND', 0, 7.62, 'power_in'), pin(2, 'OUT', 7.62, 0, 'power_out'), pin(3, 'IN', -7.62, 0, 'power_in')], [rect(-5.08, -3.81, 10.16, 8.89), line([-7.62, 0], [-5.08, 0]), line([5.08, 0], [7.62, 0]), line([0, 5.08], [0, 7.62])]),
  symbol('GND', 'PWR', '', 'Ground reference', [pin(1, 'GND', 0, -2.54, 'power_in')], [line([0, -2.54], [0, 0]), line([-2.54, 0], [2.54, 0]), line([-1.6, 1.1], [1.6, 1.1]), line([-0.7, 2.2], [0.7, 2.2])]),
  symbol('VCC', 'PWR', '', 'Power rail', [pin(1, 'VCC', 0, 2.54, 'power_out')], [line([0, 2.54], [0, -1.27]), line([-1.9, 0], [0, -2.2], [1.9, 0])]),
  ...[2, 3, 4, 6, 8].map(headerSymbol),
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

export const BASIC = Object.fromEntries(parts.map(part => [`basic:${part.name}`, part]))
