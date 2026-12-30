import { isBangla } from './note.js'

const MAX_WORDS = 3000
const ENOUGH = 0.5
const words = new Set()
const banglaWords = text => text.split(/[\s।,.!?]+/).filter(isBangla)

export function rememberDictated(text) {
  for (const word of banglaWords(text)) {
    words.delete(word)
    words.add(word)
  }
  for (const word of words) {
    if (words.size <= MAX_WORDS) break
    words.delete(word)
  }
}

export function wasDictated(text) {
  const written = banglaWords(text)
  return written.length > 0 && written.filter(word => words.has(word)).length / written.length >= ENOUGH
}
