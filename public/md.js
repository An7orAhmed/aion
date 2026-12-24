import { esc } from './core.js'
import { icon } from './icons.js'

const safeUrl = url => /^(https?:|mailto:|#)/i.test(url) ? url : '#'

const FILE_EXT_RX = /\.(?:[cm]?[jt]sx?|json[5c]?|css|scss|less|html?|xml|svg|md|mdx|markdown|py|pyi|sh|bash|zsh|rs|go|c|h|cc|cpp|hpp|cs|java|kt|kts|swift|dart|rb|php|sql|lua|ya?ml|toml|ini|cfg|conf|env|txt|csv|vue|svelte|astro|graphql|gql|proto|dockerfile|makefile|plist|gradle|zig)$/i

function parseFileRef(raw) {
  let s = String(raw || '').trim()
  if (!s) return null
  if (/^(https?:|mailto:|javascript:|data:|#)/i.test(s)) return null
  let isFileUri = false
  if (/^file:\/\//i.test(s)) {
    isFileUri = true
    s = s.replace(/^file:\/\//i, '')
    try { s = decodeURIComponent(s) } catch {}
  }
  let line = 0
  const hashLine = s.match(/#L(\d+)(?:-L?\d+)?$/i)
  if (hashLine) {
    line = Number(hashLine[1]) || 0
    s = s.slice(0, -hashLine[0].length)
  } else {
    const colonLine = s.match(/:(\d+)(?::\d+)?(?:-\d+)?$/)
    if (colonLine) {
      line = Number(colonLine[1]) || 0
      s = s.slice(0, -colonLine[0].length)
    }
  }
  if (!s || /\s/.test(s)) return null
  if (isFileUri) return { path: s, line }
  if ((s.startsWith('/') || s.startsWith('~/') || s.startsWith('./') || s.startsWith('../') || s.includes('/')) && FILE_EXT_RX.test(s)) {
    return { path: s, line }
  }
  return null
}

function inline(text) {
  const codes = []
  let out = esc(text).replace(/`([^`\n]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`)
  out = out
    .replace(/!?\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const ref = parseFileRef(url)
      if (ref) return `<a href="#" class="md-file-ref" data-file-ref="${esc(ref.path)}"${ref.line ? ` data-file-line="${ref.line}"` : ''} title="Open ${esc(ref.path)} in new window">${label}</a>`
      return `<a href="${safeUrl(url)}" target="_blank" rel="noopener">${label}</a>`
    })
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<b>${a || b}</b>`)
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)|(^|\W)_([^_\n]+)_(?!\w)/g, (_, p1, a, p2, b) => `${p1 ?? p2}<i>${a || b}</i>`)
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => {
    const raw = codes[i]
    const ref = parseFileRef(raw)
    if (ref) return `<code class="md-file-ref" data-file-ref="${esc(ref.path)}"${ref.line ? ` data-file-line="${ref.line}"` : ''} title="Open ${esc(ref.path)} in new window">${raw}</code>`
    return `<code>${raw}</code>`
  })
}

const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())

export function md(src) {
  const lines = String(src || '').replace(/\r/g, '').split('\n')
  const html = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const fence = line.match(/^\s*(```|~~~)\s*([\w+-]*)/)
    if (fence) {
      const code = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) code.push(lines[i++])
      i++
      html.push(`<pre class="md-code"${fence[2] ? ` data-lang="${esc(fence[2])}"` : ''}><code>${esc(code.join('\n'))}</code></pre>`)
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const head = line.match(/^(#{1,6})\s+(.*)/)
    if (head) {
      const level = Math.min(6, head[1].length + 2)
      html.push(`<h${level}>${inline(head[2])}</h${level}>`)
      i++
      continue
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      html.push('<hr>')
      i++
      continue
    }
    if (line.includes('|') && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) {
      const top = cells(line)
      const rows = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]))
      html.push(`<div class="md-table"><table><thead><tr>${top.map(c => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map(c => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (/^\s*>/.test(line)) {
      const quote = []
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''))
      html.push(`<blockquote>${md(quote.join('\n'))}</blockquote>`)
      continue
    }
    const item = /^\s*([-*+]|\d+[.)])\s+(.*)/
    if (item.test(line)) {
      const ordered = /^\s*\d/.test(line)
      const items = []
      while (i < lines.length && item.test(lines[i])) {
        const text = lines[i++].match(item)[2]
        const task = text.match(/^\[([ xX])\]\s+(.*)/)
        items.push(task ? `<li class="task">${icon(task[1] === ' ' ? 'square' : 'checkbox')} ${inline(task[2])}</li>` : `<li>${inline(text)}</li>`)
      }
      const tag = ordered ? 'ol' : 'ul'
      html.push(`<${tag}>${items.join('')}</${tag}>`)
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !/^(\s*(```|~~~|#{1,6}\s|>|[-*+]\s|\d+[.)]\s))/.test(lines[i])) para.push(inline(lines[i++]))
    if (!para.length) para.push(inline(lines[i++]))
    html.push(`<p>${para.join('<br>')}</p>`)
  }
  return html.join('')
}
