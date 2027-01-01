import { chipRule, isChip } from './mcu.js'
import { BASIC, KITSIM, findPreset, plain, ruleOf } from './models.js'

const MARK = /\b(mounting ?)?hole\b|heat ?sink|test ?(pad|point)|fiducial|\blogo\b|antenna/i
const USB_VOLTS = 5
const CONNECTOR = /^(J|P|CN|CON|X)\d/i
const PNP = /\bpnp\b|^(ss?8550|s9012|s9015|a1015|a733|bc327|bc807|tip32|tip42|tip127)/i
const P_CHANNEL = /\bp-?(mos|ch|fet)|^(irf9|irf4905|ao3401|ao3407|ao3415|si2301|dmg2305|fdn340|ao4407)/i
const SWITCHER_PINS = new Set(['sw', 'lx', 'l', 'fb', 'bst', 'boot'])

const pair = [{ inp: '3', inn: '2', out: '1' }, { inp: '5', inn: '6', out: '7' }]
const amps = (model, units, shared, size) => ({ model: model.model, fallback: model.fallback, units: units.map(unit => ({ ...unit, ...shared })), size })
const dual = model => amps(model, pair, { vcc: '8', vee: '4' }, 8)
const QUAD_OPAMP = amps(KITSIM.OpAmp, [...pair, { inp: '10', inn: '9', out: '8' }, { inp: '12', inn: '13', out: '14' }], { vcc: '4', vee: '11' }, 14)
const QUAD_COMPARATOR = amps(KITSIM.Comparator, [{ inp: '5', inn: '4', out: '2' }, { inp: '7', inn: '6', out: '1' }, { inp: '9', inn: '8', out: '14' }, { inp: '11', inn: '10', out: '13' }], { vcc: '3', vee: '12' }, 14)
const twin = (...units) => ({ model: 'diode', fallback: 'BAT54', units, size: 3 })

const LCD_PINS = { v0: ['vo', 'v0', 'vee', 'contrast'], e: ['e', 'en'], bla: ['a', 'led+', 'bl+', 'anode'], blk: ['k', 'led-', 'bl-', 'cathode'], vss: ['vss', 'gnd'], vdd: ['vdd', 'vcc'] }
const TFT_PINS = { dc: ['dc', 'a0', 'rs'], mosi: ['mosi', 'sda', 'sdi', 'din'], sck: ['sck', 'scl', 'clk', 'sclk'], rst: ['rst', 'res', 'reset'], bl: ['bl', 'blk', 'led', 'bla'], vcc: ['vcc', 'vdd', 'vci'], gnd: ['gnd', 'vss'] }
const lcd = (lines, cols) => ({ model: 'lcd_char', fixed: { lines, cols }, aliases: LCD_PINS, needs: ['rs', 'e', 'vss', 'vdd'] })
const TFT_SIZES = [[128, 128], [128, 160], [80, 160], [135, 240], [240, 240], [240, 320], [320, 480]]
const tft = (driver, size) => ({ model: 'tft', fixed: { driver, size }, hasSize: true, aliases: TFT_PINS, needs: ['cs', 'dc', 'mosi', 'sck', 'vcc', 'gnd'] })
const bus = model => ({ model, aliases: { vcc: ['vcc', 'vdd', 'v+', 'vs'], gnd: ['gnd', 'vss'] } })

const SCREENS = [
  [/(lcd|wc|rc|hd44780|character).*(2004|20x4)/i, lcd(2, 1)], [/(lcd|wc|rc|hd44780|character).*(1604|16x4)/i, lcd(2, 0)], [/\b(lcd|wc|rc)[ -]?\w*?(1602|16x2)|hd44780/i, lcd(1, 0)],
  [/tft ?28|028t105|phone ?28/i, { model: 'tft_phone28', aliases: TFT_PINS, needs: ['cs', 'sck', 'sda', 'vcc', 'gnd'] }],
  [/ili9341/i, tft(0, 5)], [/st7735/i, tft(1, 1)], [/st7789/i, tft(2, 4)], [/ili9488/i, tft(3, 6)],
  [/ds1307|ds3231/i, bus('rtc')], [/\b(at)?24c(02|32|64|256)/i, bus('memory')], [/\blm75/i, bus('sensor_i2c')], [/hc-?sr04/i, KITSIM.Ultrasonic], [/\bservo\b|\bsg90/i, { model: 'servo', aliases: { sig: ['sig', 'pwm', 'signal'], vcc: ['vcc', '+', '5v'], gnd: ['gnd', '-'] } }],
  [/max7219.*(matrix|module|fc-?16)|dot ?matrix/i, { model: 'dot_matrix', needs: ['din', 'cs', 'clk', 'vcc', 'gnd'] }]
]
const SEGMENTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g']

