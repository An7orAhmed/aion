import { fetchJson, fetchText, withQuery } from '../../../core/web.js'
import { round } from '../../engineering/server/numbers.js'

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const WEATHER = { ALLSKY_SFC_SW_DWN: 'sun kWh per m² a day', T2M: 'mean °C', T2M_MAX: 'highest °C', T2M_MIN: 'lowest °C', RH2M: 'humidity %', PRECTOTCORR: 'rain mm a day', WS10M: 'wind m/s' }
const FIGURES = { population: 'SP.POP.TOTL', gdp: 'NY.GDP.MKTP.CD', 'gdp per person': 'NY.GDP.PCAP.CD', growth: 'NY.GDP.MKTP.KD.ZG', inflation: 'FP.CPI.TOTL.ZG', unemployment: 'SL.UEM.TOTL.ZS', internet: 'IT.NET.USER.ZS', electricity: 'EG.ELC.ACCS.ZS', 'life expectancy': 'SP.DYN.LE00.IN', imports: 'NE.IMP.GNFS.CD', exports: 'NE.EXP.GNFS.CD', 'research spending': 'GB.XPD.RSDV.GD.ZS' }
const MARKS = { '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ', '&ndash;': '-', '&hellip;': '…', '&amp;': '&' }
const plain = text => String(text || '').replace(/<[^>]+>/g, ' ').replace(/&#?\w+;/g, mark => MARKS[mark] ?? ' ').replace(/\s+/g, ' ').trim()
const count = (limit, most = 20) => Math.min(Math.max(1, Math.round(limit)), most)
const megabytes = bytes => round(bytes / 1e6, 3)
let constants = null

async function datasets({ q, limit }) {
  const { hits } = await fetchJson(withQuery('https://zenodo.org/api/records', { q, type: 'dataset', size: count(limit), sort: 'bestmatch' }))
  return hits.hits.map(({ metadata, doi, links, files = [], id }) => ({
    title: plain(metadata.title),
    date: metadata.publication_date,
    doi,
    license: metadata.license?.id || 'not given, ask before use',
    about: plain(metadata.description).slice(0, 250),
    MB: megabytes(files.reduce((total, { size = 0 }) => total + size, 0)),
    files: files.slice(0, 5).map(({ key, size, links: file }) => ({ name: key, MB: megabytes(size), url: file?.self })),
    link: links?.self_html || `https://zenodo.org/records/${id}`
  }))
}

async function code({ q, language, limit }) {
  const { items } = await fetchJson(withQuery('https://api.github.com/search/repositories', { q: `${q}${language ? ` language:"${language.replaceAll('"', '')}"` : ''}`, per_page: count(limit) }), { headers: { accept: 'application/vnd.github+json' } })
  return items.map(item => ({ name: item.full_name, about: (item.description || '').slice(0, 200), stars: item.stargazers_count, language: item.language, license: item.license?.spdx_id || 'none, ask before use', 'last change': item.pushed_at?.slice(0, 10), ...(item.archived ? { archived: true } : {}), link: item.html_url }))
}

async function answers({ q, site, limit }) {
  if (!/^[a-z.]+$/.test(site)) throw new Error('"site" is a name like electronics')
  const api = 'https://api.stackexchange.com/2.3'
  const { items } = await fetchJson(withQuery(`${api}/search/advanced`, { q, site, order: 'desc', sort: 'relevance', answers: 1, pagesize: count(limit, 10) }))
  if (!items.length) return []
  const { items: replies } = await fetchJson(withQuery(`${api}/questions/${items.map(({ question_id: id }) => id).join(';')}/answers`, { site, order: 'desc', sort: 'votes', filter: 'withbody', pagesize: 100 }))
  return items.map(item => {
    const own = replies.filter(({ question_id: id }) => id === item.question_id)
    const best = own.find(({ is_accepted: isAccepted }) => isAccepted) || own[0]
    return { question: plain(item.title), votes: item.score, answer: best ? plain(best.body).slice(0, 900) : '', 'answer votes': best?.score, accepted: Boolean(best?.is_accepted), link: item.link }
  })
}

async function wiki({ q, language, size }) {
  if (!/^[a-z-]{2,12}$/.test(language)) throw new Error('"language" is like en or bn')
  const { query } = await fetchJson(withQuery(`https://${language}.wikipedia.org/w/api.php`, { action: 'query', format: 'json', formatversion: 2, generator: 'search', gsrsearch: q, gsrlimit: 5, prop: 'extracts|info', exintro: 1, explaintext: 1, exlimit: 'max', inprop: 'url' }))
  const [first, ...rest] = (query?.pages || []).sort((a, b) => a.index - b.index)
  if (!first) throw new Error(`Wikipedia has no page for "${q}"`)
  return { title: first.title, text: first.extract.slice(0, Math.max(200, size)), link: first.fullurl, 'also found': rest.map(({ title }) => title), note: 'Anyone can edit Wikipedia, check numbers at the source it names' }
}

async function constant({ name }) {
  constants ||= (await fetchText('https://physics.nist.gov/cuu/Constants/Table/allascii.txt')).split('\n').map(line => /^(\S.*?)\s{2,}(-?\d[\d .]*?(?:\.\.\.)?(?: ?e-?\d+)?)\s{2,}(\(exact\)|\d[\d .]*(?: ?e-?\d+)?)(?:\s+(.*?))?\s*$/.exec(line)).filter(Boolean).map(([, title, amount, error, unit]) => ({ name: title, value: Number(amount.replace(/ |\.\.\./g, '')), 'give or take': error === '(exact)' ? 'exact' : Number(error.replaceAll(' ', '')), unit: unit || 'none' }))
  const words = name.toLowerCase().split(/\s+/).filter(Boolean)
  const found = constants.filter(item => words.every(word => item.name.toLowerCase().includes(word))).sort((a, b) => a.name.length - b.name.length)
  if (!found.length) throw new Error(`NIST has no constant "${name}"`)
  return { found: found.slice(0, 8), source: 'NIST CODATA, https://physics.nist.gov/constants' }
}

async function climate({ latitude, longitude }) {
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) throw new Error('"latitude" is -90 to 90, "longitude" is -180 to 180')
  const { properties, header } = await fetchJson(withQuery('https://power.larc.nasa.gov/api/temporal/climatology/point', { parameters: Object.keys(WEATHER).join(','), community: 'RE', latitude, longitude, format: 'JSON' }))
  const value = item => item === header.fill_value ? null : item
  const sun = properties.parameter.ALLSKY_SFC_SW_DWN
  const darkest = MONTHS.reduce((a, b) => sun[b] < sun[a] ? b : a)
  return {
    columns: ['', ...MONTHS.map(month => month.toLowerCase()), 'year'],
    rows: Object.entries(WEATHER).map(([key, name]) => [name, ...[...MONTHS, 'ANN'].map(month => value(properties.parameter[key][month]))]),
    'least sun': `${sun[darkest]} kWh per m² a day in ${darkest.toLowerCase()}`,
    source: `NASA POWER, ${header.range}`,
    note: 'Means of an area of about 50 km, not of one roof'
  }
}

async function figures({ country, what, years }) {
  if (!/^[a-z]{2,3}(;[a-z]{2,3})*$/i.test(country)) throw new Error('"country" is a code like BD, or BD;IN;US')
  const code = FIGURES[what.toLowerCase()] || (/^[A-Z0-9]+(\.[A-Z0-9]+)+$/i.test(what) ? what.toUpperCase() : null)
  if (!code) throw new Error(`"what" is ${Object.keys(FIGURES).join(', ')} or a World Bank code`)
  const [, rows] = await fetchJson(withQuery(`https://api.worldbank.org/v2/country/${country}/indicator/${code}`, { format: 'json', per_page: 500, mrv: count(years, 60) }))
  if (!rows?.length) throw new Error('The World Bank has no numbers for this')
  return { what: rows[0].indicator.value, countries: Object.fromEntries(Object.entries(Object.groupBy(rows, row => row.country.value)).map(([name, list]) => [name, Object.fromEntries(list.filter(({ value }) => value !== null).map(({ date, value }) => [date, value]))])), source: `World Bank ${code}` }
}

async function patent({ number, size }) {
  const id = number.replace(/[\s,/-]/g, '').toUpperCase()
  if (!/^[A-Z]{2}\d{4,}[A-Z]?\d?$/.test(id)) throw new Error('"number" is like US9306465B2')
  const link = `https://patents.google.com/patent/${id}/en`
  const html = await fetchText(link, { missing: `No patent ${id}. Try it with the ending, like B2` })
  const all = name => [...html.matchAll(new RegExp(`<meta name="${name}" content="([^"]*)"(?: scheme="([^"]*)")?`, 'g'))]
  const people = kind => all('DC.contributor').filter(([, , scheme]) => scheme === kind).map(([, name]) => plain(name))
  const claims = plain(/<section itemprop="claims"[^>]*>([\s\S]*?)<\/section>/.exec(html)?.[1])
  const field = name => plain(new RegExp(`itemprop="${name}"[^>]*>([^<]*)<`).exec(html)?.[1]) || undefined
  return { number: id, title: plain(all('DC.title')[0]?.[1]), inventors: people('inventor'), owner: people('assignee'), filed: all('DC.date').find(([, , scheme]) => scheme === 'dateSubmitted')?.[1], status: field('status'), about: plain(all('DC.description')[0]?.[1]), claims: claims.slice(0, Math.max(300, size)), link, note: 'Not legal advice. A patent lawyer must say if you are free to build it' }
}

export const tools = { datasets, code, answers, wiki, constant, climate, figures, patent }
