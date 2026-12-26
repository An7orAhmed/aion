const RATE = 48000
const GAP = 0.3
const EDGE = 0.03
const FADE = 0.008
const QUIET = 0.012
const LEVEL = 0.1
const PEAK = 0.89

const peakOf = samples => samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
const powerOf = samples => samples.reduce((sum, value) => sum + value * value, 0)

function trimQuiet(samples, rate) {
  const limit = peakOf(samples) * QUIET
  const first = samples.findIndex(value => Math.abs(value) > limit)
  if (first < 0) throw new Error('The voice stayed silent, try another "take"')
  const last = samples.findLastIndex(value => Math.abs(value) > limit)
  const edge = Math.round(EDGE * rate)
  return samples.slice(Math.max(0, first - edge), last + 1 + edge)
}

function resample(samples, from) {
  if (from === RATE) return samples
  const step = from / RATE
  return Float32Array.from({ length: Math.floor(samples.length / step) }, (_, i) => {
    const at = i * step
    const low = Math.floor(at)
    return samples[low] + ((samples[low + 1] ?? samples[low]) - samples[low]) * (at - low)
  })
}

function fade(samples) {
  const size = Math.min(Math.round(FADE * RATE), samples.length >> 1)
  for (let i = 0; i < size; i++) {
    samples[i] *= i / size
    samples[samples.length - 1 - i] *= i / size
  }
  return samples
}

export function joinClips(clips) {
  const ready = clips.map(({ samples, rate, ...rest }) => ({ ...rest, samples: fade(resample(trimQuiet(samples, rate), rate)) }))
  const gains = new Map()
  for (const { voice } of ready) {
    if (gains.has(voice)) continue
    const own = ready.filter(item => item.voice === voice)
    const level = Math.sqrt(own.reduce((sum, item) => sum + powerOf(item.samples), 0) / own.reduce((sum, item) => sum + item.samples.length, 0))
    gains.set(voice, Math.min(LEVEL / level, PEAK / Math.max(...own.map(item => peakOf(item.samples)))))
  }
  let length = 0
  const times = ready.map(({ samples, before }) => {
    const start = length + Math.round((before ?? GAP) * RATE)
    length = start + samples.length
    return { start: start / RATE, end: length / RATE }
  })
  const all = new Float32Array(length)
  ready.forEach(({ samples, voice }, i) => all.set(samples.map(value => value * gains.get(voice)), Math.round(times[i].start * RATE)))
  return { samples: all, rate: RATE, times }
}
