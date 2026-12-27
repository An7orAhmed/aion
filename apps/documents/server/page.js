export const escapeHtml = text => String(text).replace(/[&<>"]/g, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[mark]))

const safe = url => /^(https?:|mailto:|#|data:image\/)/i.test(url) ? url : '#'

function inline(text) {
  const kept = []
  const keep = html => `\u0000${kept.push(html) - 1}\u0000`
  return escapeHtml(text)
    .replace(/\\([*_`~[\]|])/g, (_, mark) => keep(mark))
    .replace(/`([^`]+)`/g, (_, code) => keep(`<code>${code}</code>`))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, label, url) => keep(`<img alt="${label}" src="${safe(url)}">`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => keep(`<a href="${safe(url)}">${label}</a>`))
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/(^|\W)[*_]([^*_\s](?:[^*_]*[^*_\s])?)[*_](?=\W|$)/g, '$1<i>$2</i>')
    .replace(/~~(.+?)~~/g, '<s>$1</s>')
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[i])
}

const cells = line => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => inline(cell.trim()))
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/

function listHtml(items) {
  const [first] = items
  const tag = /\d/.test(first.mark) ? 'ol' : 'ul'
  const groups = []
  for (const item of items) {
    if (item.depth <= first.depth) groups.push({ item, inner: [] })
    else groups.at(-1).inner.push(item)
  }
  return `<${tag}>${groups.map(({ item, inner }) => `<li>${inline(item.text).replace(/^\[( |x|X)\]\s*/, (_, mark) => mark === ' ' ? '☐ ' : '☑ ')}${inner.length ? listHtml(inner) : ''}</li>`).join('')}</${tag}>`
}

export function markdownHtml(source) {
  const lines = source.replace(/\r/g, '').split('\n')
  const out = []
  for (let i = 0; i < lines.length;) {
    const line = lines[i]
    const fence = /^\s*(```+|~~~+)/.exec(line)
    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (!line.trim()) i++
    else if (fence) {
      const from = ++i
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) i++
      out.push(`<pre>${escapeHtml(lines.slice(from, i++).join('\n'))}</pre>`)
    } else if (heading) {
      out.push(`<h${heading[1].length}>${inline(heading[2])}</h${heading[1].length}>`)
      i++
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      out.push('<hr>')
      i++
    } else if (line.includes('|') && /^[\s|:-]+$/.test(lines[i + 1] || '') && lines[i + 1].includes('-')) {
      const head = cells(line)
      const rows = []
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]))
      out.push(`<table><thead><tr>${head.map(cell => `<th>${cell}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr>${row.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table>`)
    } else if (/^\s*>/.test(line)) {
      const quote = []
      for (; i < lines.length && /^\s*>/.test(lines[i]); i++) quote.push(lines[i].replace(/^\s*>\s?/, ''))
      out.push(`<blockquote>${markdownHtml(quote.join('\n'))}</blockquote>`)
    } else if (ITEM.test(line)) {
      const items = []
      for (; i < lines.length && lines[i].trim(); i++) {
        const found = ITEM.exec(lines[i])
        if (found) items.push({ depth: found[1].length, mark: found[2], text: found[3] })
        else items.at(-1).text += ` ${lines[i].trim()}`
      }
      out.push(listHtml(items))
    } else {
      const text = []
      for (; i < lines.length && lines[i].trim() && !/^(#{1,6}\s|\s*```|\s*>)/.test(lines[i]) && !(text.length && ITEM.test(lines[i])); i++) text.push(lines[i].trim())
      out.push(`<p>${inline(text.join(' '))}</p>`)
    }
  }
  return out.join('\n')
}

const STYLE = `@page{size:A4;margin:18mm}body{font:15px/1.6 -apple-system,"Segoe UI",Roboto,"Noto Sans",sans-serif;color:#1a1a1a;max-width:760px;margin:32px auto;padding:0 20px}
h1{font-size:26px;line-height:1.25;margin:0 0 14px}h2{font-size:19px;margin:28px 0 8px}h3{font-size:16px;margin:20px 0 6px}h1,h2,h3{break-after:avoid}
table{border-collapse:collapse;width:100%;margin:14px 0}th,td{border-bottom:1px solid #d9d9d6;padding:6px 10px;text-align:left;vertical-align:top}th{background:#f4f4f2}tr,pre,img{break-inside:avoid}
pre,code{font:13px/1.5 ui-monospace,Menlo,Consolas,monospace;background:#f4f4f2;border-radius:6px}pre{padding:12px;white-space:pre-wrap}code{padding:1px 5px}
blockquote{margin:14px 0;padding:0 16px;border-left:3px solid #c9c9c4;color:#4e4d49}img{max-width:100%}hr{border:0;border-top:1px solid #d9d9d6;margin:24px 0}a{color:#2468d8}
@media print{body{margin:0;max-width:none;padding:0}}`

export const pageHtml = (title, body, style = '') => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>${STYLE}${style}</style></head>
<body>
${body}
</body></html>
`
