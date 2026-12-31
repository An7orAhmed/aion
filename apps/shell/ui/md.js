import { esc } from './core.js'
import { icon } from './icons.js'
import { detectLang, highlightLines } from './editor.js'

const safeUrl = url => /^(https?:|mailto:|#)/i.test(url) ? url : '#'

const FILE_EXT_RX = /\.(?:[cm]?[jt]sx?|json[5c]?|css|scss|less|html?|xml|svg|md|mdx|markdown|py|pyi|sh|bash|zsh|rs|go|c|h|cc|cpp|hpp|cs|java|kt|kts|swift|dart|rb|php|sql|lua|ya?ml|toml|ini|cfg|conf|env|txt|csv|vue|svelte|astro|graphql|gql|proto|dockerfile|makefile|plist|gradle|zig|ino|ipynb|log|tsv|png|jpe?g|gif|webp|avif|bmp|ico|heic|tiff?|mp4|m4v|mov|webm|mkv|avi|mp3|wav|m4a|aac|ogg|flac|opus|pdf|docx?|rtf|odt|pptx|xls[xm]|ahsch|ahpcb|ahcase|stl|3mf|step|zip)$/i
const PLAIN = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" }
const unescape = html => html.replace(/&(?:amp|lt|gt|quot|#39);/g, mark => PLAIN[mark])
const SPACED_PATH = /^(?:\/|~\/)(?!.*\s(?:-|\/|~\/|\||&|>|<))/

function parseFileRef(raw, { isLink = false } = {}) {
  let s = unescape(String(raw || '')).trim()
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
  if (!isFileUri && /%[\da-f]{2}/i.test(s)) try { s = decodeURIComponent(s) } catch {}
  if (!s || /\s/.test(s) && !(isLink ? /^~?\//.test(s) : SPACED_PATH.test(s))) return null
  if (isFileUri) return { path: s, line }
  if ((s.startsWith('/') || s.startsWith('~/') || s.startsWith('./') || s.startsWith('../') || s.includes('/')) && FILE_EXT_RX.test(s)) {
    return { path: s, line }
  }
  return null
}

const BARE_URL = /(^|[\s(])(https?:\/\/(?:(?!&(?:quot|#39|lt|gt);)[^\s<*\u0000])+)/g

const BARE_PATH = /(^|[\s(\[“:=]|&quot;|&#39;)((?:~\/|\/(?!\/))(?:(?!&(?:quot|#39|lt|gt);)[^\s<*`"'|\u0000])+)/g

const linkBare = (html, keep = kept => kept) => html.replace(BARE_PATH, (whole, before, found) => {
  const path = found.replace(/[.,;:!?)\]”]+$/, '')
  const ref = parseFileRef(path)
  return ref ? `${before}${keep(`<a href="#" class="md-file-ref" ${refAttrs(ref)}>${path}</a>`)}${found.slice(path.length)}` : whole
})

export const linkPaths = text => linkBare(esc(text))

const refAttrs = ref => `data-file-ref="${esc(ref.path)}"${ref.line ? ` data-file-line="${ref.line}"` : ''} title="Open ${esc(ref.path)}"`

function codeHtml(raw) {
  const ref = parseFileRef(raw)
  if (ref) return `<code class="md-file-ref" ${refAttrs(ref)}>${raw}</code>`
  return `<code>${raw}</code>`
}

function inline(text, options) {
  const kept = []
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`
  const restore = html => html.replace(/\u0000(\d+)\u0000/g, (_, i) => restore(kept[i]))
  const link = (open, label) => `${keep(open)}${label}${keep('</a>')}`
  const out = esc(text)
    .replace(/`([^`\n]+)`/g, (_, code) => keep(codeHtml(code)))
    .replace(/(?<!\\)!\[([^\]]*)\]\(([^)\s\u0000]+)\)/g, (whole, label, url) => {
      const src = options.image?.(url)
      return src ? keep(`<img src="${src}" alt="${restore(label).replace(/<[^>]*>/g, '')}" loading="lazy">`) : whole
    })
    .replace(/(?<!\\)!?\[([^\]]+)\]\((?:&lt;([^\n\u0000]+?)&gt;|([^)\s\u0000]+))\)/g, (_, label, spaced, plain) => {
      const url = spaced || plain
      const ref = parseFileRef(url, { isLink: true })
      if (ref) return link(`<a href="#" class="md-file-ref" ${refAttrs(ref)}>`, label)
      return link(`<a href="${safeUrl(url)}" target="_blank" rel="noopener">`, label)
    })
    .replace(BARE_URL, (_, before, found) => {
      const url = found.replace(/[.,;:!?)]+$/, '')
      return `${before}${keep(`<a href="${url}" target="_blank" rel="noopener">${url}</a>`)}${found.slice(url.length)}`
    })
    .replace(BARE_PATH, whole => linkBare(whole, keep))
    .replace(/\\([\\*_~#\[\]()!.+-])/g, (_, char) => keep(char))
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_, a, b) => `<b>${a || b}</b>`)
    .replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)|(^|\W)_([^_\n]+)_(?!\w)/g, (_, p1, a, p2, b) => `${p1 ?? p2}<i>${a || b}</i>`)
    .replace(/~~([^~]+)~~/g, '<s>$1</s>')
  return restore(out)
}

const cells = row => row.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())

const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/
const TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const isTable = (lines, i) => lines[i].includes('|') && (lines[i + 1] || '').includes('-') && TABLE_RULE.test(lines[i + 1])

const LANG_EXT = { javascript: 'js', typescript: 'ts', python: 'py', shell: 'sh', console: 'sh', ruby: 'rb', rust: 'rs', golang: 'go', kotlin: 'kt', csharp: 'cs', 'c++': 'cpp', arduino: 'cpp', ino: 'cpp' }

function codeBlock(text, name, options) {
  const lang = options.highlight && name ? detectLang(`x.${LANG_EXT[name.toLowerCase()] || name}`) : null
  return `<pre class="md-code"${name ? ` data-lang="${esc(name)}"` : ''}><code>${lang ? highlightLines(text, lang).join('\n') : esc(text)}</code></pre>`
}

const ITEM = /^\s*([-*+]|\d+[.)])\s+(.*)/
const isOrdered = line => /^\s*\d/.test(line)
const indentOf = line => line.match(/^\s*/)[0].replace(/\t/g, '    ').length

function nextFilled(lines, i) {
  while (i < lines.length && !lines[i].trim()) i++
  return i
}

function dedent(lines) {
  const depth = Math.min(...lines.filter(line => line.trim()).map(indentOf))
  return lines.map(line => ' '.repeat(Math.max(0, indentOf(line) - depth)) + line.trimStart()).join('\n')
}

function listBlock(lines, start, options) {
  const base = indentOf(lines[start])
  const ordered = isOrdered(lines[start])
  const isInside = i => i < lines.length && indentOf(lines[i]) > base + 1
  const items = []
  let i = start
  while (i < lines.length) {
    const at = nextFilled(lines, i)
    if (!ITEM.test(lines[at] || '') || isOrdered(lines[at]) !== ordered || RULE.test(lines[at])) break
    const text = lines[at].match(ITEM)[2]
    const inner = []
    i = at + 1
    while (isInside(nextFilled(lines, i))) inner.push(lines[i++])
    const nested = inner.length ? render(dedent(inner), options) : ''
    const task = text.match(/^\[([ xX])\]\s+(.*)/)
    items.push(task
      ? `<li class="task${task[1] === ' ' ? '' : ' done'}">${icon(task[1] === ' ' ? 'square' : 'checkbox')} ${inline(task[2], options)}${nested}</li>`
      : `<li>${inline(text, options)}${nested}</li>`)
  }
  const first = parseInt(lines[start].trim(), 10)
  const open = ordered ? `ol${first !== 1 ? ` start="${first}"` : ''}` : 'ul'
  return { html: `<${open}>${items.join('')}</${ordered ? 'ol' : 'ul'}>`, next: i }
}

export const md = (src, options = {}) => render(String(src || '').replace(/[\r\u0000]/g, ''), options)

function render(src, options) {
  const lines = src.split('\n')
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
      html.push(codeBlock(code.join('\n'), fence[2], options))
      continue
    }
    if (!line.trim()) {
      i++
      continue
    }
    const head = line.match(/^(#{1,6})\s+(.*)/)
    if (head) {
      const level = Math.min(6, head[1].length + (options.headingShift ?? 2))
      html.push(`<h${level}>${inline(head[2], options)}</h${level}>`)
      i++
      continue
    }
    if (RULE.test(line)) {
      html.push('<hr>')
      i++
      continue
    }
    if (isTable(lines, i)) {
      const top = cells(line)
      const align = cells(lines[i + 1]).map(rule => /^:-+:$/.test(rule) ? 'center' : /^-+:$/.test(rule) ? 'right' : '')
      const cell = (tag, text, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(text, options)}</${tag}>`
      const rows = []
      i += 2
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]))
      html.push(`<div class="md-table"><table><thead><tr>${top.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, k) => cell('td', c, k)).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (/^\s*>/.test(line)) {
      const quote = []
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''))
      html.push(`<blockquote>${render(quote.join('\n'), options)}</blockquote>`)
      continue
    }
    if (ITEM.test(line)) {
      const list = listBlock(lines, i, options)
      html.push(list.html)
      i = list.next
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !RULE.test(lines[i]) && !isTable(lines, i) && !/^(\s*(```|~~~|#{1,6}\s|>|[-*+]\s|\d+[.)]\s))/.test(lines[i])) para.push(inline(lines[i++], options))
    if (!para.length) para.push(inline(lines[i++], options))
    html.push(`<p>${para.join('<br>')}</p>`)
  }
  return html.join('')
}
