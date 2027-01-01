const CLOSED = {
  'local.aion.desktop': 'AION itself. Use the control tools',
  'local.aion.control': 'AION itself. Use the control tools',
  'com.apple.keychainaccess': 'a password app',
  'com.apple.Passwords': 'a password app',
  'com.1password.1password': 'a password app',
  'com.agilebits.onepassword7': 'a password app',
  'com.bitwarden.desktop': 'a password app',
  'org.keepassxc.keepassxc': 'a password app',
  'com.lastpass.LastPass': 'a password app',
  'com.dashlane.dashlanephonefinal': 'a password app',
  'com.apple.SecurityAgent': 'a system question for the user',
  'com.apple.UserNotificationCenter': 'a system question for the user',
  'com.apple.Terminal': 'a terminal. Run commands in your own shell',
  'com.googlecode.iterm2': 'a terminal. Run commands in your own shell',
  'dev.warp.Warp-Stable': 'a terminal. Run commands in your own shell',
  'com.mitchellh.ghostty': 'a terminal. Run commands in your own shell',
  'net.kovidgoyal.kitty': 'a terminal. Run commands in your own shell',
  'org.alacritty': 'a terminal. Run commands in your own shell'
}
const CAREFUL_APPS = new Set(['com.apple.systempreferences'])
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|aion\.local)$/
const RISKY = /\b(delete|remove|erase|discard|trash|empty|uninstall|install|reset|restart|shut ?down|log ?out|sign ?out|force|send|post|publish|share|submit|upload|tweet|comment|call|pay|buy|order|checkout|check ?out|purchase|subscribe|unsubscribe|donate|transfer|withdraw|deposit|book|confirm|accept|agree|approve|allow|authorize|grant|permission|merge|push|commit|deploy|replace|block|leave|invite)\b/i
const DANGER = /\b(delete|remove|erase|discard|trash|empty|uninstall|reset|pay|buy|order|checkout|check ?out|purchase|subscribe|donate|transfer|withdraw|deposit)\b/i
const DANGER_BANGLA = /মুছ|ডিলিট|আনইনস্টল|কিন|অর্ডার|পেমেন্ট|পরিশোধ/
const RISKY_BANGLA = /মুছ|ডিলিট|পাঠা|সেন্ড|পোস্ট|শেয়ার|জমা|কিন|অর্ডার|পেমেন্ট|পরিশোধ|নিশ্চিত|অনুমতি|সম্মত|লগ ?আউট|সাইন ?আউট|আনইনস্টল|ইনস্টল/
const GOES = /search|find|filter|address|url|খুঁজ|অনুসন্ধান|সার্চ|ঠিকানা/i
const NOT_AN_ACT = new Set(['field', 'row', 'tab', 'arrow', 'slider', 'text', 'image'])
const LONG_LINK = 5
const MODIFIERS = { command: 'cmd', option: 'alt', control: 'ctrl' }

export function closedReason({ bundle, site = '' }, port) {
  if (CLOSED[bundle]) return CLOSED[bundle]
  const [, host, at] = site.match(/^(.*?)(?::(\d+))?$/)
  return LOCAL.test(host) && Number(at || 80) === port ? 'AION itself. Use the control tools' : null
}

const isRiskyName = name => RISKY.test(name) || RISKY_BANGLA.test(name)
const isStory = (kind, name) => ['link', 'row', 'text'].includes(kind) && name.split(/\s+/).length > LONG_LINK

function isRiskyPress({ bundle = '', kind = '', name = '' }) {
  if (CAREFUL_APPS.has(bundle) && !NOT_AN_ACT.has(kind)) return true
  if (!name) return !NOT_AN_ACT.has(kind)
  return !isStory(kind, name) && isRiskyName(name)
}

function isRiskyKey({ bundle, focus }, keys) {
  const parts = keys.toLowerCase().split('+').map(part => part.trim())
  const key = parts.pop()
  const held = parts.map(part => MODIFIERS[part] || part)
  const isStrong = held.some(part => part !== 'shift')
  if (key === 'enter' || key === 'return') {
    if (isStrong || !focus) return true
    if (focus.kind === 'field') return !held.length && !GOES.test(focus.name)
    return isRiskyPress({ bundle, ...focus })
  }
  if (key === 'space') return isStrong || !focus || (focus.kind !== 'field' && isRiskyPress({ bundle, ...focus }))
  if (key === 'delete' || key === 'backspace') return focus?.kind !== 'field'
  if (key === 'q') return held.length > 1
  return key === 'd' && held.includes('cmd') && held.includes('shift')
}

export function isRisky(op, target, input = {}) {
  if (op === 'file') return true
  if (op === 'press') return isRiskyPress(target)
  if (op === 'write') return CAREFUL_APPS.has(target.bundle) || (Boolean(input.enter) && !GOES.test(target.name || ''))
  if (op === 'key') return isRiskyKey(target, input.keys)
  return op === 'menu' && isRiskyName(input.path)
}

export function isDangerous(op, target, input = {}) {
  if (!isRisky(op, target, input)) return false
  if (CAREFUL_APPS.has(target.bundle)) return true
  const text = { press: target.name, key: target.focus?.name, menu: input.path, write: target.name }[op] || ''
  const isDeleteKey = op === 'key' && /(delete|backspace)$/i.test(input.keys.trim()) && target.focus?.kind !== 'field'
  return isDeleteKey || DANGER.test(text) || DANGER_BANGLA.test(text)
}
