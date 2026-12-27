const LIGHT = 299792458
const PATH_BASE = 20 * Math.log10(4e9 * Math.PI / LIGHT)
const NOISE_DBM_HZ = -174
const CHIP_NOISE = 6
const LORA_SNR = { 7: -7.5, 8: -10, 9: -12.5, 10: -15, 11: -17.5, 12: -20 }
const SLOW_SYMBOL_MS = 16
const HOUR_MS = 60 * 60 * 1000

const round = (number, digits = 6) => Number(number.toPrecision(digits))
const above = values => {
  for (const [name, number] of Object.entries(values)) if (!(number > 0)) throw new Error(`"${name}" must be above 0`)
}

function antenna({ mhz, speed }) {
  above({ mhz, speed })
  if (speed > 1) throw new Error('"speed" is up to 1, the speed of light')
  const wave = LIGHT / (mhz * 1e6) * 1000
  const part = share => round(wave * speed * share, 5)
  return { 'wave in air mm': round(wave, 5), 'quarter wave mm': part(1 / 4), 'half wave mm': part(1 / 2), 'dipole arm mm': part(1 / 4), 'five eighths mm': part(5 / 8), 'full wave mm': part(1), note: 'Cut a little longer, then trim while you measure. Ground, case and hand move the frequency' }
}

const pathLoss = (mhz, km) => 20 * Math.log10(mhz) + 20 * Math.log10(km) + PATH_BASE

function link({ mhz, km, power, sendGain, receiveGain, losses, sensitivity, spare }) {
  above({ mhz, km })
  const loss = pathLoss(mhz, km)
  const received = power + sendGain + receiveGain - losses - loss
  const margin = received - sensitivity
  return { 'path loss dB': round(loss), 'received dBm': round(received), 'margin dB': round(margin), works: margin >= spare, 'longest km': round(km * 10 ** ((margin - spare) / 20)), 'free height in the middle m': round(Math.sqrt(LIGHT / (mhz * 1e6) * km * 1000) / 2, 3), note: 'Free air with clear sight. Walls, trees and ground cost 10 to 40 dB more, set "spare" for that' }
}

function lora({ bytes, spread, bandwidth, coding, preamble, header, duty }) {
  if (!LORA_SNR[spread]) throw new Error('"spread" is 7 to 12')
  if (!Number.isInteger(bytes) || bytes < 1 || bytes > 255) throw new Error('"bytes" is 1 to 255')
  if (![5, 6, 7, 8].includes(coding)) throw new Error('"coding" is 5 to 8, for 4/5 to 4/8')
  above({ bandwidth, preamble, duty })
  const symbol = 2 ** spread / bandwidth
  const isSlow = symbol >= SLOW_SYMBOL_MS
  const blocks = Math.max(0, Math.ceil((8 * bytes - 4 * spread + 28 + 16 - (header ? 0 : 20)) / (4 * (spread - (isSlow ? 2 : 0)))))
  const air = (preamble + 4.25 + 8 + blocks * coding) * symbol
  const pause = air * (100 / duty - 1)
  return { 'airtime ms': round(air), 'bits per second': round(spread * bandwidth * 1000 / 2 ** spread * 4 / coding, 5), 'sensitivity dBm': round(NOISE_DBM_HZ + 10 * Math.log10(bandwidth * 1000) + CHIP_NOISE + LORA_SNR[spread], 4), 'wait after each ms': Math.ceil(pause), 'messages per hour': Math.floor(HOUR_MS / (air + pause)), 'low data rate mode': isSlow, note: `Airtime limit ${duty} %. The limit and the allowed frequencies are set by the country, check them` }
}

const partFor = (reactance, omega) => Math.abs(reactance) < 1e-6 ? null : reactance > 0 ? { nH: round(reactance / omega * 1e9) } : { pF: round(-1e12 / (omega * reactance)) }
const signs = size => size < 1e-9 ? [0] : [size, -size]

function match({ mhz, source, load }) {
  const [r, x = 0] = load
  above({ mhz, source, 'load resistance': r })
  const omega = 2 * Math.PI * mhz * 1e6
  const size = r * r + x * x
  const [conductance, susceptance] = [r / size, -x / size]
  const ways = []
  const shuntSide = conductance / source - conductance ** 2
  if (shuntSide >= -1e-15) {
    for (const total of signs(Math.sqrt(Math.max(0, shuntSide)))) {
      const shunt = total - susceptance
      ways.push({ 'shunt at': 'load', shunt: Math.abs(shunt) < 1e-12 ? null : partFor(-1 / shunt, omega), series: partFor(total / (conductance ** 2 + total ** 2), omega) })
    }
  }
  const seriesSide = r * (source - r)
  if (seriesSide >= 0) {
    for (const total of signs(Math.sqrt(seriesSide))) {
      const shunt = total / (r * r + total * total)
      ways.push({ 'shunt at': 'source', series: partFor(total - x, omega), shunt: Math.abs(shunt) < 1e-12 ? null : partFor(-1 / shunt, omega) })
    }
  }
  const lost = Math.hypot(r - source, x) / Math.hypot(r + source, x)
  return { 'swr before': lost > 0.9999 ? 'above 10000' : round((1 + lost) / (1 - lost), 4), ways, note: 'Ideal parts at one frequency. Leave room for both parts on the board and tune with a network analyzer' }
}

const TO_WATTS = {
  dBm: value => 10 ** (value / 10) / 1000,
  W: value => value,
  mW: value => value / 1000,
  Vrms: (value, ohm) => value ** 2 / ohm,
  Vpp: (value, ohm) => value ** 2 / 8 / ohm,
  dBuV: (value, ohm) => (10 ** (value / 20) * 1e-6) ** 2 / ohm
}

function power({ value, unit, ohm }) {
  above({ ohm, ...(unit.startsWith('dB') ? {} : { value }) })
  const watts = TO_WATTS[unit](value, ohm)
  const rms = Math.sqrt(watts * ohm)
  return { dBm: round(10 * Math.log10(watts * 1000)), watts: round(watts), 'volts rms': round(rms), 'volts peak to peak': round(rms * 2 * Math.SQRT2), 'dBuV': round(20 * Math.log10(rms * 1e6)), ohm }
}

const TO_GAMMA = {
  swr: value => {
    if (value < 1) throw new Error('SWR is 1 or more')
    return (value - 1) / (value + 1)
  },
  'return loss': value => {
    if (value < 0) throw new Error('Write the return loss as a plain number, like 10')
    return 10 ** (-value / 20)
  },
  gamma: value => {
    if (value < 0 || value > 1) throw new Error('Gamma is 0 to 1')
    return value
  }
}

function reflect({ value, unit }) {
  const gamma = TO_GAMMA[unit](value)
  return { swr: gamma < 1 ? round((1 + gamma) / (1 - gamma)) : 'no limit', 'return loss dB': gamma ? round(-20 * Math.log10(gamma)) : 'no limit', gamma: round(gamma), 'power back %': round(gamma ** 2 * 100, 4), 'power lost dB': gamma < 1 ? round(-10 * Math.log10(1 - gamma ** 2), 4) : 'all of it' }
}

export const tools = { antenna, link, lora, match, power, reflect }
