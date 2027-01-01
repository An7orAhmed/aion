import { readFormula } from './formula.js'
import { chipRule, isChip } from './mcu.js'
import { parseValue, parseWave, voltageOf } from './value.js'

export const plain = text => String(text ?? '').toLowerCase().replace(/[^a-z0-9+-]/g, '')
const presetKey = text => plain(text).replace(/[^a-z0-9]/g, '')

const PIN_NAMES = {
  p: ['p', '+', 'pos', 'plus'], n: ['n', '-', 'neg', 'minus'], a: ['a', 'anode'], c: ['c', 'k', 'cathode', 'com'], k: ['k', 'c', 'cathode'],
  inp: ['inp', 'in+', '+'], inn: ['inn', 'in-', '-'], out: ['out', 'vout', 'vo', 'o', 'q'], in: ['in', 'vin', 'vi'], vo: ['vo', 'out', 'o'], pos: ['pos', '+'], neg: ['neg', '-'],
  c1: ['c1', 'a1', 'a', 'coil1', 'coil+'], c2: ['c2', 'a2', 'b', 'coil2', 'coil-'], com: ['com', 'c'],
  vcc: ['vcc', 'v+', 'vdd', 'vs+'], vee: ['vee', 'v-', 'vss', 'gnd', 'vs-'], gnd: ['gnd', 'adj', 'vss'],
  rst: ['rst', 'r', 'reset'], dis: ['dis'], thr: ['thr'], trig: ['trig', 'tr'], ctrl: ['ctrl', 'cv', 'cont']
}
const SINGLE_WIRE = new Set(['p', 'n'])

const passive = (model, param, scale = 1) => ({ model, main: param, scale })
export const typed = (model, type, fallback, powerFallback) => ({ model, fixed: { type }, fallback, powerFallback })

const LCD_PINS = { v0: ['vo', 'v0', 'vee', 'contrast'], e: ['e', 'en'], bla: ['a', 'led+', 'bl+', 'anode'], blk: ['k', 'led-', 'bl-', 'cathode'], vss: ['vss', 'gnd'], vdd: ['vdd', 'vcc'] }
export const TFT_PINS = { dc: ['dc', 'a0', 'rs'], mosi: ['mosi', 'sda', 'sdi', 'din'], sck: ['sck', 'scl', 'clk', 'sclk'], rst: ['rst', 'res', 'reset'], bl: ['bl', 'blk', 'led', 'bla'], vcc: ['vcc', 'vdd', 'vci'], gnd: ['gnd', 'vss'] }
export const lcd = (lines, cols) => ({ model: 'lcd_char', fixed: { lines, cols }, aliases: LCD_PINS, needs: ['rs', 'e', 'vss', 'vdd'] })
export const tft = (driver, size) => ({ model: 'tft', fixed: { driver, size }, hasSize: true, aliases: TFT_PINS, needs: ['cs', 'dc', 'mosi', 'sck', 'vcc', 'gnd'] })
export const bus = model => ({ model, aliases: { vcc: ['vcc', 'vdd', 'v+', 'vs'], gnd: ['gnd', 'vss'] } })

