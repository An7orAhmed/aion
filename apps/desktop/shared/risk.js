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
const RISKY = /\b(delete|remove|erase|discard|trash|uninstall|install|reset|restart|shut ?down|log ?out|sign ?out|quit|force|send|reply|post|publish|share|submit|upload|tweet|comment|forward|call|pay|buy|order|checkout|check ?out|purchase|subscribe|unsubscribe|donate|transfer|withdraw|deposit|book|confirm|accept|agree|approve|allow|authorize|grant|permission|connect|merge|push|commit|deploy|run|save|replace|move to|empty|block|report|follow|unfollow|join|leave|invite|apply)\b/i
const RISKY_BANGLA = /মুছ|ডিলিট|পাঠা|সেন্ড|পোস্ট|শেয়ার|জমা|কিন|অর্ডার|পেমেন্ট|পরিশোধ|নিশ্চিত|অনুমতি|সম্মত|বাতিল|লগ ?আউট|সাইন ?আউট|আনইনস্টল|ইনস্টল/
const ADDRESS = /address|url|ঠিকানা/i
const SEARCH = /search|find|filter|খুঁজ|অনুসন্ধান|সার্চ/i
const FREE_KEYS = new Set('tab shift+tab escape esc up down left right home end pageup pagedown shift+up shift+down cmd+a cmd+c cmd+f cmd+l cmd+t cmd+r cmd+z cmd+g cmd+[ cmd+] cmd+up cmd+down'.split(' '))
const NAMELESS_OK = new Set(['field', 'row', 'tab', 'arrow', 'slider', 'text', 'image'])

export function closedReason({ bundle, site = '' }, port) {
  if (CLOSED[bundle]) return CLOSED[bundle]
  const [, host, at] = site.match(/^(.*?)(?::(\d+))?$/)
  return LOCAL.test(host) && Number(at || 80) === port ? 'AION itself. Use the control tools' : null
}

export function isRisky(op, { bundle = '', kind = '', name = '' }, input = {}) {
  if (CAREFUL_APPS.has(bundle) && ['press', 'write', 'key', 'menu'].includes(op)) return true
  if (op === 'press') return RISKY.test(name) || RISKY_BANGLA.test(name) || (!name && !NAMELESS_OK.has(kind))
  if (op === 'write') return Boolean(input.enter) && (ADDRESS.test(name) || !SEARCH.test(name))
  if (op === 'key') return !FREE_KEYS.has(input.keys.toLowerCase().replace(/\s/g, ''))
  if (op === 'menu') return RISKY.test(input.path) || RISKY_BANGLA.test(input.path)
  return false
}
