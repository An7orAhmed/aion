import { readGcode } from './gcode.js'

const SCREWS = {
  'M1.6': [0.35, 1.25, 1.7, 1.8, 2], M2: [0.4, 1.6, 2.2, 2.4, 2.6], 'M2.5': [0.45, 2.05, 2.7, 2.9, 3.1], M3: [0.5, 2.5, 3.2, 3.4, 3.6], M4: [0.7, 3.3, 4.3, 4.5, 4.8], M5: [0.8, 4.2, 5.3, 5.5, 5.8],
  M6: [1, 5, 6.4, 6.6, 7], M8: [1.25, 6.8, 8.4, 9, 10], M10: [1.5, 8.5, 10.5, 11, 12], M12: [1.75, 10.2, 13, 13.5, 14.5], M14: [2, 12, 15, 15.5, 16.5], M16: [2, 14, 17, 17.5, 18.5], M20: [2.5, 17.5, 21, 22, 24], M24: [3, 21, 25, 26, 28], M30: [3.5, 26.5, 31, 33, 35]
}
const PROOF_MPA = 600
const PRELOAD = 0.75
const NUT_FACTOR = 0.2
const DENSITY = { steel: 7.85, stainless: 8, aluminium: 2.7, brass: 8.5, copper: 8.96, titanium: 4.51, acrylic: 1.18, abs: 1.04, pla: 1.24, petg: 1.27 }
const CUTTING = {
  aluminium: { speed: 200, tooth: 0.01, watts: 14 }, steel: { speed: 100, tooth: 0.006, watts: 46 }, stainless: { speed: 60, tooth: 0.005, watts: 59 }, brass: { speed: 150, tooth: 0.008, watts: 23 },
  plastic: { speed: 250, tooth: 0.015, watts: 5 }, wood: { speed: 400, tooth: 0.015, watts: 5 }, fr4: { speed: 120, tooth: 0.008, watts: 10 }
}

const round = (number, digits = 5) => Number(number.toPrecision(digits))
const cents = number => Number(number.toFixed(2))
const above = values => {
  for (const [name, number] of Object.entries(values)) if (!(number > 0)) throw new Error(`"${name}" must be above 0`)
}
const notBelow = values => {
  for (const [name, number] of Object.entries(values)) if (!(number >= 0)) throw new Error(`"${name}" must be 0 or more`)
}

function screw({ size }) {
  const name = size.trim().toUpperCase()
  if (!Object.hasOwn(SCREWS, name)) throw new Error(`Known sizes: ${Object.keys(SCREWS).join(', ')}`)
  const [pitch, drill, close, normal, loose] = SCREWS[name]
  const across = Number(name.slice(1))
  const area = Math.PI / 4 * (across - 0.9382 * pitch) ** 2
  return { size: name, pitch, 'tap drill mm': drill, 'hole mm': { close, normal, loose }, 'stress area mm²': round(area, 4), 'torque for 8.8 steel Nm': round(NUT_FACTOR * across / 1000 * PRELOAD * PROOF_MPA * area, 2), note: 'Coarse thread, holes from ISO 273. The torque is a guide for a dry steel screw in steel, plastic and aluminium take far less' }
}

const VOLUMES = {
  sheet: ([length, width, thick]) => length * width * thick,
  rod: ([across, length]) => Math.PI / 4 * across ** 2 * length,
  pipe: ([across, wall, length]) => {
    if (wall * 2 >= across) throw new Error('The wall is too thick for this pipe')
    return Math.PI * (across - wall) * wall * length
  }
}
const SIZES = { sheet: 'length, width, thickness', rod: 'diameter, length', pipe: 'outer diameter, wall, length' }

function weight({ shape, size, metal, count, price }) {
  const wanted = SIZES[shape].split(', ')
  if (size.length !== wanted.length) throw new Error(`"size" of a ${shape} is ${SIZES[shape]} in mm`)
  above({ count, ...Object.fromEntries(wanted.map((name, i) => [name, size[i]])) })
  const kg = VOLUMES[shape](size) * DENSITY[metal] * 1e-6 * count
  return { kg: round(kg), 'kg each': round(kg / count), 'g per cm³': DENSITY[metal], ...(price ? { cost: cents(kg * price) } : {}) }
}

function cut({ tool, teeth, material, depth, width, most }) {
  above({ tool, teeth, depth, width, most })
  if (width > tool) throw new Error('"width" cannot be more than the tool')
  const { speed, tooth, watts } = CUTTING[material]
  const rpm = Math.round(Math.min(most, speed * 1000 / (Math.PI * tool)))
  const bite = round(tooth * tool, 3)
  const feed = rpm * teeth * bite
  const removed = feed * depth * width / 1000
  return { rpm, 'feed mm/min': Math.round(feed), 'tooth mm': bite, 'speed m/min': round(rpm * Math.PI * tool / 1000), 'removed cm³/min': round(removed, 3), 'power at the tool W': Math.ceil(removed * watts), note: `Start values for a carbide tool. Begin at half the feed, listen, then go up.${material === 'fr4' ? ' FR4 dust harms the lungs, use suction and a mask' : ''}` }
}

function bend({ thickness, radius, angle, k, sides }) {
  above({ thickness, angle, k })
  notBelow({ radius })
  if (angle >= 170) throw new Error('"angle" is below 170 degrees, how far the sheet turns')
  if (k > 0.5) throw new Error('"k" is up to 0.5')
  const turn = angle * Math.PI / 180
  const allowance = turn * (radius + k * thickness)
  const deduction = 2 * Math.tan(turn / 2) * (radius + thickness) - allowance
  if (sides && !(sides.length === 2 && sides.every(side => side > 0))) throw new Error('"sides" is two lengths in mm, to the outer corner')
  return { 'bend allowance mm': round(allowance), 'bend deduction mm': round(deduction), ...(sides ? { 'flat length mm': round(sides[0] + sides[1] - deduction, 7) } : {}), note: 'The K factor depends on tool and sheet. Bend one test piece and measure it first' }
}

function print({ grams, hours, spool, watts, power, machine, fails, markup }) {
  above({ grams, hours, spool })
  notBelow({ watts, power, machine, fails, markup })
  if (fails >= 100) throw new Error('"fails" is below 100')
  const parts = { filament: grams / 1000 * spool, electricity: watts * hours / 1000 * power, machine: machine * hours }
  const cost = Object.values(parts).reduce((sum, item) => sum + item, 0) / (1 - fails / 100)
  return { ...Object.fromEntries(Object.entries(parts).map(([name, amount]) => [name, cents(amount)])), cost: cents(cost), price: cents(cost * (1 + markup / 100)) }
}

export const tools = { screw, weight, cut, bend, gcode: readGcode, print }
