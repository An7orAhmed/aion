export function readLicense(name) {
  const word = String(name ?? '').toLowerCase().replace(/[\s_]+/g, '-')
  if (/^(cc0|cc-?zero|cc0-1\.0|cc-0)$/.test(word)) return { name: 'CC0', credit: false }
  if (/^(pd|pdm|public-domain|pd-.+)$/.test(word)) return { name: 'Public domain', credit: false }
  const by = /^(?:cc-)?by(?:-(\d\.\d))?$/.exec(word)
  return by ? { name: `CC BY${by[1] ? ` ${by[1]}` : ''}`, credit: true } : null
}
