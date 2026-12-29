import { randomFrom, seedOf } from '../shared/world/math.js'

const RATE = 48000
const TAU = 2 * Math.PI
const MINOR = [0, 3, 5, 7, 10]
const MAJOR = [0, 2, 4, 7, 9]
const DARK = [[0, 'm'], [8, 'M'], [3, 'M'], [10, 'M']]
const PROGRESSIONS = {
  minor: [DARK, [[0, 'm'], [5, 'm'], [8, 'M'], [7, 'm']], [[0, 'm'], [10, 'M'], [8, 'M'], [10, 'M']], [[0, 'm'], [3, 'M'], [5, 'm'], [8, 'M']]],
  major: [[[0, 'M'], [7, 'M'], [9, 'm'], [5, 'M']], [[0, 'M'], [9, 'm'], [5, 'M'], [7, 'M']], [[5, 'M'], [0, 'M'], [7, 'M'], [9, 'm']], [[0, 'M'], [4, 'm'], [5, 'M'], [7, 'M']]]
}
const CHORD = { m: [0, 3, 7, 10], M: [0, 4, 7, 11] }

export const STYLES = {
  pulse: { mood: 'minor', kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.', bass: '..x..x..x.x..x..', chord: 'x..x.....x......', lead: 0.5, bright: 2600, swing: 0.1 },
  tech: { mood: 'minor', kick: 'x...x...x...x...', clap: '....x.......x..x', hat: 'x.xxx.xxx.xxx.xx', bass: 'x.xx.xx.x.xx.xx.', chord: '......x.......x.', lead: 0.35, bright: 3400, swing: 0 },
  trap: { mood: 'minor', kick: 'x.....x...x.....', clap: '........x.......', hat: 'x.x.x.xxx.x.xxxx', bass: 'x.....x...x.....', chord: 'x...............', lead: 0.45, bright: 1900, swing: 0, long: true },
  lofi: { mood: 'major', kick: 'x.....x..x......', clap: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', bass: 'x.....x...x.....', chord: 'x.....x.........', lead: 0.35, bright: 1400, swing: 0.22 },
  funk: { mood: 'major', kick: 'x..x..x...x..x..', clap: '....x.......x...', hat: 'x.xxx.x.x.xxx.x.', bass: 'x..x.xx...x.x.x.', chord: '..x..x....x..x..', lead: 0.5, bright: 3000, swing: 0.14 },
  epic: { mood: 'minor', kick: 'x.....x.x.......', clap: '............x...', hat: '................', bass: 'x.x.x.x.x.x.x.x.', chord: 'x...............', lead: 0.3, bright: 2200, swing: 0, isWide: true },
  calm: { mood: 'major', kick: '................', clap: '................', hat: '................', bass: 'x...............', chord: 'x.......x.......', lead: 0.4, bright: 1100, swing: 0, isWide: true },
  dark: { mood: 'minor', kick: 'x.........x.....', clap: '............x...', hat: '....x.......x...', bass: 'x.......x.......', chord: 'x...............', lead: 0.18, bright: 800, swing: 0, isWide: true }
}
export const HITS = ['boom', 'whoosh', 'tick', 'riser', 'zap', 'ping', 'clap']

const pitchOf = note => 440 * 2 ** ((note - 69) / 12)
const sound = (seconds, at) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => at(i / RATE, i))

function lowpass(data, pitchAt) {
  let [low, band] = [0, 0]
  return data.map((value, i) => {
    const step = 2 * Math.sin(Math.PI * Math.min(pitchAt(i / RATE), 7800) / RATE)
    low += step * band
    band += step * (value - low - 0.9 * band)
    return low
  })
}
const highpass = (data, pitch) => {
  const low = lowpass(data, () => pitch)
  return data.map((value, i) => value - low[i])
}
const shaped = (data, attack = 0.002, release = 0.02) => {
  const [a, b] = [attack * RATE, release * RATE]
  return data.map((value, i) => value * Math.min(1, i / a) * Math.min(1, (data.length - 1 - i) / b))
}

function instruments(random, bright) {
  const noise = seconds => sound(seconds, () => random() * 2 - 1)
  const cache = new Map()
  const kept = (key, make) => cache.get(key) || cache.set(key, make()).get(key)
  const saw = (pitch, t, phase) => 2 * ((pitch * t + phase) % 1) - 1
  const swept = (seconds, pitchAt, levelAt) => {
    let phase = 0
    return sound(seconds, t => {
      phase += pitchAt(t) / RATE
      return Math.sin(TAU * phase) * levelAt(t)
    })
  }
  return {
    kick: () => kept('kick', () => shaped(swept(0.4, t => 46 + 180 * Math.exp(-t * 34), t => Math.exp(-t * 7.5)).map(value => Math.tanh(value * 2.5)), 0.0006)),
    clap: () => kept('clap', () => {
      const body = highpass(noise(0.28), 900)
      return shaped(body.map((value, i) => {
        const t = i / RATE
        return value * ([0, 0.011, 0.022].reduce((sum, d) => sum + (t >= d ? Math.exp(-(t - d) * 95) : 0), 0) * 0.4 + Math.exp(-t * 18) * 0.5)
      }), 0.0005)
    }),
    hat: () => kept('hat', () => shaped(highpass(noise(0.09), 7000).map((value, i) => value * Math.exp(-i / RATE * 52) * 0.8), 0.0004, 0.01)),
    bass: (note, seconds) => kept(`bass${note},${seconds.toFixed(3)}`, () => shaped(sound(seconds, t => Math.tanh(2 * Math.sin(TAU * pitchOf(note) * t) + 0.5 * Math.sin(2 * TAU * pitchOf(note) * t)) * Math.exp(-t * 1.1) * 0.75), 0.004, 0.04)),
    chord: (notes, seconds) => kept(`chord${notes},${seconds.toFixed(3)}`, () => {
      const phases = notes.flatMap(() => [random(), random()])
      const raw = sound(seconds, t => notes.reduce((sum, note, i) => sum + saw(pitchOf(note) * 0.996, t, phases[i * 2]) + saw(pitchOf(note) * 1.004, t, phases[i * 2 + 1]), 0) / notes.length / 2)
      return shaped(lowpass(raw, t => 300 + bright * Math.exp(-t * 6)).map((value, i) => value * Math.exp(-i / RATE * 4.5) * 1.5), 0.003)
    }),
    pad: (notes, seconds) => kept(`pad${notes},${seconds.toFixed(3)}`, () => {
      const phases = notes.flatMap(() => [random(), random()])
      const raw = sound(seconds, t => notes.reduce((sum, note, i) => sum + saw(pitchOf(note) * 0.994, t, phases[i * 2]) + saw(pitchOf(note) * 1.005, t, phases[i * 2 + 1]), 0) / notes.length / 2)
      return shaped(lowpass(raw, t => bright * (0.4 + 0.25 * Math.sin(t * 0.9))), Math.min(0.25, seconds / 4), Math.min(0.3, seconds / 4))
    }),
    key: note => kept(`key${note}`, () => shaped(sound(0.7, t => Math.sin(TAU * pitchOf(note) * t + 1.5 * Math.exp(-t * 9) * Math.sin(2 * TAU * pitchOf(note) * t)) * Math.exp(-t * 4.4) * 0.55))),
    boom: () => kept('boom', () => {
      const dust = lowpass(noise(1.7), t => 1300 * Math.exp(-t * 5) + 60)
      return shaped(swept(1.7, t => 31 + 75 * Math.exp(-t * 8), t => Math.exp(-t * 2.5)).map((value, i) => Math.tanh(value * 2.3) * 0.9 + dust[i] * Math.exp(-i / RATE * 9) * 1.4), 0.0008, 0.1)
    }),
    whoosh: () => kept('whoosh', () => shaped(highpass(lowpass(noise(0.42), t => 500 + 5200 * Math.sin(Math.PI * t / 0.42)), 380).map((value, i, all) => value * Math.sin(Math.PI * (i / all.length) ** 1.6) ** 2 * 1.9))),
    riser: () => kept('riser', () => shaped(lowpass(noise(1.4), t => 260 * 22 ** (t / 1.4)).map((value, i, all) => (value * 1.3 + 0.2 * Math.sin(TAU * 160 * (i / RATE) * (1 + i / all.length))) * (i / all.length) ** 2.2), 0.02, 0.006)),
    tick: () => kept('tick', () => shaped(sound(0.05, t => Math.sin(TAU * 2300 * t) * Math.exp(-t * 130) * 0.6), 0.0004, 0.008)),
    zap: () => kept('zap', () => shaped(sound(0.24, t => Math.sign(Math.sin(TAU * (900 * t - 1500 * t * t) + 6 * Math.sin(TAU * 71 * t))) * Math.exp(-t * 11) * (Math.floor(t * 47) % 3 ? 0.4 : 0)), 0.001)),
    ping: () => kept('ping', () => shaped(sound(0.6, t => (Math.sin(TAU * 1318.5 * t) + 0.4 * Math.sin(TAU * 2650 * t)) * Math.exp(-t * 8) * 0.45), 0.001))
  }
}

function hall(left, right) {
  const lines = [[1557, 0.76], [1933, 0.74], [2371, 0.72], [2789, 0.7]].map(([size, back], i) => ({ data: new Float32Array(size + 1200), back, isLeft: i % 2 === 0, at: 0, soft: 0 }))
  const [outLeft, outRight] = [new Float32Array(left.length), new Float32Array(right.length)]
  for (let i = 0; i < left.length; i++) {
    for (const line of lines) {
      const heard = line.data[line.at]
      line.soft += 0.36 * (heard - line.soft)
      line.data[line.at] = (line.isLeft ? left[i] : right[i]) + line.soft * line.back
      line.at = (line.at + 1) % line.data.length
      if (line.isLeft) outLeft[i] += heard * 0.5
      else outRight[i] += heard * 0.5
    }
  }
  return [outLeft, outRight]
}

export function compose({ style, beat, seconds, energies, hits = [], name, isQuiet = false }) {
  const count = Math.ceil((seconds + 0.02) * RATE)
  const bus = () => [new Float32Array(count), new Float32Array(count)]
  const [dry, wet, duck] = [bus(), bus(), new Float32Array(count).fill(1)]
  const random = randomFrom(seedOf(name))
  const recipe = STYLES[style] || STYLES.pulse
  const play = instruments(random, recipe.bright)
  const put = (track, when, data, gain = 1, pan = 0) => {
    const from = Math.round(when * RATE)
    const [l, r] = [gain * Math.sqrt(1 - pan), gain * Math.sqrt(1 + pan)]
    for (let i = Math.max(0, -from); i < data.length && from + i < count; i++) {
      track[0][from + i] += data[i] * l
      track[1][from + i] += data[i] * r
    }
  }
  const drums = bus()
  if (STYLES[style]) {
    const root = 33 + Math.floor(random() * 8)
    const chords = PROGRESSIONS[recipe.mood][Math.floor(random() * 4)]
    const scale = recipe.mood === 'minor' ? MINOR : MAJOR
    let degree = 5 + Math.floor(random() * 4)
    const hook = Array.from({ length: 32 }, (_, i) => {
      if (random() > recipe.lead * (i % 4 ? 0.8 : 1.3)) return null
      degree = Math.max(3, Math.min(11, degree + Math.round((random() - 0.5) * 4)))
      return root + 24 + 12 * Math.floor(degree / 5) + scale[degree % 5]
    })
    const step = beat / 4
    for (let i = 0; i * step < seconds - 0.05; i++) {
      const [spot, bar] = [i % 16, Math.floor(i / 16)]
      const when = i * step + (i % 2 ? recipe.swing * step : 0)
      const energy = energies(i * step)
      const [shift, kind] = chords[bar % 4]
      const notes = CHORD[kind].map(note => root + 24 + shift % 12 + note)
      const low = root + shift - (shift > 6 ? 12 : 0)
      if (recipe.kick[spot] === 'x' && energy > 0.35) {
        put(drums, when, play.kick(), 0.85 * Math.min(1, 0.5 + energy * 0.6))
        for (let k = 0, from = Math.round(when * RATE); k < RATE * 0.22 && from + k < count; k++) duck[from + k] = Math.min(duck[from + k], 0.45 + 0.55 * k / (RATE * 0.22))
      }
      if (recipe.clap[spot] === 'x' && energy > 0.45) put(drums, when, play.clap(), 0.62)
      if (recipe.hat[spot] === 'x' && energy > 0.25) put(drums, when, play.hat(), (spot % 4 === 2 ? 0.34 : 0.2) * (0.5 + energy * 0.6), spot % 2 ? -0.3 : 0.2)
      if (recipe.bass[spot] === 'x') put(dry, when, play.bass(low + (spot % 8 === 5 && !recipe.long ? 12 : 0), recipe.long ? beat * 1.4 : step * 1.9), 0.42 * Math.min(1, 0.35 + energy))
      if (recipe.chord[spot] === 'x') put(wet, when, play.chord(notes, recipe.isWide ? beat * 2 : 0.35), 0.34 * (0.4 + energy * 0.6), spot % 8 < 4 ? -0.3 : 0.3)
      if (!spot) put(wet, when, play.pad(notes, Math.min(beat * 4.1, seconds - when)), recipe.isWide ? 0.4 : 0.2)
      const note = hook[(i + (bar % 4 === 3 ? 7 : 0)) % 32]
      if (note && energy > 0.3) put(wet, when, play.key(note), 0.26 * (0.5 + energy * 0.5), i % 3 / 3 - 0.3)
    }
  }
  const effects = bus()
  const levels = { boom: 0.72, whoosh: 0.34, tick: 0.16, riser: 0.42, zap: 0.3, ping: 0.26, clap: 0.5 }
  for (const { kind, at, gain = 1 } of hits) put(effects, kind === 'whoosh' ? at - 0.24 : kind === 'riser' ? at - 1.4 : at, play[kind](), levels[kind] * gain, kind === 'whoosh' || kind === 'tick' ? random() - 0.5 : 0)
  const room = hall(wet[0].map((value, i) => value + effects[0][i] * 0.4), wet[1].map((value, i) => value + effects[1][i] * 0.4))
  const fade = Math.min(1.1, seconds / 5) * RATE
  const mixed = [0, 1].map(side => dry[side].map((value, i) => Math.tanh((drums[side][i] + (value + wet[side][i] + room[side][i] * 0.28) * duck[i] * (isQuiet ? 0.8 : 1) + effects[side][i]) * 1.1) * Math.min(1, (count - i) / fade)))
  const peak = mixed.reduce((most, side) => side.reduce((top, value) => Math.max(top, Math.abs(value)), most), 1e-4)
  const data = Buffer.alloc(44 + count * 4)
  data.write('RIFF', 0, 'latin1')
  data.writeUInt32LE(data.length - 8, 4)
  data.write('WAVEfmt ', 8, 'latin1')
  data.writeUInt32LE(16, 16)
  data.writeUInt16LE(1, 20)
  data.writeUInt16LE(2, 22)
  data.writeUInt32LE(RATE, 24)
  data.writeUInt32LE(RATE * 4, 28)
  data.writeUInt16LE(4, 32)
  data.writeUInt16LE(16, 34)
  data.write('data', 36, 'latin1')
  data.writeUInt32LE(count * 4, 40)
  for (let i = 0; i < count; i++) for (const side of [0, 1]) data.writeInt16LE(Math.round(mixed[side][i] / peak * 0.89 * 32767), 44 + i * 4 + side * 2)
  return data
}
