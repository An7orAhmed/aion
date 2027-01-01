const range = (count, make) => Object.fromEntries(Array.from({ length: count }, (_, index) => make(index)))
const words = text => String(text ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')

const ARDUINO = {
  ...range(8, index => [`pd${index}`, [`d${index}`]]), ...range(6, index => [`pb${index}`, [`d${index + 8}`]]), ...range(6, index => [`pc${index}`, [`a${index}`]])
}
const AN = count => range(count, index => [`rb${index}`, [`an${index}`]])
const ESP8266_PINS = { d0: 16, d1: 5, d2: 4, d3: 0, d4: 2, d5: 14, d6: 12, d7: 13, d8: 15 }
const ALIASES = {
  atmega328p: ARDUINO,
  dspic30f2010: { ...AN(6), re0: ['pwm1l'], re1: ['pwm1h'], re2: ['pwm2l'], re3: ['pwm2h'], re4: ['pwm3l'], re5: ['pwm3h'] },
  dspic30f4013: AN(13),
  esp32: { ...range(40, index => [`io${index}`, [`gpio${index}`, `d${index}`]]), io36: ['gpio36', 'sensorvp', 'vp'], io39: ['gpio39', 'sensorvn', 'vn'], io1: ['gpio1', 'txd0', 'tx0'], io3: ['gpio3', 'rxd0', 'rx0'] },
  esp8266: { ...Object.fromEntries(Object.entries(ESP8266_PINS).map(([port, gpio]) => [port, [`gpio${gpio}`, `io${gpio}`]])), rx: ['rxd', 'gpio3'], tx: ['txd', 'gpio1'], a0: ['adc', 'tout'], en: ['chpd'] }
}
const SUPPLY = { vcc: ['vdd', '5v'], vdd: ['vcc'], v3: ['3v3', '33v', 'vdd', 'vcc', 'vdd33'], vin: ['5v'], gnd: ['vss', 'ep'], vss: ['gnd'], agnd: ['avss', 'vssa'], avss: ['agnd'], avdd: ['avcc'], avcc: ['avdd'], mclr: ['vpp', 'rst'] }
const NEEDED = new Set(['vcc', 'vdd', 'v3', 'gnd', 'vss'])
const TIED = { avcc: 'vcc', agnd: 'gnd', avdd: 'vdd', avss: 'vss' }
const FAMILIES = [[/arduino(uno|nano|promini)/, 'atmega328p'], [/esp32(?![shcp]\d)/, 'esp32'], [/esp8266|esp(07|12)|nodemcu|wemosd1/, 'esp8266']]
const CHIP = /atmega|attiny|pic\d\d|esp32|esp8266|esp-?(?:07|12)|stm32|rp2\d\d\d|arduino_|nodemcu/i

export const isChip = name => CHIP.test(name)

export function chipRule(name, models) {
  const wanted = words(name)
  const chips = Object.values(models).filter(({ attrs }) => attrs.kit_category === 'mcu').flatMap(({ name: model, params }) => {
    const options = params.find(param => param.name === 'chip')?.attrs.kit_options?.split('|') || []
    return [{ model, chip: 0, key: model }, ...options.map((option, chip) => ({ model, chip, key: words(option) }))]
  })
  const exact = chips.filter(({ key }) => wanted.includes(key)).sort((a, b) => b.key.length - a.key.length)[0]
  const family = FAMILIES.find(([pattern]) => pattern.test(wanted))?.[1]
  const isOtherEsp32 = /esp32[shcp]\d/.test(wanted)
  const found = isOtherEsp32 ? null : exact || (family && { model: family, chip: 0 })
  return found ? { model: found.model, isMcu: true, fixed: found.chip ? { chip: found.chip } : {} } : { isMcu: true }
}

const tokensOf = name => String(name ?? '').replace(/~?\{|\}|~/g, '').split(/[/()\s,]+/).map(words).filter(Boolean)

export function chipPins(model, pins) {
  const named = pins.map(pin => ({ pin, tokens: tokensOf(pin.name) }))
  const pick = names => {
    for (const name of names) {
      const found = named.filter(({ tokens }) => tokens.includes(name)).map(({ pin }) => pin)
      if (found.length) return found
    }
    return []
  }
  const map = Object.fromEntries(model.ports.map(port => [port, pick([port, ...(ALIASES[model.name]?.[port] || []), ...(SUPPLY[port] || [])])]))
  for (const [port, main] of Object.entries(TIED)) if (map[port] && !map[port].length) map[port] = map[main]
  return map
}

export const isNeeded = port => NEEDED.has(port)
