import { pageText } from '../../network/server/page.js'

const SLOW_MS = 2000
const LARGE = 500 * 1024
const FEW_WORDS = 80

const attributes = tag => Object.fromEntries([...tag.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)].slice(1).map(([, name, one, two, three]) => [name.toLowerCase(), (one ?? two ?? three ?? '').replace(/&amp;/g, '&').trim()]))
const tagsOf = (html, name) => (html.match(new RegExp(`<${name}\\b[^>]*>`, 'gi')) || []).map(attributes)
const textIn = (html, name) => [...html.matchAll(new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}\\s*>`, 'gi'))].map(([, inner]) => inner.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim())

export function factsOf(source, address) {
  const html = source.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, '')
  const metas = tagsOf(html, 'meta')
  const meta = name => metas.find(item => (item.name || item.property || '').toLowerCase() === name)?.content || ''
  const base = tagsOf(html, 'base')[0]?.href
  const start = base && URL.canParse(base, address) ? new URL(base, address) : address
  const links = tagsOf(html, 'a').filter(({ href }) => href && URL.canParse(href, start)).map(({ href }) => {
    const url = new URL(href, start)
    url.hash = ''
    return url
  }).filter(({ protocol }) => /^https?:$/.test(protocol)).map(({ href }) => href)
  const images = tagsOf(html, 'img')
  return {
    title: textIn(html, 'title')[0] || '', description: meta('description'), headings: textIn(html, 'h1').length, language: tagsOf(html, 'html')[0]?.lang || '',
    hasPhoneView: Boolean(meta('viewport')), hasCanonical: tagsOf(html, 'link').some(({ rel }) => /\bcanonical\b/i.test(rel || '')), isHidden: /noindex/i.test(meta('robots')), hasPreview: Boolean(meta('og:title')),
    noAlt: images.filter(image => image.alt === undefined).length, words: pageText(html, address).split(/\s+/).filter(word => /[\p{L}\p{N}]/u.test(word)).length,
    unsafe: address.startsWith('https:') && images.some(({ src }) => /^http:/i.test(src || '')), links: [...new Set(links)]
  }
}

export const problemsOf = (facts, { ms, size }) => [
  facts.isHidden && ['high', 'Hidden from search (noindex)'],
  !facts.title && ['high', 'No title'],
  facts.title && (facts.title.length < 15 || facts.title.length > 65) && ['low', 'Title is not 15 to 65 characters'],
  !facts.description && ['middle', 'No description'],
  facts.description && (facts.description.length < 50 || facts.description.length > 170) && ['low', 'Description is not 50 to 170 characters'],
  !facts.headings && ['middle', 'No main heading (h1)'],
  facts.headings > 1 && ['low', 'More than one main heading (h1)'],
  !facts.hasPhoneView && ['high', 'Not made for phones (no viewport)'],
  !facts.language && ['low', 'No language set'],
  !facts.hasCanonical && ['low', 'No canonical address'],
  !facts.hasPreview && ['low', 'No preview for social media (og:title)'],
  facts.noAlt && ['middle', 'Images without alt text'],
  facts.unsafe && ['middle', 'Images over http on a secure page'],
  facts.words < FEW_WORDS && ['low', `Less than ${FEW_WORDS} words in the page source`],
  ms > SLOW_MS && ['middle', 'Slow, above 2 seconds'],
  size > LARGE && ['middle', 'Page code above 500 kB']
].filter(Boolean)
