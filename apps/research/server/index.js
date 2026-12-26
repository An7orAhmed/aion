import fsp from 'node:fs/promises'
import { atomicWrite, backup, tilde } from '../../../core/files.js'
import { fetchJson, fetchText, withQuery } from '../../../core/web.js'

const MOST = 25
const ORDER = { relevance: 'relevance_score:desc', cited: 'cited_by_count:desc', newest: 'publication_date:desc' }
const count = limit => Math.min(Math.max(1, Math.round(limit)), MOST)
const plain = text => String(text || '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
const people = names => names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')

function doiOf(text) {
  const doi = /10\.\d{4,9}\/\S+/.exec(text)?.[0].replace(/[.,;]$/, '')
  if (!doi) throw new Error('A DOI looks like 10.1038/nature14539')
  return doi
}

const work = doi => `https://api.crossref.org/works/${encodeURIComponent(doi)}`
const missing = 'No paper with this DOI'

async function papers({ q, from, limit, sort }) {
  const { results } = await fetchJson(withQuery('https://api.openalex.org/works', { search: q, 'per-page': count(limit), sort: ORDER[sort], filter: from ? `from_publication_date:${Math.round(from)}-01-01` : undefined }))
  return results.map(item => ({
    title: plain(item.title),
    authors: people(item.authorships.map(({ author }) => author.display_name)),
    year: item.publication_year,
    journal: item.primary_location?.source?.display_name,
    cited: item.cited_by_count,
    doi: item.doi?.replace('https://doi.org/', ''),
    pdf: item.open_access?.oa_url || undefined
  }))
}

async function preprints({ q, limit }) {
  const xml = await fetchText(withQuery('https://export.arxiv.org/api/query', { search_query: q.split(/\s+/).map(word => `all:${word}`).join(' AND '), max_results: count(limit), sortBy: 'relevance' }))
  return xml.split('<entry>').slice(1).map(entry => {
    const part = tag => plain(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(entry)?.[1])
    return { title: part('title'), authors: people([...entry.matchAll(/<name>([^<]+)<\/name>/g)].map(([, name]) => name)), date: part('published').slice(0, 10), link: part('id').replace('http:', 'https:'), summary: part('summary').slice(0, 400) }
  })
}

async function paper({ doi }) {
  const { message } = await fetchJson(work(doiOf(doi)), { missing })
  return {
    title: plain(message.title?.[0]),
    authors: (message.author || []).map(({ given, family, name }) => name || [given, family].filter(Boolean).join(' ')),
    journal: message['container-title']?.[0],
    date: message.issued?.['date-parts']?.[0]?.join('-'),
    publisher: message.publisher,
    cited: message['is-referenced-by-count'],
    link: message.URL,
    abstract: plain(message.abstract) || 'Not given by the publisher'
  }
}

const bibtex = async doi => (await fetchText(`${work(doi)}/transform/application/x-bibtex`, { missing })).trim()

async function cite({ doi, style }) {
  const id = doiOf(doi)
  if (style === 'bibtex') return bibtex(id)
  return plain(await fetchText(`https://doi.org/${encodeURI(id)}`, { headers: { accept: `text/x-bibliography; style=${style}; locale=en-US` }, missing }))
}

async function keep({ doi, file }) {
  if (!/\.bib$/i.test(file)) throw new Error('"file" must end in .bib')
  const id = doiOf(doi)
  const old = await fsp.readFile(file, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  const total = text => (text.match(/^\s*@\w+\s*\{/gm) || []).length
  if (old.toLowerCase().includes(id.toLowerCase())) return { file: tilde(file), added: false, papers: total(old) }
  const text = `${old.trimEnd()}${old.trim() ? '\n\n' : ''}${await bibtex(id)}\n`
  await backup(file)
  await atomicWrite(file, text)
  return { file: tilde(file), added: true, papers: total(text) }
}

const OPENALEX = 'https://api.openalex.org/works'
const short = item => ({ title: plain(item.title), year: item.publication_year, cited: item.cited_by_count, doi: item.doi?.replace('https://doi.org/', ''), ...(item.is_retracted ? { retracted: true } : {}) })
const FIELDS = 'id,title,publication_year,cited_by_count,doi,is_retracted'
const known = (doi, select) => fetchJson(withQuery(`${OPENALEX}/doi:${encodeURI(doiOf(doi))}`, { select }), { missing })

async function related({ doi, way, limit }) {
  const from = await known(doi, `${FIELDS},referenced_works`)
  const id = from.id.split('/').at(-1)
  if (way === 'before' && !from.referenced_works.length) throw new Error('The source list of this paper is not open')
  const filter = way === 'after' ? `cites:${id}` : `cited_by:${id}`
  const { results, meta } = await fetchJson(withQuery(OPENALEX, { filter, sort: ORDER.cited, 'per-page': count(limit), select: FIELDS }))
  return { paper: short(from), way: way === 'after' ? 'papers that build on it' : 'papers it builds on', total: meta.count, papers: results.map(short) }
}

async function trend({ q, from }) {
  const start = Math.round(from)
  const group = by => fetchJson(withQuery(OPENALEX, { search: q, filter: `from_publication_date:${start}-01-01`, group_by: by }))
  const [years, topics] = [await group('publication_year'), await group('primary_topic.id')]
  const list = years.group_by.map(({ key, count: papers }) => [Number(key), papers]).filter(([year]) => year <= new Date().getFullYear()).sort(([a], [b]) => a - b)
  if (!list.length) throw new Error(`No papers about "${q}"`)
  return { papers: years.meta.count, years: Object.fromEntries(list), topics: Object.fromEntries(topics.group_by.slice(0, 10).map(({ key_display_name: name, count: papers }) => [name, papers])), note: 'A small number can be a gap to work on, or other words for the same thing. This year is not complete' }
}

async function check({ dois }) {
  const out = []
  for (const doi of dois.slice(0, MOST)) {
    const found = await known(doi, FIELDS).catch(error => {
      if (error.status === 404) return null
      throw error
    })
    out.push(found ? { ...short(found), doi: doiOf(doi), retracted: found.is_retracted } : { doi: doiOf(doi), problem: 'No paper with this DOI, it may be invented' })
  }
  return { papers: out, safe: out.every(({ retracted, problem }) => !retracted && !problem), ...(dois.length > MOST ? { left: dois.length - MOST } : {}) }
}

export const tools = { papers, preprints, paper, cite, keep, related, trend, check }
