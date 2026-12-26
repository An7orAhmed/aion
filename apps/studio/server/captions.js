const letters = new Intl.Segmenter()
const PAUSES = [[/[.!?।]["')\]]*$/, 5], [/[,;:–—]$/, 3]]
const weightOf = word => 1 + [...letters.segment(word)].length + (PAUSES.find(([mark]) => mark.test(word))?.[1] || 0)

export const wordsOf = text => text.trim().split(/\s+/)

export function wordAt({ text, start, end }, time) {
  const weights = wordsOf(text).map(weightOf)
  const place = (time - start) / (end - start) * weights.reduce((sum, weight) => sum + weight, 0)
  let passed = 0
  const at = weights.findIndex(weight => (passed += weight) > place)
  return at < 0 ? weights.length - 1 : at
}
