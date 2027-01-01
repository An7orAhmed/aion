const PRINTABLE = { low: 32, high: 126 }
const DEGREE = 0xdf
const LCD_LINES = [1, 2, 4]
const LCD_COLUMNS = [16, 20]
const TILE = 8
const LIGHT_OUTPUTS = new Set(['glow', 'light', 'on'])

const charOf = code => code === DEGREE ? '°' : code >= PRINTABLE.low && code <= PRINTABLE.high ? String.fromCharCode(code) : ' '
const paramOf = (model, params, name) => Number(params[name] ?? model.params.find(param => param.name === name)?.default ?? 0)

export function layoutOf(layout, instances, models) {
  const byName = new Map(instances.map(instance => [instance.name, instance]))
  let column = 1 + layout.names.length
  let native = 0
  return layout.devices.map((device, index) => {
    const { model, params } = byName.get(device.name)
    const outputs = Object.fromEntries(device.outputs.map((name, at) => [name, column + device.ports.length + at]))
    const found = { index, name: device.name, model, params, outputs, native: { from: native, count: device.native } }
    column += device.ports.length + device.outputs.length
    native += device.native
    return { ...found, entry: models[model] }
  })
}

export function textOf({ model, entry, params, native }, values) {
  if (!native.count) return null
  const cells = values.subarray(native.from, native.from + native.count)
  const columns = model === 'lcd_char' ? LCD_COLUMNS[paramOf(entry, params, 'cols')] : model === 'dot_matrix' ? TILE * (paramOf(entry, params, 'cols') + 1) : 0
  if (!columns) return null
  const draw = model === 'lcd_char' ? value => charOf(Math.round(value)) : value => value > 0 ? '#' : '.'
  return Array.from({ length: cells.length / columns }, (_, row) => Array.from(cells.subarray(row * columns, (row + 1) * columns), draw).join(''))
}

export const isPowered = ({ model, outputs }, row) => model !== 'lcd_char' || row[outputs.on] > 0.5

export function unpackScreens(packed) {
  const screens = []
  for (let at = 0; at + 3 <= packed.length;) {
    const [index, width, height] = packed.subarray(at, at + 3)
    at += 3
    screens.push({ index, width, height, pixels: packed.subarray(at, at + width * height) })
    at += width * height
  }
  return screens
}

export const isScreen = ({ model }) => ['lcd_char', 'dot_matrix', 'glcd', 'tft', 'tft_phone28', 'hub75', 'seven_segment', 'led_matrix'].includes(model)
export const lcdSize = ({ entry, params }) => [LCD_LINES[paramOf(entry, params, 'lines')], LCD_COLUMNS[paramOf(entry, params, 'cols')]]
export const colorOf = ({ entry, params }) => entry.params.find(({ name }) => name === 'color')?.attrs.kit_options?.split('|')[paramOf(entry, params, 'color')] || 'red'
export const isLight = name => LIGHT_OUTPUTS.has(name) || name.startsWith('glow')
