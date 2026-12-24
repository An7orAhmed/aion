import { packageHint, quote } from './bom.js'

const SCALE = { p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, '': 1, k: 1e3, K: 1e3, M: 1e6, G: 1e9 }
const KINDS = {
  R: { word: 'resistor', unit: 'Ω', spec: /(\d+(?:\.\d+)?)\s*([mkKMG]?)[ΩΩ]/, is: /resistor/i, not: /network|array|thermistor|varistor|potentiometer|trimmer/i },
  FB: { word: 'ferrite bead', unit: 'Ω', spec: /(\d+(?:\.\d+)?)\s*([kK]?)[ΩΩ]\s*@/, is: /ferrite/i, not: /array/i },
  C: { word: 'capacitor', unit: 'F', spec: /(\d+(?:\.\d+)?)\s*([pnuµμm])F/, is: /capacitor/i, not: /network|array/i },
  L: { word: 'inductor', unit: 'H', spec: /(\d+(?:\.\d+)?)\s*([nuµμm])H/, is: /inductor/i, not: /array|common mode/i }
}
const COLORS = ['red', 'green', 'blue', 'white', 'yellow', 'orange', 'amber', 'pink', 'purple']
const SIZE = /^(0201|0402|0603|0805|1206|1210|1812|2010|2512)$/
const compact = text => String(text).toUpperCase().replace(/[^A-Z0-9.]/g, '')
const colorsIn = text => COLORS.filter(color => new RegExp(`\\b${color}\\b`, 'i').test(text))

export function kindOf({ ref, footprint }) {
  const prefix = String(ref || '').match(/^[A-Za-z]+/)?.[0].toUpperCase() || ''
  if (prefix === 'LED' || (prefix === 'D' && /(?:^|[_:])LED/i.test(footprint || ''))) return 'LED'
  return KINDS[prefix] ? prefix : ''
}

function parseAmount(token, kind) {
  const infix = token.match(/^(\d+)([pnuµμmkKMGR])(\d+)$/)
  const text = infix ? `${infix[1]}.${infix[3]}${infix[2]}` : token
  const found = text.match(/^(\d+(?:\.\d+)?)([pnuµμmkKMG]?)(ohms?|[ΩΩRFH])?$/i)
  if (!found) return null
  const [, digits, prefix, unit = ''] = found
  const expected = kind === 'C' ? /^F?$/i : kind === 'L' ? /^H?$/i : /^(ohms?|[ΩΩR])?$/i
  if (!expected.test(unit) || SCALE[prefix] === undefined || ((kind === 'C' || kind === 'L') && !prefix)) return null
  return Number(digits) * SCALE[prefix]
}

export function parseValue(value, kind) {
  const [first = '', ...rest] = String(value || '').trim().replace(/(\d)\s+([pnuµμmkMG]?(?:F|H|Ω|ohms?))\b/i, '$1$2').split(/[\s,/]+/).filter(Boolean)
  const amount = parseAmount(first, kind)
  if (amount === null) return null
  const wanted = { amount, volts: 0, tolerance: 0, dielectric: '', size: '', known: true }
  for (const token of rest) {
    if (/^\d+(\.\d+)?V$/i.test(token)) wanted.volts = parseFloat(token)
    else if (/^±?\d+(\.\d+)?%$/.test(token)) wanted.tolerance = parseFloat(token.replace('±', ''))
    else if (/^(X[57][RST]|C0G|NP0|NPO)$/i.test(token)) wanted.dielectric = token.toUpperCase().replace(/NP[0O]/, 'C0G')
    else if (SIZE.test(token)) wanted.size = token
    else wanted.known = false
  }
  return wanted
}

const amountText = (amount, unit) => {
  const [prefix, scale] = [['p', 1e-12], ['n', 1e-9], ['u', 1e-6], ['m', 1e-3], ['', 1], ['k', 1e3], ['M', 1e6]].findLast(([, size]) => amount >= size * 0.9999999) || ['', 1]
  return `${Number((amount / scale).toPrecision(6))}${prefix}${unit}`
}