export const KITSIM = {
  PushButton: { model: 'button' }, Transformer: { model: 'coupled_inductors' }, LogicGate: { model: 'gate' }, CurrentSource: { model: 'isource', isWave: true },
  VoltageSource: { model: 'vsource', isWave: true }, LDR: { model: 'photoresistor' }, Rheostat: passive('variable_resistor', 'r'), VoltageRef: { model: 'voltage_reference', fallback: 'TL431' },
  SCR: { model: 'thyristor', fallback: 'BT151' }, TristateBuf: { model: 'tristate' }, AnalogSensor: { model: 'sensor_analog' }, SwitchSensor: { model: 'sensor_switch' },
  Resistor: passive('resistor', 'r'), Capacitor: passive('capacitor', 'c'), Inductor: passive('inductor', 'l'), Crystal: passive('crystal', 'freq'), Fuse: passive('fuse', 'rating'),
  Potentiometer: passive('potentiometer', 'r'), Thermistor: passive('thermistor', 'r25'), Clock: passive('clock', 'freq'),
  Battery: { model: 'battery', isBattery: true }, LinearRegulator: { model: 'linear_regulator', isRegulator: true }, PowerRail: { isSupply: true }, Ground: { isGround: true },
  Diode: { model: 'diode', fallback: '1N4148' }, LED: { model: 'led' }, BJT: typed('bjt', 0, '2N3904'), MOSFET: typed('mosfet', 0, '2N7000', 'IRF3205'), JFET: typed('jfet', 0, '2N5457'),
  Relay: { model: 'relay', isRelay: true }, Buzzer: { model: 'buzzer', isBuzzer: true },
  OpAmp: { model: 'opamp', fallback: 'LM358' }, Comparator: { model: 'comparator', fallback: 'LM393' }, Timer555: { model: 'timer555', fallback: 'NE555' }
}
for (const [name, model] of Object.entries({
  BridgeRectifier: 'bridge_rectifier', CCCS: 'cccs', CCVS: 'ccvs', VCCS: 'vccs', VCVS: 'vcvs', Darlington: 'darlington', DCMotor: 'dc_motor', DIAC: 'diac',
  DigitalTransistor: 'digital_transistor', IGBT: 'igbt', InAmp: 'inamp', Inverter: 'inverter', Optocoupler: 'optocoupler', Photodiode: 'photodiode', RGB_LED: 'rgb_led',
  RotaryEncoder: 'rotary_encoder', SampleHold: 'sample_hold', SolarCell: 'solar_cell', Solenoid: 'solenoid', SSR: 'ssr', StepperMotor: 'stepper_motor', SwitchSPDT: 'switch_spdt',
  SwitchSPST: 'switch_spst', ThermalFuse: 'thermal_fuse', TLP250: 'tlp250', TRIAC: 'triac', TunnelDiode: 'tunnel_diode', UJT: 'ujt', Varistor: 'varistor', VCO: 'vco', Servo: 'servo', Ultrasonic: 'ultrasonic', EEPROM: 'memory', RTC: 'rtc', I2CSensor: 'sensor_i2c'
})) KITSIM[name] = { model }

const SEGMENT_PORTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp']
const digitsRule = count => ({ model: 'seven_segment', units: Array.from({ length: count }, (_, digit) => ({ ...Object.fromEntries(SEGMENT_PORTS.map((port, index) => [port, String(index + 1)])), com: String(SEGMENT_PORTS.length + 1 + digit) })) })
export const MAX_DIGITS = 8
for (let count = 2; count <= MAX_DIGITS; count++) KITSIM[`SevenSegment${count}`] = digitsRule(count)
const TILE = 8
export const MATRIX_SIZES = [[16, 8], [24, 8], [32, 8], [64, 8], [80, 8], [16, 16], [32, 16], [64, 16], [32, 32], [64, 32], [80, 40]]
const MATRIX = /^kitsim:LEDMatrix(\d+)x(\d+)$/
function matrixRule(columns, rows) {
  const ports = (letter, first) => Array.from({ length: TILE }, (_, index) => [`${letter}${index + 1}`, String(first + index + 1)])
  const units = Array.from({ length: rows / TILE }, (_, down) => Array.from({ length: columns / TILE }, (_, across) => Object.fromEntries([...ports('r', down * TILE), ...ports('c', rows + across * TILE)])))
  return { model: 'led_matrix', units: units.flat() }
}
for (const [columns, rows] of MATRIX_SIZES) KITSIM[`LEDMatrix${columns}x${rows}`] = matrixRule(columns, rows)
export const tilesAcross = ({ part }) => Number(MATRIX.exec(part)?.[1] || Infinity) / TILE
const glcd = controller => ({ model: 'glcd', fixed: { controller }, aliases: LCD_PINS, needs: ['rs', 'e', 'vss', 'vdd'] })
Object.assign(KITSIM, {
  LCD1602: lcd(1, 0), LCD2004: lcd(2, 1), GLCD12864: glcd(0), GLCD12864_ST7920: glcd(1), TFT_ILI9341: tft(0, 5), TFT_ST7735: tft(1, 1), TFT_ST7789: tft(2, 4),
  TFT28_Phone: { model: 'tft_phone28' }, HUB75: { model: 'hub75' }, DotMatrix: { model: 'dot_matrix' }, LEDMatrix8x8: { model: 'led_matrix' }, SevenSegment: { model: 'seven_segment' },
  BSource: { model: 'bsource', isFormula: true }
})
for (const [type, name] of ['And', 'Nand', 'Or', 'Nor', 'Xor', 'Xnor'].entries()) KITSIM[`${name}Gate`] = { model: 'gate', fixed: { type } }
KITSIM.Buffer = { model: 'inverter', fixed: { type: 1 } }
for (const [name, model] of Object.entries({
  DFlipFlop: 'dff', JKFlipFlop: 'jkff', TFlipFlop: 'tff', DLatch: 'dlatch', Counter4: 'counter', ShiftRegister4: 'shift_register', Mux4: 'mux', Decoder2to4: 'decoder', Encoder4to2: 'encoder',
  ALU4: 'alu', ADC4: 'adc', DAC4: 'dac', AnalogSwitch: 'analog_switch', PWMAverage: 'pwm_average', Sziklai: 'sziklai'
})) KITSIM[name] = { model }
for (const number of ['00', '02', '04', '08', '32', '74', '86', '138', '161', '595']) KITSIM[`74HC${number}`] = { model: `ic74${number}`, byNumber: true }
for (const number of ['4001', '4011', '4013', '4069', '4070']) KITSIM[`CD${number}`] = { model: `ic${number}`, byNumber: true }

