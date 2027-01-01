const SECTION = /^(?:#{1,3}\s*)?(?:\*\*)?(TITLE|DESCRIPTION|TAGS|HASHTAGS|FACEBOOK|LINKEDIN)(?:\*\*)?\s*:?$/i
const INLINE = /^(TITLE|DESCRIPTION|TAGS|HASHTAGS|FACEBOOK|LINKEDIN)\s*:\s*(.+)$/

function splitTags(text, prefix = '') {
  const seen = new Set()
  const out = []
  for (const part of text.split(/[\n,]+/)) {
    const clean = part.trim().replace(/^#+/, '').trim()
    if (!clean) continue
    const value = prefix ? `${prefix}${clean}` : clean
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
  }
  return out
}

export function metaFileOf(work) {
  const main = work?.video || work?.audio
  if (!main || !Array.isArray(work.files)) return null
  const candidate = main.name.replace(/\.[^.]+$/, '.txt')
  return work.files.includes(candidate) ? candidate : null
}

export function parseMeta(raw) {
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim()
  if (!text) return { title: '', description: '', tags: [], hashtags: [] }
  const buckets = { title: [], description: [], tags: [], hashtags: [], facebook: [], linkedin: [] }
  let current = null
  let found = false
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    const head = trimmed.match(SECTION)
    if (head) {
      current = head[1].toLowerCase()
      found = true
      continue
    }
    const inline = trimmed.match(INLINE)
    if (inline) {
      current = inline[1].toLowerCase()
      found = true
      buckets[current].push(inline[2].trim())
      continue
    }
    if (current) buckets[current].push(line)
  }
  if (!found) return { title: '', description: text, tags: [], hashtags: [] }
  const title = buckets.title.map(line => line.trim()).filter(Boolean).join(' ')
  const description = buckets.description.join('\n').trim()
  const tags = splitTags(buckets.tags.join('\n'))
  const hashtags = splitTags(buckets.hashtags.join('\n').replace(/\s+#/g, ',#'), '#')
  const posts = ['facebook', 'linkedin'].map(site => [site, buckets[site].join('\n').trim()]).filter(([, post]) => post)
  return { title, description, tags, hashtags, ...Object.fromEntries(posts) }
}

export const hasMeta = meta => Boolean(meta && (meta.title || meta.description || meta.tags?.length || meta.hashtags?.length))
