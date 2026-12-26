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

export const tools = { papers, preprints, paper, cite, keep }
