export const modelId = model => String(model || '').replace(/^.*\//, '').replace(/-\d{8}$/, '').replace(/\[.*\]$/, '')

export function matchPrice({ custom, defaults }, model) {
  const id = modelId(model)
  const exact = custom?.[model] || custom?.[id] || defaults[id]
  if (exact) return exact
  const prefix = Object.keys(defaults).filter(key => id.startsWith(key)).sort((a, b) => b.length - a.length)[0]
  return prefix ? defaults[prefix] : null
}