export function searchText(group) {
  const kind = kindOf({ ref: group.refs[0], footprint: group.footprint })
  const hint = packageHint(group.footprint)
  const value = group.value.trim()
  if (kind === 'LED') return [value, /led/i.test(value) ? '' : 'LED', hint].filter(Boolean).join(' ')
  const wanted = kind && parseValue(value, kind)
  if (!wanted) return isPartNumber(value) ? value : [value, hint].filter(Boolean).join(' ')
  const extras = value.split(/[\s,/]+/).slice(1).filter(token => !SIZE.test(token) && !/^(ohms?|[pnuµμmkM]?[FHΩ])$/i.test(token))
  return [amountText(wanted.amount, KINDS[kind].unit), ...extras, KINDS[kind].word, wanted.size || hint].filter(Boolean).join(' ')
}

export const isPartNumber = text => /^\S{4,}$/.test(text) && /[A-Za-z]/.test(text) && /\d/.test(text)
  && !/^\d+(\.\d+)?[pnuµμmkKMGR]?\d{0,2}(F|H|V|W|A|Ω|R|Hz|ohms?)?$/i.test(text) && !/^[A-Za-z]+_\d+x\d+$/.test(text)

function packageOf(text) {
  const [, name, body] = String(text || '').toUpperCase().match(/^([^(,_]+)(?:\(([^)]*)\))?/) || ['', '', '']
  const base = name.trim().replace(/-150MIL$/, '').replace(/^SOP-/, 'SOIC-').replace(/^SOT-25(-5)?$/, 'SOT-23-5').replace(/^SOT-26(-6)?$/, 'SOT-23-6').replace(/^SOT-23-3L?$/, 'SOT-23').replace(/^SOT-223-[34]L?$/, 'SOT-223').replace(/^TO-220-3L?$/, 'TO-220')
  return { base, body: /^\d+(\.\d+)?X\d+(\.\d+)?$/.test(body || '') ? body : '' }
}

function packageFits(footprint, offerPackage, size = '') {
  const hint = packageHint(footprint) || size
  if (!hint) return null
  if (size && hint !== size) return false
  const offered = packageOf(offerPackage)
  if (offered.base !== hint) return false
  const body = String(footprint || '').match(/_(\d+(?:\.\d+)?x\d+(?:\.\d+)?)(?:mm)?(?=_|$)/i)?.[1].toUpperCase()
  return !(SIZE.test(hint) ? '' : body && offered.body && body !== offered.body)
}

function modelFits(value, model) {
  const [wanted, offered] = [compact(value), compact(model)]
  if (offered === wanted) return 'exact'
  if (!offered.startsWith(wanted)) return ''
  return /^(\d|\.|ADJ)/.test(offered.slice(wanted.length)) ? '' : 'variant'
}

export function matchesPart(group, offer) {
  const kind = kindOf({ ref: group.refs[0], footprint: group.footprint })
  const { model, desc } = offer
  if (kind === 'LED') {
    const [color, ...others] = colorsIn(group.value)
    const offered = colorsIn(desc)
    if (color && !others.length) return /\bLED\b|light emitting/i.test(desc) && offered.length === 1 && offered[0] === color && packageFits(group.footprint, offer.package) === true
  }
  const wanted = KINDS[kind] && parseValue(group.value, kind)
  if (wanted) {
    const { spec, is, not } = KINDS[kind]
    const found = desc.match(spec)
    if (!wanted.known || !found || !is.test(desc) || not.test(desc)) return false
    const amount = Number(found[1]) * SCALE[found[2]]
    if (Math.abs(amount - wanted.amount) > wanted.amount * 1e-6) return false
    if (packageFits(group.footprint, offer.package, wanted.size) !== true) return false
    if (wanted.volts && !(Number(desc.match(/(\d+(?:\.\d+)?)V\b/)?.[1]) * (/\dkV\b/.test(desc) ? 1000 : 1) >= wanted.volts)) return false
    if (wanted.tolerance && !(Number(desc.match(/±(\d+(?:\.\d+)?)%/)?.[1]) <= wanted.tolerance)) return false
    return !wanted.dielectric || desc.toUpperCase().replace(/NP[0O]/, 'C0G').includes(wanted.dielectric)
  }
  if (!isPartNumber(group.value.trim())) return false
  const fit = modelFits(group.value, model)
  const packed = packageFits(group.footprint, offer.package)
  return fit === 'exact' ? packed !== false : fit === 'variant' && packed === true
}

export function cheapest(offers, needed) {
  return offers.map(offer => ({ offer, deal: quote(offer, needed) }))
    .filter(({ deal }) => deal.total !== null && deal.enough)
    .sort((a, b) => a.deal.total - b.deal.total || a.deal.unit - b.deal.unit || b.offer.stock - a.offer.stock)[0]?.offer || null
}
