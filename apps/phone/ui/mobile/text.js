export const esc = value => String(value ?? '').replace(/[&<>"']/g, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[sign]))

const inline = text => esc(text).split(/(`[^`\n]+`)/).map(part => part.length > 2 && part.startsWith('`') && part.endsWith('`')
  ? `<code>${part.slice(1, -1)}</code>`
  : part
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')).join('')

function blockHtml(block) {
  const lines = block.split('\n')
  if (lines.every(line => /^\s*([-*]|\d+\.)\s/.test(line))) return `<ul>${lines.map(line => `<li>${inline(line.replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>`).join('')}</ul>`
  return lines.map(line => /^#{1,6}\s/.test(line) ? `<h4>${inline(line.replace(/^#+\s+/, ''))}</h4>` : /^\s*\|/.test(line) ? `<code class="table">${esc(line)}</code>` : `<p>${inline(line)}</p>`).join('')
}

export const richText = text => String(text ?? '').split(/^```[^\n]*\n([\s\S]*?)(?:^```[ \t]*$|$(?![\s\S]))/m).map((part, index) => index % 2
  ? `<pre>${esc(part.trimEnd())}</pre>`
  : part.split(/\n\s*\n/).map(block => block.replace(/^\n+|\s+$/g, '')).filter(Boolean).map(blockHtml).join('')).join('')