export const BASIC = {
  R: KITSIM.Resistor, C: KITSIM.Capacitor, L: KITSIM.Inductor, D: KITSIM.Diode, LED: KITSIM.LED, SW: KITSIM.PushButton, XTAL: KITSIM.Crystal, OPAMP: KITSIM.OpAmp, REG: KITSIM.LinearRegulator,
  NPN: KITSIM.BJT, PNP: typed('bjt', 1, '2N3906'), NMOS: KITSIM.MOSFET, PMOS: typed('mosfet', 1, 'BSS84', 'IRF9540N'), GND: KITSIM.Ground, VCC: KITSIM.PowerRail
}

const KICAD = [
  [/^power:(gnd|vss|earth|chassis)/i, KITSIM.Ground], [/^power:pwr_flag$/i, { isMark: true }], [/^power:/i, KITSIM.PowerRail],
  [/^device:r_potentiometer/i, KITSIM.Potentiometer], [/^device:r_variable/i, KITSIM.Rheostat], [/^device:r_photo/i, KITSIM.LDR],
  [/^device:r(_small|_us|_small_us)?$/i, KITSIM.Resistor], [/^device:c(_small|_polarized\w*|p\w*)?$/i, KITSIM.Capacitor], [/^device:l(_small|_core_\w+|_iron|_ferrite)?$/i, KITSIM.Inductor],
  [/^device:(led|led_small)$/i, KITSIM.LED], [/^device:d_schottky/i, { model: 'diode', fallback: '1N5819' }], [/^device:d_zener/i, { model: 'diode', isZener: true }], [/^device:d_tvs/i, { model: 'varistor', isTvs: true, numbers: { p: '1', n: '2' } }],
  [/^device:d(_small)?$/i, KITSIM.Diode], [/^device:battery/i, KITSIM.Battery], [/^device:crystal(_small)?$/i, KITSIM.Crystal], [/^device:(fuse|polyfuse)/i, KITSIM.Fuse],
  [/^device:thermistor(_ntc)?$/i, KITSIM.Thermistor], [/^device:q_npn_darlington/i, KITSIM.Darlington], [/^device:q_npn/i, KITSIM.BJT], [/^device:q_pnp(?!_darl)/i, BASIC.PNP],
  [/^device:q_nmos/i, KITSIM.MOSFET], [/^device:q_pmos/i, BASIC.PMOS], [/^switch:sw_push$/i, KITSIM.PushButton], [/^switch:sw_spst$/i, KITSIM.SwitchSPST],
  [/^switch:sw_spdt$/i, { model: 'switch_spdt', numbers: { c: '2', a: '1', b: '3' } }], [/^isolator:(pc817|ltv-?817)/i, { model: 'optocoupler', numbers: { a: '1', k: '2', e: '3', c: '4' } }],
  [/^diode_bridge:/i, { model: 'bridge_rectifier', unnamed: ['ac1', 'ac2'] }], [/^relay:/i, { model: 'relay', isRelay: true, numbers: { c1: 'A1', c2: 'A2', com: '11', nc: '12', no: '14' } }],
  [/^simulation_spice:(vdc|vsin|vpulse)$/i, KITSIM.VoltageSource], [/^simulation_spice:(idc|isin|ipulse)$/i, KITSIM.CurrentSource],
  [/^diode:1n(4\d{3}|9\d{2}|58\d{2}|54\d{2})/i, KITSIM.Diode], [/^timer:\w*555/i, KITSIM.Timer555], [/^regulator_linear:/i, KITSIM.LinearRegulator],
  [/^transistor_fet:(ao34[01][0-9]a?|2n7000|2n7002|bss138|irlz?44n|irf540n|irf3205)/i, KITSIM.MOSFET], [/^transistor_bjt:(2n3904|2n2222a?|bc54\d|bd139|mmbt3904)/i, KITSIM.BJT],
  [/^transistor_bjt:(2n3906|2n2907a?|bc55\d|bd140|mmbt3906)/i, BASIC.PNP]
]
const P_CHANNEL = /^transistor_fet:ao34(01|07|15)/i
const LOGIC = /(?:^|[^\d])(?:74[a-z]*|(?:cd|hef|hcf|mc1)?(?=40\d\d))(\d{2,4})/i


