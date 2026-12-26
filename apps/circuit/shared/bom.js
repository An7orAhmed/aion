import { isPad } from './pads.js'

const CHIP_SIZE = /(?:^|[_:])(0201|0402|0603|0805|1206|1210|1812|2010|2512)(?=_|$)/
const PACKAGE = /(SOT|SOD|SOIC|TSSOP|SSOP|MSOP|LQFP|TQFP|QFN|DFN|DIP|TO)[-_]?(\d+)/i
const isPowerSymbol = part => !part.footprint && /^(PWR|GND|VCC)/i.test(part.ref)

export function groupParts(parts) {
  const groups = new Map()
  for (const part of parts) {
    const [value, footprint, lcsc] = [part.value || '', part.footprint || '', part.lcsc || '']
    const key = [value, footprint, lcsc].join('\0')
    if (!groups.has(key)) groups.set(key, { ids: [], refs: [], value, footprint, lcsc })
    const group = groups.get(key)
    group.ids.push(part.id)
    group.refs.push(part.ref)
  }
  return [...groups.values()]
}

export const bomGroups = parts => groupParts(parts.filter(part => !isPowerSymbol(part) && !isPad(part)))
  .sort((a, b) => a.refs[0].localeCompare(b.refs[0], undefined, { numeric: true }))

export function packageHint(footprint) {
  const name = String(footprint || '').split(':').pop()
  const size = name.match(CHIP_SIZE)
  if (size) return size[1]
  const found = name.match(PACKAGE)
  if (!found) return ''
  const pins = /SOT[-_]?23[-_]([568])(?!\d)/i.exec(name)
  return `${found[1].toUpperCase()}-${found[2]}${pins ? `-${pins[1]}` : ''}`
}

export function quote(offer, needed) {
  const step = offer.step || 1
  const order = Math.ceil(Math.max(needed, offer.min || 1) / step) * step
  const tier = offer.prices.findLast(price => price.qty <= order) || offer.prices[0]
  const unit = tier ? tier.price : null
  return { order, unit, total: unit === null ? null : unit * order, enough: offer.stock >= order }
}

export function setPartDetails(part, details) {
  const changed = ['value', 'footprint'].some(key => details[key] !== undefined && details[key] !== part[key])
  Object.assign(part, details)
  if (changed && part.lcsc && details.lcsc === undefined) part.lcsc = ''
}
