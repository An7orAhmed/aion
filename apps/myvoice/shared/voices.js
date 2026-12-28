export const AI_VOICES = [
  { name: 'Arjun', language: 'bn', who: 'man' },
  { name: 'Aditi', language: 'bn', who: 'woman' },
  { name: 'Tapan', language: 'bn', who: 'man' },
  { name: 'Rashmi', language: 'bn', who: 'woman' },
  { name: 'Arnav', language: 'bn', who: 'man' },
  { name: 'Riya', language: 'bn', who: 'woman' },
  { name: 'Ryan', language: 'en', who: 'man' },
  { name: 'Aiden', language: 'en', who: 'man' },
  { name: 'Vivian', language: 'en', who: 'woman' },
  { name: 'Serena', language: 'en', who: 'woman' }
]
export const FIRST = { id: 'me', name: 'Me' }
export const MAX_NAME = 24

const NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ]*$/u

export const sameName = (one, other) => one.normalize('NFC').toLowerCase() === other.normalize('NFC').toLowerCase()

export function readName(value, taken = []) {
  const name = String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim()
  if (!NAME.test(name) || name.length > MAX_NAME) throw new Error(`A voice name is 1 to ${MAX_NAME} letters and numbers`)
  if ([...AI_VOICES, FIRST, ...taken].some(voice => sameName(voice.name, name))) throw new Error(`There is a voice "${name}" already`)
  return name
}