const NAMED = [
  [/lm358|lm2904|tl0[678]2|ne5532|mcp6002|lmv358|rc4558|jrc4558|lm833/i, dual(KITSIM.OpAmp)], [/lm324|lm2902|tl0[678]4|mcp6004|lmv324/i, QUAD_OPAMP],
  [/lm[123]93|lm2903/i, dual(KITSIM.Comparator)], [/lm[123]39|lm2901/i, QUAD_COMPARATOR],
  [/bat54c|bav70/i, twin({ a: '1', c: '3' }, { a: '2', c: '3' })], [/bat54a|baw56/i, twin({ a: '3', c: '1' }, { a: '3', c: '2' })], [/bat54s|bav99/i, twin({ a: '1', c: '3' }, { a: '3', c: '2' })],
  [/\brelay\b/i, KITSIM.Relay], [/\b(buzzer|beeper)\b/i, KITSIM.Buzzer], [/tlp250/i, KITSIM.TLP250], [/\b(ntc|thermistor)\b/i, KITSIM.Thermistor], [/\b(crystal|xtal)\b/i, KITSIM.Crystal],
  [/\b(battery|li-?po|li-?ion|18650)\b/i, KITSIM.Battery], [/\bbridge\b/i, { model: 'bridge_rectifier', unnamed: ['ac1', 'ac2'] }], [/pc817|ltv-?817|el817/i, KITSIM.Optocoupler]
]
const PREFIXES = {
  R: KITSIM.Resistor, C: KITSIM.Capacitor, L: KITSIM.Inductor, F: KITSIM.Fuse, RT: KITSIM.Thermistor, TH: KITSIM.Thermistor, Y: KITSIM.Crystal, BT: KITSIM.Battery, BZ: KITSIM.Buzzer, SW: KITSIM.PushButton
}

function diodeRule(name) {
  if (/\bled\b/i.test(name)) return KITSIM.LED
  if (/zener|bzx|\b1n47/i.test(name)) return { model: 'diode', isZener: true }
  return /schottky|\bss\d\d|\b1n58[12]/i.test(name) ? { model: 'diode', fallback: '1N5819' } : KITSIM.Diode
}

function byPins(part, name, names, presets) {
  const has = (...wanted) => wanted.every(item => names.includes(item))
  const isOpposite = (model, pattern) => pattern.test(name) || pattern.test(part.value) || Boolean(findPreset(presets, model, part.value, 1))
  if (has(...SEGMENTS)) return { model: 'seven_segment', fixed: { type: has('ca') ? 1 : 0 }, aliases: { com: ['com', 'ca', 'cc'] }, needs: ['com'] }
  if (has('b', 'c', 'e')) return isOpposite('bjt', PNP) ? BASIC.PNP : KITSIM.BJT
  if (has('g', 'd', 's')) return isOpposite('mosfet', P_CHANNEL) ? BASIC.PMOS : KITSIM.MOSFET
  if (has('g', 'c', 'e')) return KITSIM.IGBT
  if (names.length === 2 && has('a', 'k')) return diodeRule(name)
  const isRegulator = ['in', 'vin', 'vi'].some(item => names.includes(item)) && ['out', 'vout', 'vo'].some(item => names.includes(item)) && ['gnd', 'vss', 'adj'].some(item => names.includes(item))
  return isRegulator && !names.some(item => SWITCHER_PINS.has(item)) ? KITSIM.LinearRegulator : null
}

function withSize(rule, name) {
  const wanted = /(\d{2,3}) ?[x*] ?(\d{2,3})/i.exec(name)?.slice(1).map(Number).sort((a, b) => a - b)
  const size = TFT_SIZES.findIndex(sides => wanted?.every((side, index) => side === sides[index]))
  return wanted && size >= 0 ? { ...rule, fixed: { ...rule.fixed, size } } : rule
}

export function autoRule(part, pins, models, presets) {
  const known = ruleOf(part.part, models)
  if (known) return known
  const text = value => String(value ?? '').split(':').at(-1).replaceAll('_', ' ')
  const name = `${text(part.part)} ${text(part.value)}`
  const names = pins.map(pin => plain(pin.name))
  if (isChip(text(part.value))) return chipRule(text(part.value), models)
  const screen = SCREENS.find(([pattern, { model, needs = [] }]) => pattern.test(name) && models[model] && (!needs.length || pins.length >= needs.length))?.[1]
  if (screen && !CONNECTOR.test(part.ref)) return screen.hasSize ? withSize(screen, name) : screen
  const isConnector = CONNECTOR.test(part.ref) || /^kicad:Connector/i.test(part.part)
  if (MARK.test(name) || (pins.length < 2 && !/^#?(PWR|GND|VCC)/i.test(part.ref))) return { isMark: true }
  if (isConnector) return names.includes('vbus') && names.includes('gnd') ? { model: 'vsource', isFeed: true, volts: USB_VOLTS, aliases: { p: ['vbus'], n: ['gnd'] } } : { isOpen: true }
  const named = NAMED.find(([pattern, { size }]) => pattern.test(name) && (!size || pins.length === size))?.[1]
  if (named) return named
  const shaped = byPins(part, name, names, presets)
  if (shaped) return shaped
  const prefix = /^[a-z]+/i.exec(part.ref || '')?.[0].toUpperCase()
  return pins.length === 2 && Object.hasOwn(PREFIXES, prefix) ? PREFIXES[prefix] : null
}