function logicRule(name, models) {
  const found = LOGIC.exec(name)
  const model = found && [`ic74${found[1].padStart(2, '0')}`, `ic${found[1]}`].find(id => models[id])
  return model ? { model, byNumber: true } : null
}

export function ruleOf(partId, models) {
  const text = String(partId ?? '')
  const at = text.indexOf(':')
  const [library, name] = [text.slice(0, at), text.slice(at + 1)]
  if (library === 'kitsim' && KITSIM[name]) return KITSIM[name]
  if (library === 'basic' && BASIC[name]) return BASIC[name]
  if (isChip(name.split(':').at(-1))) return chipRule(name.split(':').at(-1), models)
  if (library === 'kicad' || library === 'custom') {
    if (P_CHANNEL.test(name)) return BASIC.PMOS
    const known = library === 'kicad' && KICAD.find(([pattern]) => pattern.test(name))?.[1]
    if (known) return known
    const logic = logicRule(name.split(':').at(-1), models)
    if (logic) return logic
  }
  return null
}

export function findPreset(presets, model, value, type) {
  const wanted = presetKey(value)
  if (wanted.length < 3) return null
  const fits = presets.filter(preset => preset.model === model && (type === undefined || Number(preset.params.type ?? 0) === type))
  const keyed = fits.map(preset => ({ preset, key: presetKey(preset.name), word: presetKey(preset.name.split(' ')[0]) }))
  return (keyed.find(({ key }) => key === wanted)
    || keyed.find(({ key }) => key.startsWith(wanted) || wanted.startsWith(key) || key.endsWith(wanted))
    || keyed.find(({ word }) => word.length >= 4 && wanted.includes(word)))?.preset || null
}

export function pinMap(rule, model, pins) {
  const names = pins.map(pin => plain(pin.name))
  const isUnnamed = pins.length === 2 && pins.every(pin => !pin.name || pin.name === '~' || String(pin.name) === String(pin.num))
  const map = {}
  for (const [index, port] of model.ports.entries()) {
    if (rule.numbers?.[port]) {
      map[port] = pins.filter(pin => String(pin.num) === rule.numbers[port])
      continue
    }
    if (rule.unnamed?.includes(port)) {
      map[port] = pins.filter((pin, at) => !names[at]).slice(rule.unnamed.indexOf(port)).slice(0, 1)
      continue
    }
    if (rule.byNumber) {
      map[port] = pins.filter(pin => String(pin.num) === String(index + 1))
      continue
    }
    if (isUnnamed && SINGLE_WIRE.has(port)) {
      map[port] = pins.filter(pin => Number(pin.num) === index + 1)
      continue
    }
    const wanted = [...(rule.aliases?.[port] || []), ...(PIN_NAMES[port] || [])]
    const found = [port, ...wanted].find(name => names.includes(plain(name)))
    map[port] = found === undefined ? [] : pins.filter((pin, at) => names[at] === plain(found))
  }
  return map
}

const TVS_MARGIN = 1.28
const LITHIUM_VOLTS = 3.7
const LITHIUM = /li-?(?:po|ion)|mah|18650/i
const PLAIN_NUMBER = /^\d+(?:\.\d+)?$/
const POWER_CASE = /TO-?(?:220|247|252|263|264|3P)|DPAK/i
const COLORS = /red|green|blue|yellow|white|\bir\b|\buv\b/i
const QUIET = new Set(['button', 'switch_spst', 'switch_spdt'])
const OUTPUT_CODE = /^(?:me62\d\dc|xc6206p|ht7[35]|ld1117\w?|ams1117-?|ap2112k?-?|rt9013-?|sp6205-?)(\d)\.?(\d)/i

