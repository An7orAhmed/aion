const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, code) => code[0] === '#' ? String.fromCodePoint(code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))) : ENTITIES[code] ?? all)

export function parseXml(text) {
  const root = { tag: '', attrs: {}, children: [] }
  const stack = [root]
  const pattern = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g
  for (const match of text.matchAll(pattern)) {
    if (!match[2]) continue
    if (match[1]) {
      if (stack.length > 1) stack.pop()
      continue
    }
    const attrs = {}
    for (const pair of match[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[pair[1]] = decode(pair[2] ?? pair[3])
    const node = { tag: match[2], attrs, children: [] }
    stack.at(-1).children.push(node)
    if (!match[4]) stack.push(node)
  }
  return root.children[0] || null
}

export const kids = (node, tag) => (node?.children || []).filter(item => item.tag === tag)
export const kid = (node, tag) => kids(node, tag)[0]
