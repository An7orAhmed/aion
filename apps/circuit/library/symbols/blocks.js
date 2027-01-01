import { MATRIX_SIZES, MAX_DIGITS } from '../../shared/sim/models.js'
import { circle, line, rect } from '../draw.js'

const PITCH = 2.54
const POWER = /^(VCC|VDD|VSS|GND)$/
const round = value => Math.round(value * 100) / 100
const pinAt = (num, name, x, y) => ({ num: String(num), name, x: round(x), y: round(y), type: POWER.test(name) ? 'power_in' : 'passive' })
const words = text => text.split(' ').filter(Boolean)

function block(name, prefix, category, desc, footprint, { left = '', right = '', width = 15.24, height = 0, isDip = false }) {
  const [west, east] = [words(left), words(right)]
  const rows = Math.max(west.length, east.length, Math.ceil(height / PITCH) - 1)
  const top = -Math.floor((rows - 1) / 2) * PITCH
  const edge = width / 2
  const side = (names, sign, numberOf) => names.map((label, index) => pinAt(numberOf(index), label, sign * (edge + PITCH), top + index * PITCH))
  const total = west.length + east.length
  const pins = [...side(west, -1, index => index + 1), ...side(east, 1, index => isDip ? total - index : west.length + index + 1)]
  const draw = [rect(-edge, round(top - PITCH), width, round((rows + 1) * PITCH)), ...pins.map(({ x, y }) => line([x, y], [Math.sign(x) * edge, y]))]
  if (isDip) draw.push(line([-1.02, round(top - PITCH)], [-0.72, round(top - 1.82)], [0, round(top - 1.52)], [0.72, round(top - 1.82)], [1.02, round(top - PITCH)]))
  return { kind: 'symbol', name, prefix, category, footprint, desc, pins, draw }
}

const display = (name, prefix, desc, shape, footprint = '') => block(name, prefix, 'Display', desc, footprint, shape)
const logic = (name, desc, left, right) => block(name, 'U', 'Logic', desc, '', { left, right })
const dip = (name, desc, names) => {
  const list = words(names)
  const half = list.length / 2
  return block(name, 'U', 'Logic', desc, `basic:DIP${list.length}`, { left: list.slice(0, half).join(' '), right: list.slice(half).reverse().join(' '), isDip: true })
}

const CHARACTER_PINS = 'VSS VDD V0 RS RW E D0 D1 D2 D3 D4 D5 D6 D7 A K'
const TFT_PINS = 'VCC GND CS RST DC MOSI SCK BL'
const SEGMENT_PINS = 'A B C D E F G DP'
const digits = count => display(count === 1 ? 'SevenSegment' : `SevenSegment${count}`, 'DS', `${count} digit 7 segment LED display`, { left: SEGMENT_PINS, right: count === 1 ? 'COM' : Array.from({ length: count }, (_, index) => `COM${index + 1}`).join(' '), width: 15.24 + 10.16 * count })

const numbered = (letter, count) => Array.from({ length: count }, (_, index) => `${letter}${index + 1}`)
function matrix(columns, rows) {
  const [width, height] = [(columns + 2) * PITCH, (rows + 2) * PITCH]
  const [left, top] = [-columns / 2 * PITCH, -rows / 2 * PITCH]
  const pins = [
    ...numbered('R', rows).map((label, index) => pinAt(index + 1, label, left - 2 * PITCH, top + index * PITCH)),
    ...numbered('C', columns).map((label, index) => pinAt(rows + index + 1, label, left + index * PITCH, top + height))
  ]
  const draw = [rect(round(left - PITCH), round(top - PITCH), width, height), ...pins.map(({ x, y }, index) => line([x, y], index < rows ? [round(left - PITCH), y] : [x, round(top - PITCH + height)]))]
  return { kind: 'symbol', name: `LEDMatrix${columns}x${rows}`, prefix: 'DS', category: 'Display', footprint: '', desc: `LED matrix ${columns}x${rows}, rows and columns`, pins, draw }
}

const curve = ([ax, ay], [cx, cy], [bx, by]) => Array.from({ length: 13 }, (_, step) => {
  const t = step / 12
  return [round((1 - t) ** 2 * ax + 2 * t * (1 - t) * cx + t * t * bx), round((1 - t) ** 2 * ay + 2 * t * (1 - t) * cy + t * t * by)]
})
const ROUND_END = Array.from({ length: 17 }, (_, step) => [round(2.54 * Math.sin(Math.PI * step / 16)), round(-2.54 * Math.cos(Math.PI * step / 16))])
const BACK = curve([-2.79, -2.54], [-1.52, 0], [-2.79, 2.54])
const BODIES = {
  and: [line([-2.54, 2.54], [-2.54, -2.54], ...ROUND_END, [-2.54, 2.54])],
  or: [line(...BACK, ...curve([-2.79, 2.54], [1.02, 2.54], [2.54, 0]), ...curve([2.54, 0], [1.02, -2.54], [-2.79, -2.54]))],
  buffer: [line([-2.54, -2.54], [-2.54, 2.54], [2.54, 0], [-2.54, -2.54])]
}
BODIES.xor = [...BODIES.or, line(...BACK.map(([x, y]) => [round(x - 0.76), y]))]
const INPUT_EDGE = { and: -2.54, or: -2.29, xor: -3.05, buffer: -2.54 }

