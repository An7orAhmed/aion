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

const plainOf = text => String(text || '').normalize('NFC').toLowerCase().replace(/[.!?।,\s]+$/, '').trim().replace(CALL, '')

export function pageCommand(text, pages) {
  const plain = plainOf(text)
  const said = (ENGLISH.exec(plain) || BANGLA.exec(plain))?.[1]
  if (!said) return null
  const words = [said, said.replace(ENDING, '')]
  return pages.find(id => (NAMES[id] || [id]).some(name => words.includes(name.normalize('NFC')))) || null
}

const CHAT = '(?: ?(?:the |this )?(?:chat|session|চ্যাট)(?: ?টা)?)?'
const DO = '(?: (?:করো|কর|করে দাও|দাও|নাও|please))?'
const CHAT_COMMANDS = [
  { name: 'fresh', done: 'Fresh start ready', said: `(?:start )?${CHAT}(?: ?)(?:fresh|ফ্রেশ)(?: ?(?:start|স্টার্ট|শুরু))?${CHAT}${DO}` },
  { name: 'compact', done: 'Compacting', said: `${CHAT} ?(?:compact|কম্প্যাক্ট|কমপ্যাক্ট|কম্পেক্ট|কমপেক্ট|কম্প্যাক্ট)${CHAT}${DO}` },
  { name: 'clear', done: 'Chat cleared', said: `${CHAT} ?(?:clear|ক্লিয়ার|ক্লিয়ার)${CHAT}${DO}` }
].map(({ said, ...command }) => ({ ...command, pattern: new RegExp(`^${said.normalize('NFC')}$`) }))

export function chatCommand(text) {
  const plain = plainOf(text)
  return CHAT_COMMANDS.find(({ pattern }) => pattern.test(plain)) || null
}
