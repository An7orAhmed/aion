const LOWEST = 0.4
const HIGHEST = 0.5
const SLACK = 0.08

const unit = voice => {
  const size = Math.hypot(...voice)
  return voice.map(value => value / size)
}
const middle = voices => unit(voices[0].map((_, i) => voices.reduce((sum, voice) => sum + voice[i], 0)))
export const likeness = (one, other) => one.reduce((sum, value, i) => sum + value * other[i], 0)

export function learnVoice(voices) {
  const alone = voices.map((voice, i) => likeness(voice, middle(voices.filter((_, at) => at !== i))))
  const least = Math.min(...alone)
  if (least < LOWEST) throw new Error('The lines sound like different voices. Try again in a quiet room')
  return { voice: middle(voices), limit: Math.max(LOWEST, Math.min(HIGHEST, least - SLACK)) }
}
export const isSameVoice = (known, voice) => likeness(known.voice, voice) >= known.limit
