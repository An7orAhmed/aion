const PATTERNS = [
  ['Private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g],
  ['AWS key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/g],
  ['AI service key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/g],
  ['Google key', /\bAIza[0-9A-Za-z_-]{35}(?![\w-])/g],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/g],
  ['Stripe key', /\b[sr]k_live_[A-Za-z0-9]{20,}/g],
  ['Telegram token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}(?![\w-])/g],
  ['Facebook token', /\bEAA[A-Za-z0-9]{60,}/g],
  ['Login in a link', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`${}<>]+:[^\s:/@'"`${}<>]{4,}@[^\s'"`]+/gi],
  ['Password', /(?:password|passwd|api_?key|secret|access_?token|wifi_?pass|psk)["']?\s*(?:[:=]|\s)\s*["']([^"'\s$<>{}]{8,})["']/gi]
]
const SAMPLE = /your|example|placeholder|change.?me|xxxx|\*\*\*|dummy|sample|redacted/i

const SETTING_NAME = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/

const PRIVATE_FILE = /(^|\/)(\.env(\.(?!example|sample|template)[^/]*)?|id_(rsa|ed25519|ecdsa)|credentials\.json|[^/]+\.(pem|p12|pfx|jks|keystore))$/i

export const isPrivateFile = file => PRIVATE_FILE.test(file)

const mask = text => `${text.slice(0, 4)}… (${text.length} characters)`

export function secretsIn(text) {
  const found = []
  for (const [kind, pattern] of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const value = match[1] || match[0]
      if (SAMPLE.test(value) || match[1] && SETTING_NAME.test(value)) continue
      const line = text.slice(0, match.index).split('\n').length
      if (!found.some(item => item.line === line)) found.push({ kind, line, value: mask(value) })
    }
  }
  return found.sort((a, b) => a.line - b.line)
}
