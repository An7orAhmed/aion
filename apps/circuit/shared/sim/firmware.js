const LOAD = 1
const LINE_BYTES = 16
const MAX_BYTES = 8 * 1024 * 1024
const AVR_DATA = 0x800000
const STM32_FLASH = 0x08000000
const MACHINES = { 40: 'stm32', 83: 'atmega', 94: 'esp' }
const HEX_LINE = /^:(?:[0-9a-f]{2}){5,}$/i

export const FIRMWARE_FILE = /\.(hex|ihex|elf|bin)$/i

const familyOf = model => ['stm32', 'atmega', 'esp'].find(name => model.startsWith(name)) || 'pic'
const pair = value => (value & 0xff).toString(16).padStart(2, '0').toUpperCase()

function record(type, offset, bytes) {
  const all = [bytes.length, offset >> 8, offset, type, ...bytes]
  const sum = all.reduce((total, value) => total + (value & 0xff), 0)
  return `:${all.map(pair).join('')}${pair(-sum)}`
}

export function toHex(segments, entry) {
  const lines = []
  let page = -1
  for (const { address, bytes } of segments) {
    for (let at = 0; at < bytes.length;) {
      const place = address + at
      if (place >>> 16 !== page) {
        page = place >>> 16
        lines.push(record(4, 0, [page >> 8, page]))
      }
      const size = Math.min(LINE_BYTES, bytes.length - at, 0x10000 - (place & 0xffff))
      lines.push(record(0, place & 0xffff, bytes.subarray(at, at + size)))
      at += size
    }
  }
  if (entry !== undefined) lines.push(record(5, 0, [entry >>> 24, entry >>> 16, entry >>> 8, entry]))
  return `${lines.join('\n')}\n:00000001FF\n`
}

function readElf(bytes, family) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes[4] !== 1 || bytes[5] !== 1) throw new Error('Only 32 bit ELF files work')
  const made = MACHINES[view.getUint16(18, true)]
  if (made !== family) throw new Error(made ? `This firmware is made for ${made}` : 'This ELF is for another chip, use the HEX file')
  const [entry, table, size, count] = [view.getUint32(24, true), view.getUint32(28, true), view.getUint16(42, true), view.getUint16(44, true)]
  const segments = Array.from({ length: count }, (_, index) => {
    const [type, offset, , physical, length] = [0, 4, 8, 12, 16].map(at => view.getUint32(table + index * size + at, true))
    return { type, offset, address: physical, length }
  }).filter(({ type, address, length }) => type === LOAD && length > 0 && !(family === 'atmega' && address >= AVR_DATA))
  for (const { offset, length } of segments) if (offset + length > bytes.length) throw new Error('This ELF is cut off')
  if (!segments.length) throw new Error('This ELF holds no program')
  return toHex(segments.map(({ offset, length, address }) => ({ address, bytes: bytes.subarray(offset, offset + length) })), family === 'esp' ? entry : undefined)
}

export function readFirmwareBytes(bytes, name, model) {
  if (!bytes.length) throw new Error('This firmware file is empty')
  if (bytes.length > MAX_BYTES) throw new Error(`Firmware over ${MAX_BYTES / 1024 / 1024} MB does not fit`)
  const family = familyOf(model)
  if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) {
    if (bytes.length < 52) throw new Error('This ELF is cut off')
    try {
      return readElf(bytes, family)
    } catch (error) {
      throw error instanceof RangeError ? new Error('This ELF is cut off') : error
    }
  }
  if (/\.bin$/i.test(name)) {
    if (family !== 'stm32') throw new Error('A BIN file works only for STM32, use ELF or HEX')
    return toHex([{ address: STM32_FLASH, bytes }])
  }
  const lines = new TextDecoder('latin1').decode(bytes).split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  const bad = lines.findIndex(line => !HEX_LINE.test(line))
  if (bad >= 0 || !lines.length) throw new Error(`Line ${bad + 1} is not Intel HEX`)
  return `${lines.join('\n')}\n`
}
