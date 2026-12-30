const CALLED = /^\W*(?:(?:hey|hay|hi|hello|ok(?:ay)?|pay)\W+a\W?i\W?o\W?n\b|a\W?i\W?o\W?n\W*$)/i
const NO_CALL = /^\W*(?:(?:and|the|so|but|we|to|in|it|my|was|for)\b|(?:hey|hi|hello)\W+(?!ch|k\W)[b-df-gj-np-tvxz])/i
const GREETING = /^(?:hey|hay|he|hi|hello|ok|okay|হে|হেই|হেয়|এই|হাই|হ্যালো|ওকে|ও|এ)$/i
const SPELLED = /^(?:(?:k\W)?a\W?(?:i\W?)?o\W?n|i\W?o\W?n)(?![a-z])/i
const TWO_WORDS = /^(?:(?:i|eye|ai|a)[\s,.'-]+(?:own|on|john|am on|m on|ion)(?![a-z])|(?:আই|এআই|এ আই|এ)[\s,-]+(?:অন|ওন|ইয়ন|আয়ন|ইওন|আইওন)(?![\u0980-\u09ff]))/i
const ONE_WORD = /^(?:[aei][a-z']*|[অআইঈএঐওয়য][\u0980-\u09ff]*)/i
const BANGLA_NAME = /^(?:এ ?আই ?ওন|আইওন|আয়ন|আইয়ন)(?![\u0980-\u09ff])/
const EDGE = /^[\s,.!?।:;-]+/
const NEW_CHAT = /^(?:new chat|নতুন (?:chat|চ্যাট))(?![a-z\u0980-\u09ff])[\s,.:।]*/i

export const PROMPT = 'Hey AION, open the page. Hey Ryan, how are you?'
export const isCalled = text => CALLED.test(text)
export const couldBeCall = text => /[a-z]/i.test(text) && !NO_CALL.test(text)

export function orderOf(said) {
  let rest = said.normalize('NFC').trim().replace(EDGE, '')
  const [first = ''] = rest.split(/[\s,.!?।-]+/)
  const isGreeted = GREETING.test(first) && !SPELLED.test(rest)
  if (isGreeted) rest = rest.slice(first.length).replace(EDGE, '')
  const name = SPELLED.exec(rest) || TWO_WORDS.exec(rest) || BANGLA_NAME.exec(rest) || (isGreeted ? ONE_WORD.exec(rest) : null)
  return rest.slice(name?.[0].length || 0).replace(EDGE, '').trim()
}

export function splitNewChat(text) {
  const [start] = NEW_CHAT.exec(text) || []
  return start && text.length > start.length ? { isNew: true, text: text.slice(start.length) } : { isNew: false, text }
}
