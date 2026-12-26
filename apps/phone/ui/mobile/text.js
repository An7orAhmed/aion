export const esc = value => String(value ?? '').replace(/[&<>"']/g, sign => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[sign]))

function inline(text) {
  const codes = []
  return esc(text.replaceAll('\0', ''))
    .replace(/`([^`\n]+)`/g, (_, code) => `\0${codes.push(code) - 1}\0`)
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)\0]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/\0(\d+)\0/g, (_, index) => `<code>${codes[index]}</code>`)
}

function blockHtml(block) {
  const lines = block.split('\n')
  if (lines.every(line => /^\s*([-*]|\d+\.)\s/.test(line))) return `<ul>${lines.map(line => `<li>${inline(line.replace(/^\s*([-*]|\d+\.)\s+/, ''))}</li>`).join('')}</ul>`
  return lines.map(line => /^#{1,6}\s/.test(line) ? `<h4>${inline(line.replace(/^#+\s+/, ''))}</h4>` : /^\s*\|/.test(line) ? `<code class="table">${esc(line)}</code>` : `<p>${inline(line)}</p>`).join('')
}

export const richText = text => String(text ?? '').split(/^```[^\n]*\n([\s\S]*?)(?:^```[ \t]*$|$(?![\s\S]))/m).map((part, index) => index % 2
  ? `<pre>${esc(part.trimEnd())}</pre>`
  : part.split(/\n\s*\n/).map(block => block.replace(/^\n+|\s+$/g, '')).filter(Boolean).map(blockHtml).join('')).join('')