const readParam = (rule, value) => {
  const number = parseValue(value)
  if (number === null) return null
  if (number < 0) return { error: `"${value}" is below 0` }
  if (number === 0) return ['resistor', 'inductor'].includes(rule.model) ? { model: 'resistor', params: { r: 1e-3 } } : { error: `"${value}" is 0` }
  return { params: { [rule.main]: number } }
}

function regulatorVolts(name) {
  const code = OUTPUT_CODE.exec(name)
  return code ? Number(`${code[1]}.${code[2]}`) : voltageOf(name)
}

export function paramsOf(rule, part, symbolName, presets) {
  const value = String(part.value ?? '').trim()
  const isBlank = !value || value === symbolName
  const name = value || symbolName
  const fixed = rule.fixed || {}
  const fromPreset = (preset, notes = []) => ({ params: { ...preset.params, ...fixed }, notes })
  const needs = wanted => ({ error: isBlank ? `needs a value, like ${wanted}` : `cannot read "${value}", write it like ${wanted}` })
  const preset = rule.isBattery && voltageOf(name) !== null ? null : findPreset(presets, rule.model, name, fixed.type)

  if (rule.isFormula) {
    const formula = readFormula(isBlank ? '' : value)
    return formula.error ? formula : { params: {}, formula }
  }
  if (rule.isWave) {
    const wave = parseWave(value)
    if (wave) return { params: wave }
    return preset ? fromPreset(preset) : needs('5 or sin(0 5 1k)')
  }
  if (rule.main) return (isBlank ? null : readParam(rule, rule.model === 'thermistor' ? value.replace(/^\D+/, '') : value)) || (preset ? fromPreset(preset) : needs('10k or 100n'))
  if (rule.isZener) {
    if (preset) return fromPreset(preset)
    const volts = voltageOf(name) ?? parseValue(name)
    return volts > 0 ? { params: { bv: volts } } : needs('5.1V')
  }
  if (rule.model === 'led') {
    const color = COLORS.exec(name)?.[0].toLowerCase()
    return fromPreset(preset || presets.find(item => item.model === 'led' && item.name.toLowerCase().split(' ').includes(color || 'red')))
  }
  if (rule.isTvs) {
    const volts = parseValue(/\d+(?:\.\d+)?/.exec(name)?.[0])
    return volts > 0 ? { params: { vn: volts * TVS_MARGIN }, notes: [`${name}, general model that clamps over ${volts} V`] } : needs('SMF5.0A')
  }
  if (preset) return fromPreset(preset)
  if (rule.isRelay) {
    const volts = voltageOf(name)
    const stand = volts && presets.find(item => item.model === 'relay' && item.name.startsWith(`${volts}V`))
    if (stand) return fromPreset(stand, [`${name}, uses ${stand.name}`])
  }
  if (rule.isBuzzer) {
    const volts = voltageOf(name)
    return { params: volts ? { vrated: volts } : {}, notes: [`${name}, general model for ${volts || 5} V`] }
  }
  if (rule.isRegulator) {
    const vout = regulatorVolts(name)
    return vout > 0 ? { params: { vout, vdrop: 1 }, notes: [`${name}, general model with ${vout} V out`] } : { unknown: `output voltage of ${name} is not known` }
  }
  if (rule.isBattery) {
    const volts = voltageOf(name) ?? (PLAIN_NUMBER.test(name) ? Number(name) : null)
    if (volts > 0) return { model: 'vsource', params: { wave: 0, dc: volts } }
    return LITHIUM.test(name) ? { model: 'vsource', params: { wave: 0, dc: LITHIUM_VOLTS }, notes: [`${name}, taken as ${LITHIUM_VOLTS} V`] } : needs('3.7V')
  }
  if (rule.fallback) {
    const isPower = rule.powerFallback && POWER_CASE.test(part.footprint || '')
    const stand = presets.find(item => item.model === rule.model && item.name === (isPower ? rule.powerFallback : rule.fallback))
    return fromPreset(stand, [`${name}, uses ${stand.name}`])
  }
  return { params: fixed, notes: isBlank || QUIET.has(rule.model) ? [] : [`${name}, general model`] }
}