export function gateArt(shape, isInverted) {
  const inputs = shape === 'buffer' ? [0] : [-1.27, 1.27]
  const out = isInverted ? [circle(3.05, 0, 0.51), line([3.56, 0], [5.08, 0])] : [line([2.54, 0], [5.08, 0])]
  return [...BODIES[shape], ...inputs.map(y => line([-5.08, y], [INPUT_EDGE[shape], y])), ...out]
}
const gate = (name, desc, shape, isInverted) => ({
  kind: 'symbol', name, prefix: 'U', category: 'Logic', footprint: shape === 'buffer' ? 'basic:SOT23' : 'basic:SOT23_5', desc,
  pins: shape === 'buffer' ? [pinAt(1, 'A', -5.08, 0), pinAt(2, 'Y', 5.08, 0)] : [pinAt(1, 'A', -5.08, -1.27), pinAt(2, 'B', -5.08, 1.27), pinAt(3, 'Y', 5.08, 0)],
  draw: gateArt(shape, isInverted)
})
const darlingtonPair = {
  kind: 'symbol', name: 'Sziklai', prefix: 'Q', category: 'Semiconductor', footprint: 'kitsim:TO92', desc: 'Sziklai pair, complementary Darlington',
  pins: [pinAt(1, 'B', -5.08, 0), pinAt(2, 'C', 2.54, -5.08), pinAt(3, 'E', 2.54, 5.08)],
  draw: [circle(0, 0, 3.2), line([-5.08, 0], [-1.27, 0]), line([-1.27, -2], [-1.27, 2]), line([-1.27, -0.8], [2.54, -2.54], [2.54, -5.08]), line([-1.27, 0.8], [2.54, 2.54], [2.54, 5.08]), line([1.5, 1.2], [2.3, 2.4], [0.9, 2.5]), circle(0.4, -1.6, 0.4)]
}

