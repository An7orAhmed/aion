export const VOICES = {
  en: ['Ryan', 'Aiden', 'Vivian', 'Serena'],
  bn: ['Arjun', 'Aditi', 'Tapan', 'Rashmi', 'Arnav', 'Riya']
}
export const TONES = {
  neutral: { en: 'Speak naturally, like a friendly person in a conversation.', bn: 'speaks in a neutral, natural conversational tone at a moderate pace' },
  happy: { en: 'Happy and warm, smiling while speaking.', bn: 'speaks in a happy, cheerful tone with an expressive voice at a moderate pace' },
  excited: { en: 'Very excited and full of energy, fast, with a rising pitch.', bn: 'speaks in a very happy, excited tone with a high pitch, very expressive, at a fast pace' },
  scared: { en: 'Terrified, voice shaking, breathing nervously, almost whispering.', bn: 'speaks with fear in a trembling, nervous, very expressive voice at a slightly fast pace' },
  surprised: { en: 'Shocked and surprised, as if it cannot be true.', bn: 'speaks in a surprised tone with a high pitch and a very expressive voice' },
  sad: { en: 'Sad and heavy hearted, slow and quiet, close to tears.', bn: 'speaks in a sad, low tone with an expressive voice at a slow pace' },
  disappointed: { en: 'Disappointed, sighing, letting the voice fall at the end.', bn: 'speaks in a sad, disappointed tone with a low pitch at a slow pace' },
  upset: { en: 'Upset and hurt, voice tense and close to breaking.', bn: 'speaks in an upset, angry and hurt tone with an expressive voice at a moderate pace' },
  angry: { en: 'Angry and loud, sharp and forceful.', bn: 'speaks with anger in a loud, very expressive voice at a fast pace' },
  calm: { en: 'Calm, soft and reassuring, slow and steady.', bn: 'speaks in a calm, soft, slightly monotone voice at a slow pace' },
  whisper: { en: 'Whispering very quietly, as if sharing a secret.', bn: 'speaks in a very quiet, whispering voice at a slow pace' }
}
const MAX_SCRIPT = 20000
const MAX_LINES = 200
const MAX_PAUSE = 10
const MAX_TAG = 120
const MAX_LINE = { en: 160, bn: 90 }
const BANGLA = /[\u0980-\u09ff]/
const SPOKEN = /[\p{L}\p{N}]/u

function pauseOf(value) {
  const seconds = Number(value)
  if (!value || !(seconds >= 0 && seconds <= MAX_PAUSE)) throw new Error(`A pause is 0 to ${MAX_PAUSE} seconds, like [pause 0.8]`)
  return seconds
}

function voiceOf(value) {
  const all = Object.values(VOICES).flat()
  const name = all.find(item => item.toLowerCase() === value.toLowerCase())
  if (!name) throw new Error(`No voice "${value}". Use ${all.join(', ')}`)
  return name
}

function splitLong(text, most) {
  if (text.length <= most) return [text]
  const start = text.slice(0, most + 1)
  const cut = [/^.*[.!?।](?=\s)/su, /^.*[,;:](?=\s)/su, /^.*\S(?=\s)/su].map(end => end.exec(start)?.[0].length).find(Boolean) || most
  return [text.slice(0, cut), ...splitLong(text.slice(cut).trim(), most)]
}

export function readScript(script) {
  if (script.length > MAX_SCRIPT) throw new Error(`A script has up to ${MAX_SCRIPT} characters, split it`)
  const lines = []
  const chosen = { en: VOICES.en[0], bn: VOICES.bn[0] }
  let tone = 'neutral'
  let before = null
  let scene = 0
  for (const part of script.split(/(\[[^\]\n]*\]|\n)/)) {
    const tag = /^\[(.*)\]$/.exec(part)?.[1].trim()
    if (tag === undefined) {
      const text = part.replace(/\s+/g, ' ').trim()
      if (/[[\]]/.test(text)) throw new Error('A tag has no closing ], or no opening [')
      if (!SPOKEN.test(text)) continue
      const language = BANGLA.test(text) ? 'bn' : 'en'
      for (const piece of splitLong(text, MAX_LINE[language]).filter(part => SPOKEN.test(part))) {
        lines.push({ text: piece, tone, language, voice: chosen[language], before: lines.length ? before : before ?? 0, scene })
        before = null
      }
      continue
    }
    const [word, ...rest] = tag.split(/\s+/)
    const value = rest.join(' ')
    if (/^pause$/i.test(word)) before = (before ?? 0) + pauseOf(value)
    else if (/^voice$/i.test(word)) {
      const name = voiceOf(value)
      chosen[VOICES.bn.includes(name) ? 'bn' : 'en'] = name
    } else if (/^scene$/i.test(tag)) scene += lines.length && lines.at(-1).scene === scene ? 1 : 0
    else {
      if (!tag || tag.length > MAX_TAG) throw new Error(`A tone has 1 to ${MAX_TAG} characters`)
      tone = Object.hasOwn(TONES, tag.toLowerCase()) ? tag.toLowerCase() : tag
    }
  }
  if (!lines.length) throw new Error('There is nothing to say in this script')
  if (lines.length > MAX_LINES) throw new Error(`A script has up to ${MAX_LINES} lines, split it`)
  return { lines }
}

export function styleOf({ tone, language, voice }) {
  const known = Object.hasOwn(TONES, tone) ? TONES[tone][language] : null
  if (language === 'en') return known || `Speak like this: ${tone}.`
  return `${voice} ${known || `speaks in a ${tone} tone with an expressive voice`}. The recording is of very high quality, with the voice sounding clear and very close up, without background noise.`
}
