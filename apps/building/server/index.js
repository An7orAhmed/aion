const DRY = 1.54
const MORTAR_DRY = 1.33
const MORTAR = [1, 5]
const CEMENT_KG = 1440
const BAG_KG = 50
const CFT = 35.3147
const SIZES = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95]
const LIMITS = { 1: [19.5, 27, 36, 46, 63, 85, 112, 138, 168, 213, 258], 3: [17.5, 24, 32, 41, 57, 76, 96, 119, 144, 184, 223] }
const OHM = { copper: 0.0225, aluminium: 0.036 }
const LIGHT_METAL = 0.78
const PANEL_SHARE = 0.75
const BATTERY_SHARE = 0.9
const START_MARGIN = 1.25
const BTU_M2 = 215
const TONS = [0.75, 1, 1.5, 2, 2.5, 3, 4, 5]

const round = (number, digits = 2) => Number(number.toFixed(digits))
const more = waste => 1 + waste / 100
const above = values => {
  for (const [name, number] of Object.entries(values)) if (!(number > 0)) throw new Error(`"${name}" must be above 0`)
}
const notBelow = values => {
  for (const [name, number] of Object.entries(values)) if (!(number >= 0)) throw new Error(`"${name}" must be 0 or more`)
}
const cement = cubic => ({ 'cement bags': round(cubic * CEMENT_KG / BAG_KG), 'cement kg': Math.round(cubic * CEMENT_KG) })
const loose = cubic => `${round(cubic)} m³ (${Math.round(cubic * CFT)} cft)`

function concrete({ volume, mix, waste }) {
  above({ volume })
  notBelow({ waste })
  const parts = mix.split(':').map(Number)
  if (parts.length !== 3 || !parts.every(part => part > 0)) throw new Error('"mix" is like 1:2:4')
  const dry = volume * DRY * more(waste)
  const [binder, sand, stone] = parts.map(part => dry * part / (parts[0] + parts[1] + parts[2]))
  return { ...cement(binder), sand: loose(sand), stone: loose(stone), note: 'Bags of 50 kg. Steel is not in it, that needs a structural design' }
}

function wall({ length, height, openings, brick, joint, thickness, waste }) {
  above({ length, height, thickness })
  notBelow({ openings, joint, waste })
  if (brick.length !== 3 || !brick.every(side => side > 0)) throw new Error('"brick" is length, depth and height in mm')
  const area = length * height - openings
  above({ 'wall area': area })
  const [long, deep, high] = brick.map(side => side / 1000)
  const gap = joint / 1000
  const count = area * thickness / ((long + gap) * (high + gap))
  const mortar = Math.max(0, area * thickness * (deep + (thickness > 1 ? gap : 0)) - count * long * deep * high) * MORTAR_DRY * more(waste)
  const share = MORTAR[0] + MORTAR[1]
  return { bricks: Math.ceil(count * more(waste) - 1e-6), area: `${round(area)} m²`, ...cement(mortar * MORTAR[0] / share), sand: loose(mortar * MORTAR[1] / share), note: 'Mortar 1:5, bricks laid on the long side' }
}

function paint({ area, openings, coats, coverage, waste }) {
  above({ area, coats, coverage, 'area without openings': area - openings })
  notBelow({ openings, waste })
  return { litres: round((area - openings) * coats / coverage * more(waste), 1), area: `${round(area - openings)} m²`, coats }
}

function tiles({ length, width, tile, waste, box }) {
  above({ length, width, box })
  notBelow({ waste })
  if (tile.length !== 2 || !tile.every(side => side > 0)) throw new Error('"tile" is two sides in mm')
  const count = Math.ceil(length * width / (tile[0] * tile[1] / 1e6) * more(waste) - 1e-6)
  return { tiles: count, boxes: Math.ceil(count / box), area: `${round(length * width)} m²` }
}

function cable({ amps, length, volts, phases, drop, metal }) {
  above({ amps, length, volts, drop })
  const factor = Number(phases) === 3 ? Math.sqrt(3) : 2
  const byDrop = factor * length * amps * OHM[metal] / (volts * drop / 100)
  const limits = LIMITS[phases].map(limit => metal === 'copper' ? limit : limit * LIGHT_METAL)
  const at = SIZES.findIndex((size, i) => size >= byDrop && limits[i] >= amps && (metal === 'copper' || size >= 16))
  if (at < 0) throw new Error('Too much for one cable up to 95 mm², it needs more than one or a higher voltage')
  const lost = factor * length * amps * OHM[metal] / SIZES[at]
  return { size: `${SIZES[at]} mm²`, 'voltage drop': `${round(lost, 1)} V, ${round(lost / volts * 100)} %`, 'cable carries': `${round(limits[at], 1)} A`, note: 'PVC cable on a wall at 30 °C. Bundles, heat and pipes need a larger size. An electrician must check it, with the breaker' }
}

function solar({ loads, sun, days, battery, depth, panel }) {
  above({ sun, days, battery, depth, panel })
  if (depth > 100) throw new Error('"depth" is up to 100')
  const list = loads.map(({ name = 'Load', watts, hours, count = 1 }) => {
    if (!(watts > 0 && hours > 0 && hours <= 24 && count > 0)) throw new Error(`${name} needs watts, hours up to 24, and count`)
    return { watts: watts * count, energy: watts * count * hours }
  })
  if (!list.length) throw new Error('"loads" is empty')
  const energy = list.reduce((sum, item) => sum + item.energy, 0)
  const peak = list.reduce((sum, item) => sum + item.watts, 0)
  const power = energy / sun / PANEL_SHARE
  const hours = energy * days / (battery * depth / 100 * BATTERY_SHARE)
  return { 'Wh per day': round(energy), 'peak W': round(peak), 'panel W': Math.round(power), panels: Math.ceil(power / panel), 'battery Ah': Math.round(hours), 'battery kWh': round(hours * battery / 1000), 'inverter W': Math.ceil(peak * START_MARGIN), 'controller A': Math.ceil(Math.ceil(power / panel) * panel / battery * START_MARGIN), note: 'Pumps, fridges and AC need 3 to 5 times their power to start, choose the inverter for that' }
}

function cooling({ area, height, people, sunny, kitchen }) {
  above({ area, height })
  notBelow({ people })
  const btu = (area * BTU_M2 * height / 2.7 + Math.max(0, people - 2) * 600) * (sunny ? 1.1 : 1) + (kitchen ? 4000 : 0)
  const tons = btu / 12000
  return { 'BTU per hour': Math.round(btu), tons: round(tons), buy: `${TONS.find(size => size >= tons * 0.98) ?? 'more than one unit, above 5'} ton`, note: 'For a room with normal insulation. A top floor under a hot roof needs up to 30 % more' }
}

export const tools = { concrete, wall, paint, tiles, cable, solar, cooling }
