import { calc, solve } from './formula.js'
import { E24_VALUES, nearestE24, nice, round, value } from './numbers.js'
import { simulate } from './simulate.js'

const UNITS = {
  length: { m: 1, mm: 1e-3, cm: 1e-2, km: 1e3, um: 1e-6, in: 0.0254, mil: 2.54e-5, ft: 0.3048, yd: 0.9144, mi: 1609.344 },
  mass: { kg: 1, g: 1e-3, mg: 1e-6, t: 1000, lb: 0.45359237, oz: 0.028349523125 },
  force: { N: 1, kN: 1e3, kgf: 9.80665, lbf: 4.4482216152605 },
  pressure: { Pa: 1, kPa: 1e3, MPa: 1e6, bar: 1e5, psi: 6894.757293168, atm: 101325, mmHg: 133.322387415 },
  energy: { J: 1, kJ: 1e3, Wh: 3600, kWh: 3.6e6, cal: 4.184, kcal: 4184, BTU: 1055.05585262 },
  power: { W: 1, kW: 1e3, hp: 745.6998715823 },
  torque: { Nm: 1, Ncm: 0.01, kgcm: 0.0980665, lbin: 0.1129848290276, lbft: 1.3558179483314 },
  volume: { L: 1, mL: 1e-3, m3: 1000, gal: 3.785411784, in3: 0.016387064 },
  speed: { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704 },
  time: { s: 1, ms: 1e-3, min: 60, h: 3600, day: 86400 },
  angle: { deg: 1, rad: 180 / Math.PI, turn: 360 }
}
const HEAT = { C: [t => t, t => t], F: [t => (t - 32) / 1.8, t => t * 1.8 + 32], K: [t => t - 273.15, t => t + 273.15] }

function convert({ value: amount, from, to }) {
  if (HEAT[from] && HEAT[to]) return { value: round(HEAT[to][1](HEAT[from][0](amount)), 7), unit: to }
  const kind = Object.keys(UNITS).find(name => UNITS[name][from] && UNITS[name][to])
  if (!kind) throw new Error(`Cannot turn ${from} into ${to}. Units: ${[...Object.values(UNITS).flatMap(Object.keys), 'C', 'F', 'K'].join(' ')}`)
  return { value: round(amount * UNITS[kind][from] / UNITS[kind][to], 7), unit: to }
}

function ohm(input) {
  const [volts, amps, ohms, watts] = ['volts', 'amps', 'ohms', 'watts'].map(key => input[key] === undefined ? null : value(input[key]))
  if ([volts, amps, ohms, watts].filter(item => item !== null).length !== 2) throw new Error('Give exactly two of volts, amps, ohms, watts')
  const v = volts ?? (amps !== null && ohms !== null ? amps * ohms : amps !== null ? watts / amps : Math.sqrt(watts * ohms))
  const i = amps ?? (ohms !== null ? v / ohms : watts / v)
  return { volts: nice(v, 'V'), amps: nice(i, 'A'), ohms: nice(v / i, 'Ω'), watts: nice(v * i, 'W') }
}

function divider({ input, output, total }) {
  const wanted = output / input
  if (!(wanted > 0 && wanted < 1)) throw new Error('"output" must be above 0 and below "input"')
  const sum = value(total)
  const pairs = E24_VALUES.map(top => {
    const bottom = nearestE24(top * wanted / (1 - wanted))
    return { top, bottom, volts: input * bottom / (top + bottom) }
  }).filter(({ top, bottom }) => top + bottom > sum / 3 && top + bottom < sum * 3)
  return pairs.sort((a, b) => Math.abs(a.volts - output) - Math.abs(b.volts - output)).slice(0, 5).map(({ top, bottom, volts }) => ({
    top: nice(top, 'Ω'), bottom: nice(bottom, 'Ω'), volts: round(volts), error: `${round((volts / output - 1) * 100, 2)} %`, current: nice(input / (top + bottom), 'A')
  }))
}

function led({ supply, forward, current }) {
  const amps = value(current)
  if (supply <= forward) throw new Error('"supply" must be above "forward"')
  const exact = (supply - forward) / amps
  const ohms = nearestE24(exact)
  const real = (supply - forward) / ohms
  return { exact: nice(exact, 'Ω'), use: nice(ohms, 'Ω'), current: nice(real, 'A'), heat: nice(real * real * ohms, 'W'), rating: `${[0.125, 0.25, 0.5, 1, 2, 5].find(size => size >= 2 * real * real * ohms) ?? 'above 5'} W` }
}

function trace({ amps, rise, copper, inner, length }) {
  const area = (amps / ((inner ? 0.024 : 0.048) * rise ** 0.44)) ** (1 / 0.725)
  const width = area / (copper * 1.378) * 0.0254
  const ohms = 1.724e-8 * (length / 1000) / (width / 1000 * copper * 34.8e-6)
  return { width: `${round(width, 3)} mm`, resistance: nice(ohms, 'Ω'), drop: nice(ohms * amps, 'V'), loss: nice(ohms * amps * amps, 'W'), rule: 'IPC-2221, add margin' }
}

function filter({ hertz, capacitor, resistor }) {
  const f = value(hertz)
  if ((capacitor === undefined) === (resistor === undefined)) throw new Error('Give one of capacitor or resistor')
  const other = 1 / (2 * Math.PI * f * value(capacitor ?? resistor))
  const use = nearestE24(other)
  const real = 1 / (2 * Math.PI * use * value(capacitor ?? resistor))
  const unit = capacitor === undefined ? 'F' : 'Ω'
  return { exact: nice(other, unit), use: nice(use, unit), cutoff: nice(real, 'Hz') }
}

function battery({ capacity, active, sleep, duty, usable }) {
  const average = value(active) * duty / 100 + value(sleep) * (1 - duty / 100)
  const hours = value(capacity) * usable / 100 / average
  return { average: nice(average, 'A'), hours: round(hours), days: round(hours / 24) }
}

function heat({ watts, ambient, max, junction, contact }) {
  const total = (max - ambient) / watts
  const sink = total - junction - contact
  return { total: `${round(total)} °C/W`, heatsink: sink > 0 ? `${round(sink)} °C/W or lower` : 'Not possible with one part, share the heat', note: 'Keep 20 % margin' }
}

const BEAMS = { cantilever: [3, 1], simple: [48, 0.25], fixed: [192, 0.125] }

function beam({ kind, load, length, width, height, modulus, strength }) {
  const [stiff, moment] = BEAMS[kind]
  const [l, b, h] = [length, width, height].map(mm => mm / 1000)
  const inertia = b * h ** 3 / 12
  const stress = moment * load * l * (h / 2) / inertia / 1e6
  return { bend: `${round(load * l ** 3 / (stiff * modulus * 1e9 * inertia) * 1000)} mm`, stress: `${round(stress)} MPa`, ...(strength ? { safety: round(strength / stress, 3) } : {}) }
}

export const tools = { calc, solve, convert, ohm, divider, led, trace, filter, battery, heat, beam, simulate }
