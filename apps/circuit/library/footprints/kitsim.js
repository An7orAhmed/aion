import { circle, rect, through } from '../draw.js'

const footprint = (name, desc, pads, draw, category = 'Footprint') => ({ kind: 'footprint', name, category, desc, pads, draw })
const dualRow = (name, count, pitch, span, padW = 1.8, padH = 1.4, drill = 0.8) => {
  const half = Math.ceil(count / 2)
  const top = -(half - 1) * pitch / 2
  const pads = Array.from({ length: count }, (_, i) => {
    const left = i < half
    const row = left ? i : count - 1 - i
    return { num: String(i + 1), x: (left ? -1 : 1) * span / 2, y: Math.round((top + row * pitch) * 100) / 100, w: padW, h: padH, drill, shape: i === 0 ? 'rect' : 'oval' }
  })
  return footprint(name, `${count}-pin dual-row THT (${span}mm)`, pads, [rect(-(span - padW - 0.6) / 2, -(half * pitch) / 2, span - padW - 0.6, half * pitch)], 'IC')
}
const terminal = n => {
  const top = -(n - 1) * 1.27
  return footprint(`Terminal_1x${n}`, `${n}-pin 2.54mm terminal`, Array.from({ length: n }, (_, i) => through(i + 1, 0, Math.round((top + i * 2.54) * 100) / 100, 1.9, 1.1)), [rect(-2.5, -n * 1.27 - 0.5, 5, n * 2.54 + 1)], 'Connector')
}

export default [
  footprint('Axial_10mm', '2-pin 10.16mm axial THT', [through(1, -5.08, 0), through(2, 5.08, 0)], [rect(-3.2, -1.3, 6.4, 2.6)], 'Passive'),
  footprint('Radial_5mm', '2-pin 5.08mm radial THT', [through(1, -2.54, 0), through(2, 2.54, 0)], [circle(0, 0, 3.6)], 'Passive'),
  footprint('Crystal_HC49', 'HC-49 quartz crystal', [through(1, -2.44, 0, 1.6, 0.8), through(2, 2.44, 0, 1.6, 0.8)], [rect(-5.5, -2.3, 11, 4.6)], 'Passive'),
  footprint('Fuse_5x20', '5x20mm fuse holder', [through(1, -11.2, 0, 2.4, 1.4), through(2, 11.2, 0, 2.4, 1.4)], [rect(-10.5, -3, 21, 6)], 'Power'),
  footprint('Buzzer_12mm', '12mm piezo buzzer', [through(1, -3.8, 0, 1.8, 0.9), through(2, 3.8, 0, 1.8, 0.9)], [circle(0, 0, 6)], 'Electromechanical'),
  footprint('TO92', 'TO-92 3-pin THT', [through(1, -1.27, 0, 1.3, 0.7), through(2, 0, 1.27, 1.3, 0.7), through(3, 1.27, 0, 1.3, 0.7)], [circle(0, 0, 2.5)], 'Semiconductor'),
  footprint('TO220_3', 'TO-220 3-pin power THT', [through(1, -2.54, 0, 1.9, 1.1), through(2, 0, 0, 1.9, 1.1), through(3, 2.54, 0, 1.9, 1.1)], [rect(-5.1, -2.3, 10.2, 4.6)], 'Semiconductor'),
  footprint('Pot_3Pin', '3-pin rotary potentiometer', [through(1, -2.54, 0, 1.8, 1), through(2, 0, 0, 1.8, 1), through(3, 2.54, 0, 1.8, 1)], [rect(-4.8, -4.8, 9.6, 9.6)], 'Passive'),
  footprint('Switch_SPST2', '2-pin SPST switch', [through(1, -2.54, 0, 1.8, 1), through(2, 2.54, 0, 1.8, 1)], [rect(-3.5, -2.5, 7, 5)], 'Electromechanical'),
  footprint('Switch_SPDT3', '3-pin SPDT slide switch', [through(1, 0, 0, 1.7, 0.9), through(2, -2.54, 0, 1.7, 0.9), through(3, 2.54, 0, 1.7, 0.9)], [rect(-4.5, -2.2, 9, 4.4)], 'Electromechanical'),
  footprint('LED_RGB_5mm', '4-pin 5mm RGB LED', [through(1, -1.9, 0, 1.3, 0.7), through(2, -0.63, 0, 1.3, 0.7), through(3, 0.63, 0, 1.3, 0.7), through(4, 1.9, 0, 1.3, 0.7)], [circle(0, 0, 2.9)], 'Opto'),
  footprint('Bridge_DIP4', '4-pin DIP-4 package', [through(1, -3.81, -1.27, 1.7, 0.9), through(2, -3.81, 1.27, 1.7, 0.9), through(3, 3.81, 1.27, 1.7, 0.9), through(4, 3.81, -1.27, 1.7, 0.9)], [rect(-2.6, -2.8, 5.2, 5.6)], 'IC'),
  footprint('Encoder_4Pin', '4-pin rotary encoder', [through(1, -2.54, 3.5, 1.7, 1), through(2, 0, 3.5, 1.7, 1), through(3, 2.54, 3.5, 1.7, 1), through(4, 0, -3.5, 1.7, 1)], [rect(-6, -6, 12, 12)], 'Electromechanical'),
  footprint('Relay_SPDT5', '5-pin SPDT sugar-cube relay', [through(1, -6, -6, 2, 1.1), through(2, -6, 6, 2, 1.1), through(3, -8, 0, 2, 1.1), through(4, 6, -6, 2, 1.1), through(5, 6, 6, 2, 1.1)], [rect(-9.5, -7.8, 19, 15.6)], 'Electromechanical'),
  terminal(2), terminal(3), terminal(4),
  dualRow('DIP6', 6, 2.54, 7.62),
  dualRow('DIP26', 26, 2.54, 7.62),
  dualRow('DIP27', 27, 2.54, 7.62),
  dualRow('DIP28_Wide', 28, 2.54, 7.62),
  dualRow('DIP36', 36, 2.54, 15.24),
  dualRow('DIP38', 38, 2.54, 15.24),
  dualRow('ESP8266_Module16', 16, 2.54, 15.24),
  dualRow('ESP32_DevKit30', 30, 2.54, 25.4),
  dualRow('STM32_Pill37', 37, 2.54, 15.24)
]
