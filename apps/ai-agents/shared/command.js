const NAMES = {
  home: ['home', 'হোম'],
  ai: ['ai', 'agents', 'এআই', 'এজেন্ট', 'এজেন্টস'],
  business: ['business', 'বিজনেস', 'ব্যবসা'],
  studio: ['studio', 'স্টুডিও'],
  backups: ['backups', 'backup', 'ব্যাকআপ', 'ব্যাকআপস'],
  settings: ['settings', 'setting', 'সেটিংস', 'সেটিং']
}
const CALL = /^(?:(?:hey|ok|please|aion|হেই|আইওন|এআইওন|আয়ন|আয়ন|প্লিজ)[\s,]+)+/
const ENGLISH = /^(?:open|go to|show(?: me)?)(?: the)? (.+?)(?: page)?(?: please)?$/
const BANGLA = /^(.+?)(?: (?:পেজ|page) ?(?:টা|টি|ে|এ)?)? (?:খোলো|খোল|খুলো|খুলুন|খুলে দাও|(?:ওপেন|open) (?:করো|কর|করে দাও)|দেখাও|যাও|চলো)$/
const ENDING = / ?(?:টা|টি|এ|ে|য়|য়)$/

export function pageCommand(text, pages) {
  const plain = String(text || '').normalize('NFC').toLowerCase().replace(/[.!?।,\s]+$/, '').trim().replace(CALL, '')
  const said = (ENGLISH.exec(plain) || BANGLA.exec(plain))?.[1]
  if (!said) return null
  const words = [said, said.replace(ENDING, '')]
  return pages.find(id => (NAMES[id] || [id]).some(name => words.includes(name.normalize('NFC')))) || null
}
