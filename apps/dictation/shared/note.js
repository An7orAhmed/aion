const BANGLA = /[\u0980-\u09ff]/
const NOTE = '[Dictated in Bangla, words can be misheard. Go by the meaning, ask only if it changes the work.]'

export const isBangla = text => BANGLA.test(text)
export const withSpokenNote = (prompt, isSpoken) => isSpoken && isBangla(prompt) ? `${prompt}\n\n${NOTE}` : prompt
