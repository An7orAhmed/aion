import { packFields, readFields, unpackFields } from './fields.js'

const CRC = {
  crc8: [8, 0x07, 0, false, 0],
  'crc8-maxim': [8, 0x31, 0, true, 0],
  'crc16-modbus': [16, 0x8005, 0xFFFF, true, 0],
  'crc16-ccitt': [16, 0x1021, 0xFFFF, false, 0],
  'crc16-xmodem': [16, 0x1021, 0, false, 0],
  'crc16-kermit': [16, 0x1021, 0, true, 0],
  'crc16-arc': [16, 0x8005, 0, true, 0],
  crc32: [32, 0x04C11DB7, 0xFFFFFFFF, true, 0xFFFFFFFF],
  'crc32-c': [32, 0x1EDC6F41, 0xFFFFFFFF, true, 0xFFFFFFFF],
  'crc32-mpeg': [32, 0x04C11DB7, 0xFFFFFFFF, false, 0]
}
const MAX_BYTES = 1024 * 1024
const BIG_SECONDS = 1e11

const spaced = data => data.toString('hex').toUpperCase().replace(/..(?=.)/g, '$& ')
const hexOf = (number, digits) => `0x${number.toString(16).toUpperCase().padStart(digits, '0')}`

const READERS = {
  text: data => Buffer.from(data, 'utf8'),
  hex: data => {
    const plain = data.replace(/0x/gi, '').replace(/[\s,:;-]/g, '')
    if (!/^[\da-f]*$/i.test(plain)) throw new Error('"data" is not hex')
    if (plain.length % 2) throw new Error('Hex comes in pairs, one digit is missing')
    return Buffer.from(plain, 'hex')
  },
  base64: data => {
    const plain = data.replace(/\s/g, '')
    if (!/^[\w+/-]*={0,2}$/.test(plain)) throw new Error('"data" is not base64')
    return Buffer.from(plain, 'base64')
  },
  numbers: data => {
    const list = data.split(/[\s,;]+/).filter(Boolean).map(Number)
    if (!list.every(item => Number.isInteger(item) && item >= 0 && item < 256)) throw new Error('"data" must be numbers from 0 to 255')
    return Buffer.from(list)
  }
}

function read(data, from) {
  const bytes = READERS[from](data)
  if (!bytes.length) throw new Error('"data" is empty')
  if (bytes.length > MAX_BYTES) throw new Error('Up to 1 MB at once')
  return bytes
}

function textOf(data) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data)
  } catch {
    return undefined
  }
}

function convert({ data, from }) {
  const bytes = read(data, from)
  return { bytes: bytes.length, text: textOf(bytes), hex: spaced(bytes), base64: bytes.toString('base64'), base64url: bytes.toString('base64url'), numbers: [...bytes].join(' '), url: textOf(bytes) === undefined ? undefined : encodeURIComponent(textOf(bytes)) }
}

const mirror = (number, bits) => {
  let out = 0
  for (let i = 0; i < bits; i++) if (number >>> i & 1) out |= 1 << (bits - 1 - i)
  return out >>> 0
}

function crcOf(data, [bits, poly, start, isMirrored, end]) {
  const top = 2 ** (bits - 1)
  const mask = 2 ** bits - 1
  let sum = start
  for (const byte of data) {
    sum = (sum ^ (isMirrored ? mirror(byte, 8) : byte) << (bits - 8)) >>> 0
    for (let i = 0; i < 8; i++) sum = ((sum & top ? sum << 1 ^ poly : sum << 1) & mask) >>> 0
  }
  return ((isMirrored ? mirror(sum, bits) : sum) ^ end) >>> 0
}