export default [
  display('LCD1602', 'LCD', 'Character LCD 16x2, HD44780', { left: CHARACTER_PINS, width: 50.8 }),
  display('LCD2004', 'LCD', 'Character LCD 20x4, HD44780', { left: CHARACTER_PINS, width: 60.96 }),
  display('GLCD12864', 'LCD', 'Graphic LCD 128x64, KS0108', { left: 'VSS VDD V0 RS RW E D0 D1 D2 D3 D4 D5 D6 D7 CS1 CS2 RST VOUT A K', width: 55.88 }),
  display('GLCD12864_ST7920', 'LCD', 'Graphic LCD 128x64, ST7920', { left: 'VSS VDD V0 RS RW E D0 D1 D2 D3 D4 D5 D6 D7 PSB NC RST VOUT A K', width: 55.88 }),
  display('TFT_ILI9341', 'TFT', 'Color TFT 240x320 SPI, ILI9341', { left: TFT_PINS, width: 45.72, height: 48.26 }, 'basic:PinHeader_1x8'),
  display('TFT_ST7735', 'TFT', 'Color TFT 128x160 SPI, ST7735', { left: TFT_PINS, width: 45.72, height: 48.26 }, 'basic:PinHeader_1x8'),
  display('TFT_ST7789', 'TFT', 'Color TFT 240x240 SPI, ST7789', { left: TFT_PINS, width: 55.88, height: 48.26 }, 'basic:PinHeader_1x8'),
  display('TFT28_Phone', 'TFT', 'Phone TFT 2.8 inch', { left: 'CS SDA2 SCK SDA RST LEDA VCC GND', width: 55.88, height: 48.26 }, 'basic:PinHeader_1x8'),
  display('HUB75', 'DS', 'RGB LED panel, HUB75', { left: 'R1 G1 B1 GND R2 G2 B2 E A B C D CLK LAT OE GND VCC', width: 66.04 }),
  display('DotMatrix', 'DS', 'LED dot matrix 32x8, MAX7219', { left: 'VCC GND DIN CS CLK', right: 'DOUT', width: 60.96, height: 17.78 }),
  display('LEDMatrix8x8', 'DS', 'LED matrix 8x8, rows and columns', { left: 'R1 R2 R3 R4 R5 R6 R7 R8', right: 'C1 C2 C3 C4 C5 C6 C7 C8', width: 33.02 }),
  ...MATRIX_SIZES.map(size => matrix(...size)),
  ...Array.from({ length: MAX_DIGITS }, (_, index) => digits(index + 1)),
  gate('AndGate', '2 input AND gate', 'and', false), gate('NandGate', '2 input NAND gate', 'and', true),
  gate('OrGate', '2 input OR gate', 'or', false), gate('NorGate', '2 input NOR gate', 'or', true),
  gate('XorGate', '2 input XOR gate', 'xor', false), gate('XnorGate', '2 input XNOR gate', 'xor', true),
  gate('Buffer', 'Logic buffer', 'buffer', false),
  logic('DFlipFlop', 'D flip flop', 'D CLK RST', 'Q QN'), logic('JKFlipFlop', 'JK flip flop', 'J K CLK RST', 'Q QN'),
  logic('TFlipFlop', 'T flip flop', 'T CLK RST', 'Q QN'), logic('DLatch', 'D latch', 'D EN', 'Q QN'),
  logic('Counter4', '4 bit counter', 'CLK EN RST', 'Q0 Q1 Q2 Q3 CO'), logic('ShiftRegister4', '4 bit shift register', 'D CLK RST', 'Q0 Q1 Q2 Q3'),
  logic('Mux4', '4 to 1 multiplexer', 'D0 D1 D2 D3 S0 S1', 'Y'), logic('Decoder2to4', '2 to 4 decoder', 'A0 A1 EN', 'Y0 Y1 Y2 Y3'),
  logic('Encoder4to2', '4 to 2 priority encoder', 'D0 D1 D2 D3', 'Y0 Y1 V'), logic('ALU4', '4 bit ALU', 'A0 A1 A2 A3 B0 B1 B2 B3 OP0 OP1', 'Y0 Y1 Y2 Y3 C Z'),
  logic('ADC4', '4 bit AD converter', 'VIN VREF CLK', 'D0 D1 D2 D3'), logic('DAC4', '4 bit DA converter', 'D0 D1 D2 D3 VREF', 'OUT'),
  logic('AnalogSwitch', 'Analog switch', 'A CTL', 'B'), logic('PWMAverage', 'PWM to average voltage', 'A B', 'OUT GND'),
  darlingtonPair,
  dip('74HC00', 'Quad 2 input NAND', 'A1 B1 Y1 A2 B2 Y2 GND Y3 A3 B3 Y4 A4 B4 VCC'),
  dip('74HC02', 'Quad 2 input NOR', 'Y1 A1 B1 Y2 A2 B2 GND A3 B3 Y3 A4 B4 Y4 VCC'),
  dip('74HC04', 'Hex inverter', 'A1 Y1 A2 Y2 A3 Y3 GND Y4 A4 Y5 A5 Y6 A6 VCC'),
  dip('74HC08', 'Quad 2 input AND', 'A1 B1 Y1 A2 B2 Y2 GND Y3 A3 B3 Y4 A4 B4 VCC'),
  dip('74HC32', 'Quad 2 input OR', 'A1 B1 Y1 A2 B2 Y2 GND Y3 A3 B3 Y4 A4 B4 VCC'),
  dip('74HC74', 'Dual D flip flop', 'CLR1 D1 CLK1 PRE1 Q1 QN1 GND QN2 Q2 PRE2 CLK2 D2 CLR2 VCC'),
  dip('74HC86', 'Quad 2 input XOR', 'A1 B1 Y1 A2 B2 Y2 GND Y3 A3 B3 Y4 A4 B4 VCC'),
  dip('74HC138', '3 to 8 decoder', 'A B C G2A G2B G1 Y7 GND Y6 Y5 Y4 Y3 Y2 Y1 Y0 VCC'),
  dip('74HC161', '4 bit counter', 'CLR CLK A B C D ENP GND LOAD ENT QD QC QB QA RCO VCC'),
  dip('74HC595', '8 bit shift register with latch', 'QB QC QD QE QF QG QH GND QHS SRCLR SRCLK RCLK OE SER QA VCC'),
  dip('CD4001', 'Quad 2 input NOR', 'A1 B1 Y1 Y2 A2 B2 GND A3 B3 Y3 Y4 A4 B4 VCC'),
  dip('CD4011', 'Quad 2 input NAND', 'A1 B1 Y1 Y2 A2 B2 GND A3 B3 Y3 Y4 A4 B4 VCC'),
  dip('CD4013', 'Dual D flip flop', 'Q1 QN1 CLK1 RST1 D1 SET1 GND SET2 D2 RST2 CLK2 QN2 Q2 VCC'),
  dip('CD4069', 'Hex inverter', 'A1 Y1 A2 Y2 A3 Y3 GND Y4 A4 Y5 A5 Y6 A6 VCC'),
  dip('CD4070', 'Quad 2 input XOR', 'A1 B1 Y1 Y2 A2 B2 GND A3 B3 Y3 Y4 A4 B4 VCC')
]
