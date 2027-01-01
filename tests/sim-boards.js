import fs from 'node:fs'
import { addPart, emptyDesign, pinsOf } from '../apps/circuit/shared/core.js'
import blocks from '../apps/circuit/library/symbols/blocks.js'
import basic from '../apps/circuit/library/symbols/basic.js'

const kitsim = JSON.parse(fs.readFileSync(new URL('../apps/circuit/library/symbols/kitsim.json', import.meta.url)))
const block = (name, prefix, pins) => ({ kind: 'symbol', name, prefix, pins: pins.map((pin, index) => ({ num: String(index + 1), name: pin, x: -2.54, y: index * 2.54 })), draw: [{ t: 'rect', x: 0, y: -2.54, w: 25.4, h: pins.length * 2.54 + 2.54 }] })
const LCD = block('LCD1602', 'LCD', ['VSS', 'VDD', 'V0', 'RS', 'RW', 'E', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'A', 'K'])
const TFT = block('ST7735', 'TFT', ['CS', 'DC', 'MOSI', 'SCK', 'RST', 'BL', 'VCC', 'GND'])
const DIGIT = block('7SEG', 'DS', ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp', 'COM'])
const CHIP_NETS = { VCC: 'VCC', AVCC: 'VCC', GND: 'GND', AGND: 'GND' }
const BOARDS = {
  blink: [{ PB5: 'LED', PD2: 'BTN', PD1: 'TX' }, [
    ['basic:R', 'R1', '220', 139.7, 50.8, { 1: 'LED', 2: 'A' }],
    ['basic:LED', 'D1', 'green', 165.1, 50.8, { A: 'A', K: 'GND' }]
  ]],
  lcd: [{ PB4: 'RS', PB3: 'EN', PD5: 'D4', PD4: 'D5', PD3: 'D6', PD2: 'D7' }, [
    ['custom:LCD1602', 'LCD1', 'LCD1602', 152.4, 38.1, { VSS: 'GND', VDD: 'VCC', V0: 'GND', RS: 'RS', RW: 'GND', E: 'EN', D0: 'GND', D1: 'GND', D2: 'GND', D3: 'GND', D4: 'D4', D5: 'D5', D6: 'D6', D7: 'D7', A: 'BL', K: 'GND' }],
    ['basic:R', 'R1', '100', 203.2, 50.8, { 1: 'VCC', 2: 'BL' }]
  ]],
  glcd: [{ PD0: 'D0', PD1: 'D1', PD2: 'D2', PD3: 'D3', PD4: 'D4', PD5: 'D5', PD6: 'D6', PD7: 'D7', PC0: 'RS', PC1: 'E', PC2: 'CS1', PC3: 'CS2' }, [
    ['kitsim:GLCD12864', 'LCD1', '', 152.4, 63.5, { VSS: 'GND', VDD: 'VCC', V0: 'GND', RS: 'RS', RW: 'GND', E: 'E', D0: 'D0', D1: 'D1', D2: 'D2', D3: 'D3', D4: 'D4', D5: 'D5', D6: 'D6', D7: 'D7', CS1: 'CS1', CS2: 'CS2', RST: 'VCC', A: 'BL', K: 'GND' }],
    ['basic:R', 'R1', '100', 203.2, 50.8, { 1: 'VCC', 2: 'BL' }]
  ]],
  max7219: [{ PC4: 'SDA', PC5: 'SCL', PB3: 'MOSI', PB5: 'SCK', PB2: 'CS' }, [
    ['kitsim:DotMatrix', 'DS1', '', 165.1, 50.8, { VCC: 'VCC', GND: 'GND', DIN: 'MOSI', CS: 'CS', CLK: 'SCK' }],
    ['kitsim:RTC', 'U2', '', 152.4, 88.9, { SDA: 'SDA', SCL: 'SCL', VCC: 'VCC', GND: 'GND' }],
    ['basic:R', 'R1', '4k7', 190.5, 88.9, { 1: 'VCC', 2: 'SDA' }], ['basic:R', 'R2', '4k7', 190.5, 96.52, { 1: 'VCC', 2: 'SCL' }]
  ]],
  tft: [{ PB2: 'CS', PB1: 'DC', PB0: 'RST', PB3: 'MOSI', PB5: 'SCK' }, [
    ['custom:ST7735', 'TFT1', 'ST7735', 152.4, 38.1, { CS: 'CS', DC: 'DC', RST: 'RST', MOSI: 'MOSI', SCK: 'SCK', BL: 'VCC', VCC: 'VCC', GND: 'GND' }],
    ['basic:R', 'R1', '220', 152.4, 88.9, { 1: 'VCC', 2: 'ONE' }],
    ['custom:7SEG', 'DS1', '', 203.2, 38.1, { b: 'ONE', c: 'ONE', COM: 'GND' }]
  ]]
}

export const symbols = { 'custom:LCD1602': LCD, 'custom:ST7735': TFT, 'custom:7SEG': DIGIT, ...Object.fromEntries([...kitsim.map(item => [`kitsim:${item.name}`, item]), ...blocks.map(item => [`kitsim:${item.name}`, item]), ...basic.map(item => [`basic:${item.name}`, item])]) }
export const avr = (name, core = 'avr') => fs.readFileSync(new URL(`../native/sim/engine/crates/mcu-${core}/tests/firmware/${name}`, import.meta.url), 'utf8')

export function draw(parts, known = symbols) {
  const design = emptyDesign('sch')
  for (const [id, ref, value, x, y, nets] of parts) {
    const part = addPart(design, known[id], id, { x, y, ref, value })
    for (const pin of pinsOf(design, part)) if (nets[pin.name]) design.labels.push({ id: `l${design.labels.length}`, name: nets[pin.name], x: pin.x, y: pin.y })
  }
  return design
}

export function chipBoard(name, sim) {
  const [nets, parts] = BOARDS[name]
  const design = draw([['kitsim:VoltageSource', 'V1', '5', 25.4, 50.8, { P: 'VCC', N: 'GND' }], ['kitsim:ATmega328P', 'U1', 'ATmega328P', 88.9, 63.5, { ...CHIP_NETS, ...nets }], ...parts])
  if (sim) design.parts.find(({ ref }) => ref === 'U1').sim = sim
  return design
}

export function wallClock() {
  const panel = { R1: 'IO25', G1: 'IO26', B1: 'IO27', R2: 'IO14', G2: 'IO12', B2: 'IO13', A: 'IO23', B: 'IO19', C: 'IO5', D: 'IO17', LAT: 'IO4', OE: 'IO15', CLK: 'IO16' }
  const chip = { ...Object.fromEntries(Object.values(panel).map(pin => [pin, pin])), IO21: 'SDA', IO22: 'SCL', IO33: 'SET', IO18: 'UP', IO32: 'DOWN', VIN: 'VCC', V3: 'V3', GND: 'GND' }
  const design = draw([
    ['kitsim:VoltageSource', 'V1', '5', 25.4, 50.8, { P: 'VCC', N: 'GND' }],
    ['kitsim:ESP32', 'U1', '', 76.2, 63.5, chip],
    ['kitsim:HUB75', 'DS1', '', 152.4, 63.5, { ...panel, VCC: 'VCC', GND: 'GND' }],
    ['kitsim:RTC', 'U2', '', 76.2, 114.3, { SDA: 'SDA', SCL: 'SCL', VCC: 'V3', GND: 'GND' }],
    ['basic:R', 'R1', '4k7', 114.3, 114.3, { 1: 'V3', 2: 'SDA' }], ['basic:R', 'R2', '4k7', 114.3, 121.92, { 1: 'V3', 2: 'SCL' }],
    ...['SET', 'UP', 'DOWN'].map((net, index) => ['kitsim:PushButton', `SW${index + 1}`, '', 152.4, 114.3 + index * 10.16, { P: net, N: 'GND' }])
  ])
  const own = { U1: { firmware: 'main.hex' }, U2: { model: 'rtc', params: { start: 1 } }, DS1: { model: 'hub75', params: { size: 1 } } }
  for (const part of design.parts) if (own[part.ref]) part.sim = own[part.ref]
  return design
}
