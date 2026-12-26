import zlib from 'node:zlib'

const END = 0x06054b50
const ENTRY = 0x02014b50
const LOCAL = 0x04034b50
const MAX_BYTES = 100 * 1024 * 1024

export function unzip(bytes) {
  let end = bytes.length - 22
  while (end >= 0 && bytes.readUInt32LE(end) !== END) end--
  if (end < 0) throw new Error('The file is damaged or has a password')
  const files = new Map()
  let at = bytes.readUInt32LE(end + 16)
  for (let i = bytes.readUInt16LE(end + 10); i > 0 && bytes.readUInt32LE(at) === ENTRY; i--) {
    const [nameSize, extraSize, noteSize] = [28, 30, 32].map(offset => bytes.readUInt16LE(at + offset))
    files.set(bytes.toString('utf8', at + 46, at + 46 + nameSize), { method: bytes.readUInt16LE(at + 10), size: bytes.readUInt32LE(at + 20), start: bytes.readUInt32LE(at + 42) })
    at += 46 + nameSize + extraSize + noteSize
  }
  const read = name => {
    const file = files.get(name)
    if (!file) return ''
    const start = file.start + 30 + bytes.readUInt16LE(file.start + 26) + bytes.readUInt16LE(file.start + 28)
    const packed = bytes.subarray(start, start + file.size)
    return (file.method ? zlib.inflateRawSync(packed, { maxOutputLength: MAX_BYTES }) : packed).toString('utf8')
  }
  return { names: [...files.keys()], read }
}

export function zip(files) {
  const parts = []
  const list = []
  let offset = 0
  for (const [name, text] of files) {
    const raw = Buffer.from(text)
    const packed = zlib.deflateRawSync(raw)
    const label = Buffer.from(name)
    const facts = Buffer.alloc(26)
    facts.writeUInt16LE(20, 0)
    facts.writeUInt16LE(8, 4)
    facts.writeUInt16LE(0x21, 8)
    facts.writeUInt32LE(zlib.crc32(raw), 10)
    facts.writeUInt32LE(packed.length, 14)
    facts.writeUInt32LE(raw.length, 18)
    facts.writeUInt16LE(label.length, 22)
    const local = Buffer.alloc(4)
    local.writeUInt32LE(LOCAL)
    const entry = Buffer.alloc(6)
    entry.writeUInt32LE(ENTRY)
    entry.writeUInt16LE(20, 4)
    const tail = Buffer.alloc(14)
    tail.writeUInt32LE(offset, 10)
    parts.push(local, facts, label, packed)
    list.push(entry, facts, tail, label)
    offset += 30 + label.length + packed.length
  }
  const index = Buffer.concat(list)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(END)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(index.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, index, end])
}
