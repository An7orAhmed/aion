import { KITSIM, paramsOf, pinMap, typed } from './models.js'
import { autoRule } from './guess.js'
import { FIRMWARE_FILE } from './firmware.js'
import { chipPins, isNeeded } from './mcu.js'

export const LEFT_OUT = 'none'
export const WIRE = 'wire'
const WIRE_OHMS = 1e-3
const MAX_TEXT = 120
const MAX_PATH = 400
const NOT_FITTED = /\b(dnp|dnf)\b|^(nc|n\.c\.)$/i
const OTHER_TYPES = { bjt: '2N3906', mosfet: 'BSS84', jfet: 'J175' }

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
export const isSimulated = model => model.name !== 'ground' && model.name !== 'power'

export function simProblem(sim, models, pins) {
  if (sim === undefined) return ''
  if (!isRecord(sim)) return 'its simulation settings cannot be read'
  const { model, value, firmware, params = {}, pins: picked = {} } = sim
  if (firmware !== undefined && (typeof firmware !== 'string' || firmware.length > MAX_PATH || !FIRMWARE_FILE.test(firmware))) return 'its firmware must be a .hex, .elf or .bin file'
  if (value !== undefined && (typeof value !== 'string' || value.length > MAX_TEXT)) return 'its simulation value cannot be read'
  if (!isRecord(params) || !isRecord(picked)) return 'its simulation settings cannot be read'
  if (model === undefined || model === LEFT_OUT || model === WIRE) return Object.keys(params).length || Object.keys(picked).length ? 'pick a model first' : ''
  if (typeof model !== 'string' || !Object.hasOwn(models, model) || !isSimulated(models[model])) return `no model ${String(model).slice(0, 40)}`
  const known = models[model]
  for (const [name, number] of Object.entries(params)) {
    const param = known.params.find(item => item.name === name && item.kind !== 'table')
    if (!param) return `${model} has no value ${name.slice(0, 40)}`
    if (!Number.isFinite(number)) return `${param.attrs.desc || name} is not a number`
  }
  for (const [port, num] of Object.entries(picked)) {
    if (!known.ports.includes(port)) return `${model} has no pin ${port.slice(0, 40)}`
    if (!pins.some(pin => String(pin.num) === String(num))) return `no pin ${String(num).slice(0, 40)} on this part`
  }
  return ''
}

export function setSim(part, pins, models, sim) {
  const filled = Object.fromEntries(Object.entries(sim || {}).filter(([, value]) => value !== undefined && value !== '' && !(isRecord(value) && !Object.keys(value).length)))
  const problem = simProblem(filled, models, pins)
  if (problem) throw new Error(`${part.ref}: ${problem}`)
  if (Object.keys(filled).length) part.sim = filled
  else delete part.sim
}

function ruleForModel(name, type, auto, models) {
  if (models[name].attrs.kit_category === 'mcu') return auto?.model === name ? auto : { model: name, isMcu: true, fixed: {} }
  if (auto?.model === name && !auto.isBattery && !auto.isFeed && (type === undefined || type === auto.fixed?.type)) return auto
  if (type === 1 && OTHER_TYPES[name]) return typed(name, 1, OTHER_TYPES[name])
  return Object.values(KITSIM).find(rule => rule.model === name && !rule.isBattery) || { model: name }
}

const isUsable = (rule, pins) => rule.units?.every(unit => Object.values(unit).every(num => pins.some(pin => String(pin.num) === num)))

export function resolvePart(part, pins, models, presets) {
  const problem = simProblem(part.sim, models, pins)
  if (problem) return { kind: 'error', text: problem }
  const own = part.sim || {}
  const seen = own.value ? { ...part, value: own.value } : part
  if (own.model === LEFT_OUT || (!own.model && NOT_FITTED.test(seen.value || ''))) return { kind: 'off' }
  const named = part.ref
  if (own.model === WIRE) return { kind: 'model', notes: [], units: pins.slice(1).map((pin, index) => ({ name: index ? `${named} ${index + 1}` : named, model: 'resistor', map: { p: [pins[0]], n: [pin] }, params: { r: WIRE_OHMS } })) }

  const auto = autoRule(seen, pins, models, presets)
  const rule = own.model ? ruleForModel(own.model, own.params?.type, auto, models) : auto
  if (!rule) return { kind: 'unknown' }
  if (!rule.model) return { kind: rule.isGround ? 'ground' : rule.isSupply ? 'supply' : rule.isMcu ? 'mcu' : rule.isOpen ? 'open' : 'mark' }
  if (rule.isMcu) {
    const entry = models[rule.model]
    const map = chipPins(entry, pins)
    for (const [port, num] of Object.entries(own.pins || {})) map[port] = pins.filter(pin => String(pin.num) === String(num))
    return { kind: 'model', isMcu: true, firmware: own.firmware, notes: [], units: [{ name: named, model: rule.model, map, params: { ...rule.fixed, ...own.params }, loose: entry.ports.filter(port => !isNeeded(port)) }] }
  }
  const symbol = String(part.part ?? '').split(':').at(-1)
  const found = rule.isFeed ? { params: { wave: 0, dc: rule.volts }, notes: [`gives ${rule.volts} V`] } : paramsOf(rule, seen, symbol, presets)
  const hasOwnParams = Object.keys(own.params || {}).length > 0
  if (!hasOwnParams && found.unknown) return { kind: 'missing', text: found.unknown }
  if (!hasOwnParams && found.error) return { kind: 'error', text: found.error }
  const model = own.model && own.model !== rule.model ? own.model : found.model || rule.model
  const params = { ...found.params, ...own.params }
  const entry = models[model]
  if (!own.pins && isUsable(rule, pins)) {
    const units = rule.units.map((numbers, index) => ({ name: `${named} ${index < 26 ? String.fromCharCode(65 + index) : index + 1}`, model, map: pinMap({ numbers }, entry, pins), params }))
    return { kind: 'model', notes: found.notes || [], units }
  }
  const map = pinMap(rule, entry, pins)
  for (const [port, num] of Object.entries(own.pins || {})) map[port] = pins.filter(pin => String(pin.num) === String(num))
  return { kind: 'model', isFeed: Boolean(rule.isFeed), notes: found.notes || [], units: [{ name: named, model, map, params, ...(model === 'bsource' && { formula: found.formula }), loose: rule.needs ? entry.ports.filter(port => !rule.needs.includes(port)) : [] }] }
}
