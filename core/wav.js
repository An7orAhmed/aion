export function readWav(data) {
  if (data.toString('latin1', 0, 4) !== 'RIFF') throw new Error('This is no WAV file')
  let at = 12
  let format
  while (at + 8 <= data.length) {
    const name = data.toString('latin1', at, at + 4)
    const size = data.readUInt32LE(at + 4)
    if (name === 'fmt ') format = { kind: data.readUInt16LE(at + 8), channels: data.readUInt16LE(at + 10), rate: data.readUInt32LE(at + 12), bits: data.readUInt16LE(at + 22) }
    if (name === 'data') {
      if (format?.kind !== 1 || format.channels !== 1 || format.bits !== 16) throw new Error('This WAV file has an unknown kind, it must be 16 bit mono')
      const count = Math.floor(Math.min(size, data.length - at - 8) / 2)
      return { rate: format.rate, samples: Float32Array.from({ length: count }, (_, i) => data.readInt16LE(at + 8 + i * 2) / 32768) }
    }
    at += 8 + size + size % 2
  }
  throw new Error('This WAV file is empty')
}

export function writeWav(samples, rate) {
  const data = Buffer.alloc(44 + samples.length * 2)
  data.write('RIFF', 0, 'latin1')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8, 'latin1')
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24)
  data.writeUInt32LE(rate * 2, 28)
  data.writeUInt16LE(2, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36, 'latin1')
  data.writeUInt32LE(samples.length * 2, 40)
  samples.forEach((value, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, value)) * 32767), 44 + i * 2))
  return data
}
