import { timeOf } from '../world/spec.js'

export const LAYERS = {
  title: 'text, big words. *word* takes the accent color',
  note: 'text, small line',
  count: 'to, from, unit, text under it',
  chips: 'items [text]',
  list: 'items [text], one after the other',
  bars: 'items [{name, value}], unit',
  line: 'items [numbers], text',
  ring: 'to 0..100, text',
  steps: 'items [text], joined by arrows',
  versus: 'items [left text, right text]',
  code: 'text, typed line by line',
  quote: 'text, by',
  lower: 'text, by: name bar at the bottom',
  picture: 'file, size percent of the width',
  draw: 'path (SVG), drawn as a line',
  mark: 'text, a round badge'
}
export const ENTERS = ['letters', 'words', 'rise', 'pop', 'type', 'fade', 'slide', 'slam', 'none']
export const PLACES = ['top', 'center', 'bottom', 'left', 'right', 'top left', 'top right', 'bottom left', 'bottom right']
export const CUTS = ['cut', 'fade', 'flash', 'whip', 'whip up', 'zoom', 'spin', 'wipe', 'slices', 'glitch', 'iris']
export const LOOKS_FX = ['beat', 'shake', 'leak', 'bars', 'scan', 'grain', 'vignette', 'glitch']
export const BACKS = ['plain', 'gradient', 'grid', 'dots', 'aurora', 'rays', 'waves', 'paper', 'rings']
export const FONTS = ['bold', 'clean', 'narrow', 'tech', 'serif', 'round', 'hand']

const FIELDS = ['show', 'text', 'at', 'time', 'until', 'in', 'size', 'color', 'to', 'from', 'unit', 'items', 'by', 'file', 'path', 'font']
const MOST_ITEMS = 12
const HEX = /^#([\da-f]{3}|[\da-f]{6})$/i
const isText = (value, most) => typeof value === 'string' && value.trim() && value.length <= most
const TEXTS = { title: 90, note: 160, code: 1200, quote: 240, lower: 60, mark: 24 }

export function checkFlat({ layers = [], cut, fx = [], back }, { lines = Infinity, seconds }) {
  const problems = []
  const files = []
  const say = (where, text) => problems.push(`${where}: ${text}`)
  if (cut !== undefined && !CUTS.includes(cut)) say('cut', `"${cut}" is not known. Use ${CUTS.join(', ')}`)
  if (!Array.isArray(fx) || fx.some(name => !LOOKS_FX.includes(name))) say('fx', `is a list of ${LOOKS_FX.join(', ')}`)
  if (back !== undefined && !BACKS.includes(back) && !HEX.test(back)) say('back', `use ${BACKS.join(', ')} or a color`)
  if (!Array.isArray(layers) || layers.length > 16) return { problems: [...problems, 'layers: a list of up to 16'], files }
  layers.forEach((layer, i) => {
    const where = `layer ${i + 1}`
    if (!layer || typeof layer !== 'object') return say(where, 'must be an object')
    const { show, items } = layer
    if (!LAYERS[show]) return say(where, `"show" must be one of ${Object.keys(LAYERS).join(', ')}`)
    for (const key of Object.keys(layer)) if (!FIELDS.includes(key)) say(where, `"${key}" is not known. Use ${FIELDS.join(', ')}`)
    if (TEXTS[show] && !isText(layer.text, TEXTS[show])) say(where, `needs "text" up to ${TEXTS[show]} letters`)
    if (LAYERS[show].includes('items')) {
      const isGood = Array.isArray(items) && items.length && items.length <= (show === 'line' ? 200 : MOST_ITEMS) && items.every(item => show === 'bars' ? isText(item?.name, 40) && Number.isFinite(item.value) : show === 'line' ? Number.isFinite(item) : isText(item, 90))
      if (!isGood) say(where, `needs ${LAYERS[show]}`)
    }
    if (['count', 'ring'].includes(show) && !Number.isFinite(layer.to)) say(where, 'needs "to", a number')
    if (layer.from !== undefined && !Number.isFinite(layer.from)) say(where, '"from" must be a number')
    if (show === 'draw' && !(typeof layer.path === 'string' && /^\s*M[\d\s.,eMLHVCSQTAZmlhvcsqtaz-]+$/.test(layer.path))) say(where, 'needs "path", an SVG path')
    if (show === 'picture') typeof layer.file === 'string' ? files.push({ where, kind: 'picture', file: layer.file }) : say(where, 'needs "file"')
    if (layer.in !== undefined && !ENTERS.includes(layer.in)) say(where, `"in" must be one of ${ENTERS.join(', ')}`)
    if (layer.font !== undefined && !FONTS.includes(layer.font)) say(where, `"font" must be one of ${FONTS.join(', ')}`)
    if (layer.color !== undefined && !HEX.test(layer.color)) say(where, '"color" must be like #ff8800')
    if (layer.size !== undefined && !(layer.size > 0 && layer.size <= 100)) say(where, '"size" must be 0 to 100')
    if (layer.at !== undefined && !PLACES.includes(layer.at) && !(Array.isArray(layer.at) && layer.at.length === 2 && layer.at.every(value => value >= 0 && value <= 100))) say(where, `"at" must be ${PLACES.join(', ')} or [x, y] in percent`)
    for (const key of ['time', 'until']) {
      const value = layer[key]
      if (value === undefined) continue
      if (!(typeof value === 'number' ? value >= 0 : /^(line\d+|\d+(\.\d+)?%|start|end)\s*([+-]\s*\d+(\.\d+)?)?$/.test(value))) say(where, `"${key}" must be seconds, "line2", "50%" or "end-1"`)
      else if (Number(/^line(\d+)/.exec(value)?.[1]) > lines) say(where, `there is no ${value}`)
      else if (key === 'time' && seconds && timeOf(value, { seconds }) >= seconds) say(where, `starts after the scene ends at ${seconds.toFixed(1)} s`)
    }
  })
  return { problems, files }
}