function crc({ data, from, kind }) {
  const bytes = read(data, from)
  if (kind === 'sum8') return { kind, value: hexOf(bytes.reduce((sum, byte) => sum + byte & 0xFF, 0), 2), bytes: bytes.length }
  if (kind === 'xor8') return { kind, value: hexOf(bytes.reduce((sum, byte) => sum ^ byte, 0), 2), bytes: bytes.length }
  const digits = CRC[kind][0] / 4
  const value = hexOf(crcOf(bytes, CRC[kind]), digits)
  const parts = value.slice(2).match(/../g)
  return { kind, value, bytes: bytes.length, ...(parts.length > 1 ? { 'high byte first': parts.join(' '), 'low byte first': parts.toReversed().join(' ') } : {}) }
}

const unpack = ({ data, from = 'hex', fields }) => unpackFields(read(data, from), readFields(fields))

function pack({ fields, values }) {
  const data = packFields(readFields(fields), values)
  return { hex: spaced(data), bytes: data.length, c: `{ ${[...data].map(byte => hexOf(byte, 2)).join(', ')} }` }
}

function rangeOf(name, text) {
  const [high, low = high] = String(text).split(':').map(Number)
  if (![high, low].every(Number.isInteger) || low < 0 || high > 63 || low > high) throw new Error(`"${name}" is one bit like 3, or high:low like 7:4`)
  return { low: BigInt(low), mask: (1n << BigInt(high - low + 1)) - 1n }
}

function wholeOf(text) {
  try {
    const number = BigInt(String(text).trim())
    if (number >= 0n && number < 1n << 64n) return number
  } catch {}
  throw new Error(`"${text}" must be a whole number up to 64 bits, like 0x1A2B, 0b101 or 42`)
}

function bits({ value, fields, set = {} }) {
  let number = wholeOf(value)
  const ranges = Object.fromEntries(Object.entries(fields).map(([name, text]) => [name, rangeOf(name, text)]))
  for (const [name, wanted] of Object.entries(set)) {
    if (!ranges[name]) throw new Error(`"${name}" is not in the fields`)
    const part = wholeOf(wanted)
    const { low, mask } = ranges[name]
    if (part > mask) throw new Error(`${name} goes up to ${mask}`)
    number = number & ~(mask << low) | part << low
  }
  const shown = Object.fromEntries(Object.entries(ranges).map(([name, { low, mask }]) => [name, number >> low & mask]).map(([name, part]) => [name, part <= Number.MAX_SAFE_INTEGER ? Number(part) : String(part)]))
  return { hex: `0x${number.toString(16).toUpperCase()}`, binary: number.toString(2).replace(/\B(?=(.{4})+$)/g, '_'), fields: shown }
}

function time({ value, zone = Intl.DateTimeFormat().resolvedOptions().timeZone }) {
  const isNumber = /^-?\d+(\.\d+)?$/.test(value.trim())
  const ms = isNumber ? Number(value) * (Math.abs(value) >= BIG_SECONDS ? 1 : 1000) : Date.parse(value)
  const date = new Date(ms)
  if (Number.isNaN(date.getTime())) throw new Error('"value" is seconds or milliseconds since 1970, or a date like 2026-12-31T10:00:00Z')
  let local
  try {
    local = date.toLocaleString('sv', { timeZone: zone })
  } catch {
    throw new Error('"zone" is like Asia/Dhaka')
  }
  return { seconds: Math.floor(ms / 1000), ms, hex: ms >= 0 ? hexOf(Math.floor(ms / 1000), 8) : undefined, utc: date.toISOString(), local: `${local} ${zone}` }
}

function token({ token: text }) {
  const parts = text.trim().replace(/^Bearer\s+/i, '').split('.')
  if (parts.length !== 3) throw new Error('A JWT has three parts with dots between')
  let header, body
  try {
    [header, body] = parts.slice(0, 2).map(part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8')))
  } catch {
    throw new Error('This is not a JWT, its parts are not JSON')
  }
  const dateOf = seconds => Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : undefined
  return { header, body, issued: dateOf(body.iat), ends: dateOf(body.exp), expired: Number.isFinite(body.exp) ? body.exp * 1000 < Date.now() : undefined, note: 'Only read. The signature is not checked' }
}

export const tools = { convert, crc, unpack, pack, bits, time, token }
