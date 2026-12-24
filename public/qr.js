const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
for (let i = 0, value = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = value
  LOG[value] = i
  value = value << 1 ^ (value & 128 ? 0x11d : 0)
}
const LOW_BLOCKS = [null, [19, 7], [34, 10], [55, 15], [80, 20], [108, 26]]
const LEVEL_LOW = 1

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  x => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0,
  (x, y) => x * y % 2 + x * y % 3 === 0,
  (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0
]

const multiply = (a, b) => a && b ? EXP[LOG[a] + LOG[b]] : 0

function errorWords(data, count) {
  let generator = [1]
  for (let i = 0; i < count; i++) {
    const next = [...generator, 0]
    generator.forEach((value, at) => {
      next[at + 1] ^= multiply(value, EXP[i])
    })
    generator = next
  }
  const rest = [...data, ...Array(count).fill(0)]
  for (let i = 0; i < data.length; i++) {
    const factor = rest[i]
    if (factor) generator.forEach((value, at) => {
      rest[i + at] ^= multiply(value, factor)
    })
  }
  return rest.slice(data.length)
}

function dataWords(bytes, capacity) {
  const bits = []
  const add = (value, size) => {
    for (let i = size - 1; i >= 0; i--) bits.push(value >> i & 1)
  }
  add(4, 4)
  add(bytes.length, 8)
  bytes.forEach(byte => add(byte, 8))
  add(0, Math.min(4, capacity * 8 - bits.length))
  while (bits.length % 8) bits.push(0)
  const words = []
  for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2))
  for (let i = 0; words.length < capacity; i++) words.push(i % 2 ? 0x11 : 0xec)
  return words
}

function formatBits(mask) {
  const data = LEVEL_LOW << 3 | mask
  let rest = data << 10
  for (let i = 14; i >= 10; i--) if (rest >> i & 1) rest ^= 0x537 << i - 10
  return (data << 10 | rest) ^ 0x5412
}

function penalty(cells) {
  const size = cells.length
  const columns = cells.map((_, x) => cells.map(row => row[x]))
  let score = 0
  for (const line of [...cells, ...columns]) {
    const text = line.join('')
    for (const run of text.match(/0{5,}|1{5,}/g) || []) score += run.length - 2
    for (let i = 0; i + 11 <= size; i++) if (['10111010000', '00001011101'].includes(text.slice(i, i + 11))) score += 40
  }
  for (let y = 1; y < size; y++) for (let x = 1; x < size; x++) if (cells[y][x] === cells[y - 1][x] && cells[y][x] === cells[y][x - 1] && cells[y][x] === cells[y - 1][x - 1]) score += 3
  const dark = cells.flat().reduce((sum, cell) => sum + cell, 0) / size ** 2
  return score + Math.floor(Math.abs(dark - 0.5) * 20) * 10
}

export function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)]
  const version = LOW_BLOCKS.findIndex(block => block && block[0] - 2 >= bytes.length)
  if (version < 0) throw new Error('Text too long for QR')
  const [capacity, errorCount] = LOW_BLOCKS[version]
  const size = 17 + version * 4
  const cells = Array.from({ length: size }, () => Array(size).fill(null))
  const set = (x, y, dark) => {
    if (x >= 0 && y >= 0 && x < size && y < size) cells[y][x] = dark ? 1 : 0
  }
  const square = (centerX, centerY, reach, isDark) => {
    for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) set(centerX + dx, centerY + dy, isDark(Math.max(Math.abs(dx), Math.abs(dy))))
  }
  for (let i = 0; i < size; i++) {
    set(i, 6, i % 2 === 0)
    set(6, i, i % 2 === 0)
  }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]]) square(x, y, 4, distance => distance !== 2 && distance !== 4)
  if (version > 1) square(size - 7, size - 7, 2, distance => distance !== 1)
  const drawFormat = (target, mask) => {
    const bits = formatBits(mask)
    const bit = i => bits >> i & 1
    for (let i = 0; i < 8; i++) {
      target[i < 6 ? i : i === 6 ? 7 : 8][8] = bit(i)
      target[8][size - 1 - i] = bit(i)
    }
    target[8][7] = bit(8)
    for (let i = 9; i < 15; i++) target[8][14 - i] = bit(i)
    for (let i = 8; i < 15; i++) target[size - 15 + i][8] = bit(i)
    target[size - 8][8] = 1
  }
  drawFormat(cells, 0)
  const words = dataWords(bytes, capacity)
  const bits = [...words, ...errorWords(words, errorCount)].flatMap(word => [7, 6, 5, 4, 3, 2, 1, 0].map(i => word >> i & 1))
  const free = []
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--
    for (let step = 0; step < size; step++) {
      const y = up ? size - 1 - step : step
      for (const x of [right, right - 1]) if (cells[y][x] === null) free.push([x, y])
    }
  }
  const options = MASKS.map((masked, mask) => {
    const copy = cells.map(row => [...row])
    free.forEach(([x, y], i) => {
      copy[y][x] = (bits[i] || 0) ^ (masked(x, y) ? 1 : 0)
    })
    drawFormat(copy, mask)
    return copy
  })
  return options.map(option => [penalty(option), option]).sort((a, b) => a[0] - b[0])[0][1]
}

export function qrSvg(text) {
  const cells = qrMatrix(text)
  const size = cells.length + 8
  const path = cells.flatMap((row, y) => row.map((dark, x) => dark ? `M${x + 4} ${y + 4}h1v1h-1z` : '')).join('')
  return `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="Pairing QR code"><rect width="${size}" height="${size}" fill="#fff"/><path d="${path}" fill="#000"/></svg>`
}
