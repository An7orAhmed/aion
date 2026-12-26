import { regular, roundedRect, segments } from './solids.js'

const slot = (w, h, r) => ({ w, h, r })
const hole = d => ({ d })
const RIB = 1.6
const GRILLE_STEP = 5

export const PORTS = {
  'usb-c': slot(9.4, 3.7, 1.8), 'micro-usb': slot(8.2, 3.4, 0.8), 'usb-a': slot(14.6, 7.2, 0.6), 'usb-b': slot(12.4, 11.4, 0.8),
  hdmi: slot(15.6, 6.2, 0.8), rj45: slot(16.4, 13.9, 0.5), 'micro-sd': slot(13, 2, 0.6), 'dc-jack': hole(8.2), 'audio-3.5': hole(6.2), sma: hole(6.5),
  gx12: hole(12.2), gx16: hole(16.2), 'gland-pg7': hole(12.7), 'gland-pg9': hole(15.6), 'fuse-5x20': hole(12.2),
  'iec-c14': { ...slot(27.6, 20.4, 2.5), screws: { dx: 40, dy: 0, d: 3.5 } },
  'rocker-19x13': slot(19.4, 13.1, 0.5), 'rocker-13x8': slot(13.4, 8.6, 0.5), 'toggle-6': hole(6.2), 'button-12': hole(12.2), 'button-16': hole(16.2), 'button-22': hole(22.3),
  'led-3': hole(3.2), 'led-5': hole(5.2), 'oled-0.96': slot(25, 14, 0.8), 'lcd-1602': { ...slot(71.6, 24.6, 0.5), screws: { dx: 75, dy: 31, d: 3.2 } },
  'fan-30': { d: 28, grille: true, screws: { dx: 24, dy: 24, d: 3.2 } }, 'fan-40': { d: 38, grille: true, screws: { dx: 32, dy: 32, d: 3.4 } }, 'fan-60': { d: 57, grille: true, screws: { dx: 50, dy: 50, d: 4.4 } }
}

export const DISPLAYS = {
  custom: null,
  'oled-0.96': { size: [25, 14], module: [27.6, 28], screws: [23.5, 23.8] },
  'oled-1.3': { size: [31, 17], module: [35.6, 33.8], screws: [30.4, 28.5] },
  'lcd-1602': { size: [71.6, 24.6], module: [80, 36], screws: [75, 31] },
  'lcd-2004': { size: [97, 40], module: [98, 60], screws: [93, 55] }
}

export const portWidth = name => {
  const { w, d, screws } = PORTS[name]
  return Math.max(w ?? d, (screws?.dx || 0) + (screws?.d || 0))
}

const disc = (d, at = [0, 0]) => regular(segments(d / 2), d / 2, d / 2, 0, at)

function grille(kit, d) {
  let open = kit.section([disc(d)])
  for (let ring = GRILLE_STEP * 2; ring < d - 4; ring += GRILLE_STEP * 2) open = kit.keep(open.subtract(kit.section([disc(ring + RIB), disc(ring - RIB)])))
  const bars = [45, 135].map(angle => kit.keep(kit.section([roundedRect(0, 0, d + 2, RIB * 1.25)]).rotate(angle)))
  return bars.reduce((shape, bar) => kit.keep(shape.subtract(bar)), open)
}

export function portRings(kit, name, spare = 0) {
  const { w, h, r, d, grille: hasGrille, screws } = PORTS[name]
  const main = hasGrille ? grille(kit, d) : kit.section([w ? roundedRect(0, 0, w + 2 * spare, h + 2 * spare, r + spare) : disc(d + 2 * spare)])
  if (!screws) return main
  const rows = screws.dy ? [-1, 1] : [0]
  const spots = rows.flatMap(row => [-1, 1].map(side => disc(screws.d, [side * screws.dx / 2, row * screws.dy / 2])))
  return kit.keep(main.add(kit.section(spots)))
}
