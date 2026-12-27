const FIELD = /^([\w.-]+):([a-z]+)(\d+)(le|be)?(?:([/*])(\d+(?:\.\d+)?))?$/
const BITS = { u: [8, 16, 24, 32, 48, 64], i: [8, 16, 24, 32, 48, 64], f: [32, 64] }
const MAX_TEXT = 4096
const SHAPE = 'Write fields like id:u8 temp:i16be/100 name:text8'

export function readFields(text) {
  const list = text.trim().split(/[\s,]+/).map(item => {
    const [, name, type, digits, order, sign, factor] = FIELD.exec(item) || []
    if (!name) throw new Error(`Cannot read the field or type "${item}". ${SHAPE}`)
    const count = Number(digits)
    if (type === 'text' || type === 'hex') {
      if (!count || count > MAX_TEXT || order || sign) throw new Error(`"${item}": ${type} has only a length in bytes, up to ${MAX_TEXT}`)
      return { name, type, size: count }
    }
    if (!BITS[type]?.includes(count)) throw new Error(`"${item}" has no known type. Use u8 to u64, i8 to i64, f32, f64, text8 or hex8`)
    if (count > 8 && !order) throw new Error(`"${item}" needs le or be after the type`)
    if (sign && !Number(factor)) throw new Error(`"${item}" has a factor of 0`)
    return { name, type, size: count / 8, order: order || 'be', scale: sign === '/' ? 1 / factor : Number(factor || 1), divide: sign === '/' ? Number(factor) : 0 }
  })
  if (new Set(list.map(({ name }) => name)).size !== list.length) throw new Error('Every field needs its own name')
  return list
}

const FLOATS = { 4: 'Float', 8: 'Double' }
const side = order => order.toUpperCase()
const scaled = (raw, { scale, divide }) => divide ? raw / divide : scale === 1 ? raw : Number((raw * scale).toPrecision(12))

function readNumber(data, at, field) {
  const { type, size, order } = field
  if (type === 'f') return scaled(data[`read${FLOATS[size]}${side(order)}`](at), field)
  if (size < 8) return scaled(data[`read${type === 'u' ? 'UInt' : 'Int'}${side(order)}`](at, size), field)
  const big = data[`readBig${type === 'u' ? 'UInt' : 'Int'}64${side(order)}`](at)
  return Number.isSafeInteger(Number(big)) ? scaled(Number(big), field) : String(big)
}

export function unpackFields(data, fields) {
  let at = 0
  const values = {}
  for (const field of fields) {
    if (at + field.size > data.length) throw new Error(`The data is too short: ${field.name} needs bytes ${at} to ${at + field.size - 1}, there are ${data.length}`)
    const part = data.subarray(at, at + field.size)
    if (field.type === 'text') values[field.name] = part.toString('utf8').replace(/\0+$/, '')
    else if (field.type === 'hex') values[field.name] = part.toString('hex').toUpperCase()
    else values[field.name] = readNumber(data, at, field)
    at += field.size
  }
  return { values, left: data.length - at }
}

function writeNumber(field, value) {
  const { name, type, size, order, scale, divide } = field
  const data = Buffer.alloc(size)
  const plain = divide || scale !== 1
  if (type === 'f') {
    data[`write${FLOATS[size]}${side(order)}`](divide ? value * divide : value / scale)
    return data
  }
  const raw = plain ? BigInt(Math.round(divide ? Number(value) * divide : Number(value) / scale)) : BigInt(value)
  const bits = BigInt(size * 8)
  const [low, high] = type === 'u' ? [0n, (1n << bits) - 1n] : [-(1n << (bits - 1n)), (1n << (bits - 1n)) - 1n]
  if (raw < low || raw > high) throw new Error(`${name} does not fit in ${type}${size * 8}, it goes from ${low} to ${high}`)
  const hex = BigInt.asUintN(size * 8, raw).toString(16).padStart(size * 2, '0')
  data.write(hex, 'hex')
  return order === 'le' ? data.reverse() : data
}

function writeBlock({ name, type, size }, value) {
  const data = Buffer.from(String(value), type === 'text' ? 'utf8' : 'hex')
  if (data.length > size || (type === 'hex' && data.length * 2 !== String(value).length)) throw new Error(`${name} does not fit in ${type}${size}`)
  return Buffer.concat([data, Buffer.alloc(size - data.length)])
}

export function packFields(fields, values) {
  for (const name of Object.keys(values)) if (!fields.some(field => field.name === name)) throw new Error(`"${name}" is not in the fields`)
  return Buffer.concat(fields.map(field => {
    const value = values[field.name]
    if (value === undefined) throw new Error(`"${field.name}" has no value`)
    if (field.type === 'text' || field.type === 'hex') return writeBlock(field, value)
    if (String(value).trim() === '' || !Number.isFinite(Number(value)) || (field.type !== 'f' && !field.divide && field.scale === 1 && !Number.isInteger(Number(value)))) throw new Error(`"${field.name}" must be a ${field.type === 'f' ? 'number' : 'whole number'}`)
    return writeNumber(field, value)
  }))
}
