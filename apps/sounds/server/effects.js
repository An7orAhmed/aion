const RATE = 48000
const PEAK = 0.8
const turn = 2 * Math.PI

function noise() {
  let seed = 12345
  return () => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    return seed / 2 ** 31 - 1
  }
}

function sweptNoise(seconds, pitchAt, levelAt) {
  const next = noise()
  let low = 0
  let band = 0
  return draw(seconds, t => {
    const step = 2 * Math.sin(Math.PI * Math.min(pitchAt(t / seconds), RATE / 7) / RATE)
    low += step * band
    band += step * (next() - low - 0.5 * band)
    return band * levelAt(t / seconds)
  })
}

const draw = (seconds, at) => Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => at(i / RATE))
const bell = (t, pitch, length) => t < 0 ? 0 : (Math.sin(turn * pitch * t) + 0.4 * Math.sin(turn * pitch * 2.76 * t) * Math.exp(-6 * t / length)) * Math.exp(-5 * t / length) * Math.min(1, t * 500)
const buzz = (t, pitch, length) => t < 0 || t > length ? 0 : Math.tanh(3 * Math.sin(turn * pitch * t)) * Math.sin(Math.PI * t / length)

const EFFECTS = {
  whoosh: () => sweptNoise(0.7, x => 300 + 3500 * Math.sin(Math.PI * x), x => Math.sin(Math.PI * x) ** 2),
  swipe: () => sweptNoise(0.3, x => 1500 + 5000 * x, x => Math.sin(Math.PI * x) ** 1.5),
  riser: () => sweptNoise(2, x => 200 * 25 ** x, x => x < 0.97 ? x ** 2 : (1 - x) / 0.03),
  pop: () => draw(0.12, t => Math.sin(turn * (380 * t + 2200 * t * t)) * Math.sin(Math.PI * t / 0.12) * Math.exp(-14 * t)),
  click: () => draw(0.05, t => Math.sin(turn * 1900 * t) * Math.exp(-160 * t)),
  ding: () => draw(1.6, t => bell(t, 1318.5, 1.1)),
  success: () => draw(1.6, t => bell(t, 784, 0.8) + bell(t - 0.13, 988, 0.8) + bell(t - 0.26, 1318.5, 1)),
  error: () => draw(0.5, t => buzz(t, 196, 0.2) + buzz(t - 0.24, 147, 0.25)),
  hit: () => draw(1.4, t => Math.sin(turn * (45 * t + 9 * (1 - Math.exp(-14 * t)))) * Math.exp(-4 * t) * Math.min(1, t * 900))
}
export const EFFECT_NAMES = Object.keys(EFFECTS)

export function makeEffect(name) {
  if (!Object.hasOwn(EFFECTS, name)) throw new Error(`No effect "${name}". Use ${EFFECT_NAMES.join(', ')}`)
  const samples = EFFECTS[name]()
  const peak = samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
  const end = Math.round(0.01 * RATE)
  return { rate: RATE, samples: samples.map((value, i) => value / peak * PEAK * Math.min(1, (samples.length - 1 - i) / end)) }
}
