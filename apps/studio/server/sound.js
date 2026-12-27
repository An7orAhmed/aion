const RATE = 48000
const GAPS = [[/(\.\.\.|…)$/, 0.7], [/\?$/, 0.55], [/[।.!]$/, 0.4], [/[,;:]$/, 0.2]]
const PLAIN_GAP = 0.3
const NEW_SCENE = 0.25
const NEW_TONE = 0.12
const BREATH = 0.15
const LONG_LINE = 90
const EVEN = 0.5
const WEB_LEVEL = -16.5
const MOST_LIFT = 14
const EDGE = 0.03
const FADE = 0.008
const QUIET = 0.012
const LEVEL = 0.1
const PEAK = 0.89

const peakOf = samples => samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0)
const powerOf = samples => samples.reduce((sum, value) => sum + value * value, 0)
const loudnessOf = samples => Math.sqrt(powerOf(samples) / samples.length)

function gapBetween(last, next) {
  if (!last) return 0
  const text = last.text?.trim() ?? ''
  const base = GAPS.find(([end]) => end.test(text))?.[1] ?? PLAIN_GAP
  return base + BREATH * Math.min(1, text.length / LONG_LINE) + (last.scene === next.scene ? 0 : NEW_SCENE) + (last.tone === next.tone ? 0 : NEW_TONE)
}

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
    const part = at - low
    const [a, b, c, d] = [samples[low - 1] ?? samples[low], samples[low], samples[low + 1] ?? samples[low], samples[low + 2] ?? samples[low]]
    return b + 0.5 * part * (c - a + part * (2 * a - 5 * b + 4 * c - d + part * (3 * (b - c) + d - a)))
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

export function liftOf(samples) {
  const loud = 20 * Math.log10(loudnessOf(samples) || 1)
  return Math.min(MOST_LIFT, Math.max(0, WEB_LEVEL - loud))
}

export function joinClips(clips) {
  const ready = clips.map(({ samples, rate, ...rest }) => ({ ...rest, samples: fade(resample(trimQuiet(samples, rate), rate)) }))
  for (const voice of new Set(ready.map(item => item.voice))) {
    const own = ready.filter(item => item.voice === voice && item.tone !== 'whisper')
    const levels = own.map(({ samples }) => loudnessOf(samples)).sort((a, b) => a - b)
    const usual = levels[levels.length >> 1]
    for (const item of own) {
      const gain = (usual / loudnessOf(item.samples)) ** EVEN
      item.samples = item.samples.map(value => value * gain)
    }
  }
  const gains = new Map()
  for (const { voice } of ready) {
    if (gains.has(voice)) continue
    const own = ready.filter(item => item.voice === voice)
    const level = Math.sqrt(own.reduce((sum, item) => sum + powerOf(item.samples), 0) / own.reduce((sum, item) => sum + item.samples.length, 0))
    gains.set(voice, Math.min(LEVEL / level, PEAK / Math.max(...own.map(item => peakOf(item.samples)))))
  }
  let length = 0
  const times = ready.map((item, i) => {
    const { samples, before } = item
    const start = length + Math.round((before ?? gapBetween(ready[i - 1], item)) * RATE)
    length = start + samples.length
    return { start: start / RATE, end: length / RATE }
  })
  const all = new Float32Array(length)
  ready.forEach(({ samples, voice }, i) => all.set(samples.map(value => value * gains.get(voice)), Math.round(times[i].start * RATE)))
  return { samples: all, rate: RATE, times }
}
