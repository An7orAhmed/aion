import { addressOf } from '../../network/server/address.js'
import { AGENT } from '../../../core/web.js'
import { factsOf, problemsOf } from './page.js'

const MAX_PAGES = 100
const AT_ONCE = 4
const WAIT_MS = 15000
const TOTAL_MS = 200000
const MAX_BYTES = 3 * 1024 * 1024
const SHOWN = 15
const WEIGHT = { high: 5, middle: 2, low: 1 }
const FILE = /\.(png|jpe?g|gif|webp|svg|ico|pdf|zip|mp4|mp3|css|js|json|xml|txt|woff2?|docx?|xlsx?)$/i

async function load(url) {
  const started = performance.now()
  const res = await fetch(url, { headers: { 'user-agent': AGENT }, signal: AbortSignal.timeout(WAIT_MS) })
  const isHtml = /html/i.test(res.headers.get('content-type') || '')
  const chunks = []
  let size = 0
  if (isHtml || /\/(robots\.txt|sitemap[^/]*\.xml)$/.test(new URL(url).pathname)) {
    for await (const chunk of res.body || []) {
      chunks.push(chunk)
      size += chunk.length
      if (size > MAX_BYTES) break
    }
  } else await res.body?.cancel()
  return { status: res.status, ok: res.ok, address: res.url, isHtml, size, ms: Math.round(performance.now() - started), text: Buffer.concat(chunks).toString('utf8') }
}

function robotRules(text) {
  const rules = []
  let [isOurs, isNames] = [false, false]
  for (const line of text.split('\n')) {
    const [, key, value] = /^\s*([\w-]+)\s*:\s*([^#]*)/.exec(line) || []
    if (!key) continue
    const [name, clean] = [key.toLowerCase(), value.trim()]
    if (name === 'user-agent') {
      isOurs = isNames && isOurs || clean === '*'
      isNames = true
      continue
    }
    isNames = false
    if (isOurs && ['allow', 'disallow'].includes(name) && clean) rules.push({ isAllowed: name === 'allow', start: clean.replace(/[*$].*$/, '') })
  }
  return path => (rules.filter(({ start }) => path.startsWith(start)).sort((a, b) => b.start.length - a.start.length || b.isAllowed - a.isAllowed)[0]?.isAllowed ?? true)
}

export async function site({ url, pages }) {
  const limit = Math.min(MAX_PAGES, Math.max(1, Math.round(pages)))
  const first = await load(addressOf(url)).catch(error => {
    throw new Error(`Cannot reach ${addressOf(url).host}: ${error.name === 'TimeoutError' ? 'no answer in time' : error.cause?.code || error.message}`)
  })
  const home = new URL(first.address)
  const { origin } = home
  const pathOf = address => address.slice(origin.length) || '/'
  const [robots, sitemap] = await Promise.all(['/robots.txt', '/sitemap.xml'].map(path => load(origin + path).catch(() => ({ ok: false, text: '' }))))
  const isAllowed = robots.ok ? robotRules(robots.text) : () => true
  const hasSitemap = sitemap.ok && /<(urlset|sitemapindex)/i.test(sitemap.text) || robots.ok && /^\s*sitemap\s*:/im.test(robots.text)
  const end = Date.now() + TOTAL_MS
  const seen = new Map([[home.href, '']])
  const queue = [home.href]
  const checked = []
  const problems = new Map()
  const add = (level, problem, where) => {
    const entry = problems.get(problem) || { level, problem, where: new Set() }
    entry.where.add(where)
    problems.set(problem, entry)
  }

  async function visit(address) {
    const page = address === home.href ? first : await load(address).catch(error => ({ failed: error.name === 'TimeoutError' ? 'no answer in time' : 'no answer' }))
    const from = seen.get(address)
    const place = `${pathOf(address)}${from ? ` (linked from ${from})` : ''}`
    if (page.failed || !page.ok) return add('high', page.status === 404 || page.status === 410 ? 'Page not found' : `Page fails with ${page.failed || page.status}`, place)
    if (new URL(page.address).origin !== origin) return
    if (page.address !== address) {
      if (seen.has(page.address)) return
      seen.set(page.address, from)
    }
    if (!page.isHtml) return
    const here = pathOf(page.address)
    const facts = factsOf(page.text, page.address)
    checked.push({ here, ...facts, ms: page.ms })
    for (const [level, problem] of problemsOf(facts, page)) add(level, problem, here)
    for (const link of facts.links) {
      const next = new URL(link)
      if (next.origin !== origin || seen.has(link) || FILE.test(next.pathname) || !isAllowed(next.pathname + next.search)) continue
      seen.set(link, here)
      queue.push(link)
    }
  }

  const active = new Set()
  let count = 0
  while ((queue.length && count < limit && Date.now() < end) || active.size) {
    while (queue.length && active.size < AT_ONCE && count < limit && Date.now() < end) {
      count++
      const job = visit(queue.shift()).finally(() => active.delete(job))
      active.add(job)
    }
    if (active.size) await Promise.race(active)
  }

  for (const key of ['title', 'description']) {
    for (const [value, same] of Object.entries(Object.groupBy(checked.filter(page => page[key]), page => page[key]))) if (same.length > 1) same.forEach(({ here }) => add('middle', `Same ${key} on more pages: "${value.slice(0, 50)}"`, here))
  }
  if (home.protocol === 'http:') add('high', 'No secure address (https)', '/')
  if (!robots.ok) add('low', 'No robots.txt', '/robots.txt')
  if (!hasSitemap) add('middle', 'No sitemap', '/sitemap.xml')
  if (checked.length && !isAllowed('/')) add('high', 'robots.txt blocks the site for search', '/robots.txt')

  const all = [...problems.values()].sort((a, b) => WEIGHT[b.level] - WEIGHT[a.level] || b.where.size - a.where.size)
  const lost = all.reduce((sum, { level, where }) => sum + WEIGHT[level] * (1 + Math.min(1, where.size / Math.max(1, count))), 0)
  return {
    site: origin, pages: checked.length, score: Math.max(1, Math.round(100 - lost * 1.2)), 'slowest page': checked.sort((a, b) => b.ms - a.ms).slice(0, 1).map(({ here, ms }) => `${here} ${ms} ms`)[0],
    ...(queue.length ? { 'pages not checked': queue.length } : {}),
    problems: all.map(({ where, ...problem }) => ({ ...problem, count: where.size, where: [...where].slice(0, SHOWN) })),
    note: 'The score is a guide of AION, not from Google. Text drawn by scripts is not seen'
  }
}

export const tools = { site }
