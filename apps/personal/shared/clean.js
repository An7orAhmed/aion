import { KINDS, PROFILE } from './fields.js'

const LONG = 20000
const SHORT = 300
const MOST = 60
const MONTH = /^\d{4}(-(0[1-9]|1[0-2]))?$/
const DATE = /^\d{4}-\d{2}-\d{2}$/

const short = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, SHORT)
const listOf = (value, mark) => [...new Set((Array.isArray(value) ? value : String(value ?? '').split(mark)).map(short).filter(Boolean))].slice(0, MOST)
const isDay = text => DATE.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

const READERS = {
  text: short,
  folder: short,
  pick: short,
  long: value => String(value ?? '').replace(/\r\n?/g, '\n').trim().slice(0, LONG),
  tags: value => listOf(value, /[,\n]/),
  lines: value => listOf(value, /\n/),
  picks: value => listOf(value, /,/),
  level: value => Math.min(5, Math.max(1, Math.round(Number(value)) || 3)),
  choice: (value, { options }) => {
    const picked = short(value) || options[0]
    if (!options.includes(picked)) throw new Error(`is one of ${options.join(', ')}`)
    return picked
  },
  link: value => {
    const text = short(value)
    if (!text) return ''
    const full = /^[a-z][a-z\d+.-]*:(?!\d)/i.test(text) ? text : `https://${text}`
    if (!/^https?:\/\//i.test(full) || !URL.canParse(full)) throw new Error('is a web address like https://example.com')
    return new URL(full).href
  },
  month: value => {
    const text = short(value)
    if (text && !MONTH.test(text)) throw new Error('looks like 2024-03 or 2024')
    return text
  },
  date: value => {
    const text = short(value)
    if (text && !isDay(text)) throw new Error('looks like 2026-01-31')
    return text
  }
}

export const fieldsOf = kind => kind === 'profile' ? PROFILE : Object.hasOwn(KINDS, kind) ? KINDS[kind].fields : null

export function clean(kind, input, before = {}) {
  const fields = fieldsOf(kind)
  if (!fields) throw new Error(`"kind" is one of profile, ${Object.keys(KINDS).join(', ')}`)
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('"item" is an object')
  const strange = Object.keys(input).find(key => key !== 'id' && !fields.some(field => field.key === key))
  if (strange) throw new Error(`"${strange}" is not in ${kind}. Fields: ${fields.map(({ key }) => key).join(', ')}`)
  const out = {}
  for (const field of fields) {
    const { key, type, label } = field
    try {
      out[key] = READERS[type](Object.hasOwn(input, key) ? input[key] : before[key], field)
    } catch (error) {
      throw new Error(`${label} ${error.message}`)
    }
    if (field.need && !out[key]) throw new Error(`${label} is missing`)
  }
  if (kind === 'sites' && !out.url && !out.source) throw new Error('Address or Source folder is missing')
  if (out.from && out.to && out.to < out.from.slice(0, out.to.length)) throw new Error('To is before From')
  return out
}
