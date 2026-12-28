const FRAME_S = 0.03
const QUIET = 0.012
const CLIPPED = 0.985
const CLIPPED_SHARE = 0.001
const SHORTEST = 0.45
const LONGEST = 2.6
const MOST_NOISE_DB = -22
const LOW = 0.05
const HIGH = 0.9

const loudness = samples => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length)

export function judge({ samples, rate }, wanted) {
  const size = Math.round(rate * FRAME_S)
  const levels = Array.from({ length: Math.floor(samples.length / size) }, (_, i) => loudness(samples.subarray(i * size, (i + 1) * size))).sort((a, b) => a - b)
  const seconds = Math.round(samples.length / rate * 10) / 10
  const speech = levels[Math.floor(levels.length * HIGH)] ?? 0
  const room = levels[Math.floor(levels.length * LOW)] ?? 0
  const clipped = samples.reduce((count, value) => count + (Math.abs(value) >= CLIPPED), 0)
  const problem = [
    ['short', seconds < wanted * SHORTEST],
    ['long', seconds > wanted * LONGEST + 2],
    ['quiet', speech < QUIET],
    ['loud', clipped > samples.length * CLIPPED_SHARE]
  ].find(([, isBad]) => isBad)?.[0] ?? null
  return { seconds, problem, warning: !problem && 20 * Math.log10((room || 1e-6) / speech) > MOST_NOISE_DB ? 'noisy' : null }
}
