import fs from 'node:fs'
import readline from 'node:readline'

const INCH = 25.4
const ARC_STEPS = 24
const AXES = ['X', 'Y', 'Z']
const TIME_NOTES = [/estimated printing time.*?=\s*(.+)/i, /model printing time:\s*([^;]+)/i]
const SECONDS_NOTE = /^;\s*TIME:\s*(\d+(?:\.\d+)?)/i

const clock = seconds => {
  const minutes = Math.round(seconds / 60)
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`
}
const round = number => Number(number.toFixed(3))
const wordsOf = line => Object.fromEntries([...line.toUpperCase().matchAll(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g)].map(([, letter, number]) => [letter, Number(number)]))

function arcPoints([x, y, z], [toX, toY, toZ], i, j, isClockwise) {
  const [centerX, centerY] = [x + i, y + j]
  const radius = Math.hypot(i, j)
  const from = Math.atan2(y - centerY, x - centerX)
  let turn = Math.atan2(toY - centerY, toX - centerX) - from
  if (isClockwise && turn >= -1e-9) turn -= 2 * Math.PI
  if (!isClockwise && turn <= 1e-9) turn += 2 * Math.PI
  return Array.from({ length: ARC_STEPS }, (_, step) => (step + 1) / ARC_STEPS).map(share => share === 1 ? [toX, toY, toZ] : [centerX + radius * Math.cos(from + turn * share), centerY + radius * Math.sin(from + turn * share), z + (toZ - z) * share])
}

function createReader() {
  const state = { at: [0, 0, 0], e: 0, unit: 1, isRelative: false, isRelativeE: false, feed: 0, motion: 0 }
  const facts = { filament: 0, seconds: 0, moves: 0, nozzle: 0, bed: 0, spindle: 0, told: '', heights: new Set() }
  const work = AXES.map(() => [Infinity, -Infinity])
  const cuts = AXES.map(() => [Infinity, -Infinity])
  const grow = (box, point) => point.forEach((value, axis) => {
    box[axis][0] = Math.min(box[axis][0], value)
    box[axis][1] = Math.max(box[axis][1], value)
  })

  function move(words, code) {
    const { unit, at } = state
    const to = AXES.map((axis, i) => words[axis] === undefined ? at[i] : words[axis] * unit + (state.isRelative ? at[i] : 0))
    const pushed = words.E === undefined ? 0 : words.E * unit - (state.isRelativeE ? 0 : state.e)
    if (words.F) state.feed = words.F * unit
    const hasCenter = code >= 2 && (words.I !== undefined || words.J !== undefined)
    const points = hasCenter ? arcPoints(at, to, (words.I || 0) * unit, (words.J || 0) * unit, code === 2) : [to]
    let last = at
    let length = 0
    for (const point of points) {
      length += Math.hypot(...point.map((value, i) => value - last[i]))
      last = point
    }
    if (state.feed) facts.seconds += (length || Math.abs(pushed)) / state.feed * 60
    if (code && length) grow(cuts, at), points.forEach(point => grow(cuts, point))
    if (pushed > 0 && (to[0] !== at[0] || to[1] !== at[1] || hasCenter)) {
      grow(work, at)
      points.forEach(point => grow(work, point))
      facts.heights.add(round(to[2]))
    }
    facts.filament += pushed
    facts.moves++
    state.at = to
    state.e += pushed
  }

  const codes = {
    G20: () => (state.unit = INCH),
    G21: () => (state.unit = 1),
    G28: words => {
      const named = AXES.some(axis => axis in words)
      state.at = state.at.map((value, i) => !named || AXES[i] in words ? 0 : value)
    },
    G90: () => (state.isRelative = state.isRelativeE = false),
    G91: () => (state.isRelative = state.isRelativeE = true),
    G92: words => {
      AXES.forEach((axis, i) => axis in words && (state.at[i] = words[axis] * state.unit))
      if ('E' in words) state.e = words.E * state.unit
    },
    M82: () => (state.isRelativeE = false),
    M83: () => (state.isRelativeE = true)
  }
  const heat = (name, words) => (facts[name] = Math.max(facts[name], words.S || 0))
  Object.assign(codes, { M104: words => heat('nozzle', words), M109: words => heat('nozzle', words), M140: words => heat('bed', words), M190: words => heat('bed', words), M3: words => heat('spindle', words), M4: words => heat('spindle', words) })

  function line(text) {
    const note = text.indexOf(';')
    if (note >= 0 && !facts.told) {
      const seconds = SECONDS_NOTE.exec(text)?.[1]
      facts.told = seconds ? clock(Number(seconds)) : TIME_NOTES.map(rule => rule.exec(text)?.[1]?.trim()).find(Boolean) || ''
    }
    const code = (note < 0 ? text : text.slice(0, note)).replace(/\([^)]*\)/g, '').trim()
    if (!code) return
    const words = wordsOf(code)
    const found = [...code.toUpperCase().matchAll(/([GM])0*(\d+)(?![\d.])/g)].map(([, letter, number]) => `${letter}${number}`)
    for (const name of found) codes[name]?.(words)
    const motion = found.find(name => /^G[0-3]$/.test(name))
    if (motion) state.motion = Number(motion[1])
    const isPlainMove = !found.length && AXES.some(axis => axis in words)
    if (motion || isPlainMove) move(words, state.motion)
  }
  return { line, facts, work, cuts }
}

export async function readGcode({ file, bed, filament, density }) {
  if (bed && bed.length !== 3) throw new Error('"bed" is width, depth and height in mm')
  const reader = createReader()
  for await (const text of readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity })) reader.line(text)
  const { facts, work, cuts } = reader
  if (!facts.moves) throw new Error('No moves in this file, is it G-code?')
  const isPrint = facts.heights.size > 0
  const box = isPrint ? work : cuts
  if (!Number.isFinite(box[0][0])) throw new Error('The file has only fast moves, nothing is printed or cut')
  const size = Object.fromEntries(['x', 'y', 'z'].map((axis, i) => [axis, box[i].map(round)]))
  return {
    kind: isPrint ? '3D print' : 'milling or laser',
    size,
    ...(bed ? { fits: box.every(([low, high], i) => high <= bed[i] && (i === 2 && !isPrint || low >= 0)) } : {}),
    ...(isPrint ? { layers: facts.heights.size, 'filament mm': round(facts.filament), grams: round(Math.PI * (filament / 2) ** 2 * facts.filament / 1000 * density), nozzle: facts.nozzle, bed: facts.bed } : { spindle: facts.spindle }),
    'time from the slicer': facts.told || undefined,
    'time of the moves': clock(facts.seconds),
    note: 'Time of the moves leaves out speeding up and heating, the real time is longer'
  }
}
