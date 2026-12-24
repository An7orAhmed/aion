import { httpError } from '../files.js'
import { cheapest, isPartNumber, matchesPart, searchText } from '../../public/circuit/partmatch.js'

const SEARCH_URL = 'https://jlcsearch.tscircuit.com/api/search'
const LIST_URL = 'https://wmsc.lcsc.com/ftps/wm/product/query/list'
const DETAIL_URL = 'https://wmsc.lcsc.com/ftps/wm/product/detail'
const CODE = /^C\d{1,12}$/
const CACHE_MS = 10 * 60 * 1000
const CACHE_MAX = 1000
const RETRY_MS = [500, 1200, 2500]
const RESULT_LIMIT = 20
const POOL_LIMIT = 60
const MAX_CODES = 300
const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function limiter(size) {
  const waiting = []
  let busy = 0
  return async task => {
    if (busy >= size) await new Promise(resolve => waiting.push(resolve))
    else busy++
    try {
      return await task()
    } finally {
      if (waiting.length) waiting.shift()()
      else busy--
    }
  }
}

function remembered(load) {
  const saved = new Map()
  return key => {
    const hit = saved.get(key)
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value
    saved.delete(key)
    if (saved.size >= CACHE_MAX) saved.delete(saved.keys().next().value)
    const entry = { at: Date.now(), value: load(key) }
    saved.set(key, entry)
    entry.value.catch(() => saved.get(key) === entry && saved.delete(key))
    return entry.value
  }
}

const searchSlot = limiter(2)
const lcscSlot = limiter(6)

async function getJson(url, source, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000), headers: { accept: 'application/json', 'user-agent': 'agent-hub', ...options.headers } }).catch(() => null)
    const reply = response?.ok ? await response.json().catch(() => null) : null
    if (reply) return reply
    const canRetry = !response || response.ok || response.status >= 500 || response.status === 429
    if (canRetry && attempt < RETRY_MS.length) {
      await wait(RETRY_MS[attempt])
      continue
    }
    if (response?.status === 400) throw httpError(400, 'Add more detail, like 10k 0603')
    throw httpError(502, canRetry ? `${source} is busy, try again` : `${source} error ${response.status}`)
  }
}

const toOffer = item => ({
  code: item.productCode,
  model: item.productModel || '',
  brand: item.brandNameEn || '',
  package: item.encapStandard || '',
  desc: item.productDescEn || item.productIntroEn || '',
  stock: Number(item.stockNumber) || 0,
  min: Number(item.minBuyNumber) || 1,
  step: Number(item.split) || 1,
  prices: (item.productPriceList || [])
    .map(tier => ({ qty: Number(tier.ladder), price: Number(tier.usdPrice) }))
    .filter(tier => tier.qty > 0 && tier.price > 0)
    .sort((a, b) => a.qty - b.qty),
  datasheet: /^https:\/\//.test(item.pdfUrl || '') ? item.pdfUrl : ''
})

const fetchOffer = remembered(code => lcscSlot(async () => {
  const reply = await getJson(`${DETAIL_URL}?productCode=${code}`, 'LCSC')
  if (reply.code !== 200) throw httpError(502, 'LCSC is busy, try again')
  return reply.result ? toOffer(reply.result) : null
}))

const listLcsc = remembered(keyword => lcscSlot(async () => {
  const reply = await getJson(LIST_URL, 'LCSC', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ keyword, currentPage: 1, pageSize: RESULT_LIMIT }) })
  if (reply.code !== 200) throw httpError(502, 'LCSC is busy, try again')
  return (reply.result?.dataList || []).map(toOffer)
}))

const findParts = remembered(query => searchSlot(async () => {
  const params = new URLSearchParams({ q: query, limit: POOL_LIMIT, full: 'true' })
  const { components = [] } = await getJson(`${SEARCH_URL}?${params}`, 'Part search')
  return components.map(item => ({ code: `C${item.lcsc}`, model: item.mfr || '', package: item.package || '', desc: item.description || '' })).filter(item => CODE.test(item.code))
}))

async function loadOffers(codes) {
  const offers = {}
  const failed = []
  await Promise.all([...new Set(codes)].map(async code => {
    try {
      offers[code] = await fetchOffer(code)
    } catch {
      failed.push(code)
    }
  }))
  return { offers, failed }
}

async function offersFor(parts) {
  const { offers, failed } = await loadOffers(parts.map(part => part.code))
  if (parts.length && failed.length === parts.length) throw httpError(502, 'LCSC is busy, try again')
  return parts.map(part => offers[part.code]).filter(Boolean)
}

export async function lcscOffers(text) {
  const codes = String(text || '').toUpperCase().split(',').filter(Boolean)
  if (codes.length > MAX_CODES || !codes.every(code => CODE.test(code))) throw httpError(400, 'Invalid LCSC code')
  return loadOffers(codes)
}

async function searchPartNumber(number) {
  const key = number.toUpperCase()
  return (await listLcsc(number)).filter(offer => offer.model.toUpperCase().includes(key))
}

export async function searchLcsc(text) {
  const query = String(text || '').trim().slice(0, 120)
  if (!query) return []
  if (CODE.test(query.toUpperCase())) {
    const offer = await fetchOffer(query.toUpperCase())
    if (offer) return [offer]
  }
  const number = query.split(/\s+/).find(isPartNumber)
  let found = number ? await searchPartNumber(number).catch(() => []) : []
  if (!found.length) found = await offersFor((await findParts(query)).slice(0, RESULT_LIMIT))
  return found.toSorted((a, b) => (b.stock > 0) - (a.stock > 0))
}

export async function bestLcsc({ ref, value, footprint, needed }) {
  const group = { refs: [String(ref || '').slice(0, 40)], value: String(value || '').slice(0, 120), footprint: String(footprint || '').slice(0, 200) }
  const count = Math.max(1, Math.min(1e7, Math.floor(Number(needed)) || 1))
  const query = searchText(group)
  if (!query) return { offer: null }
  if (isPartNumber(query)) {
    const direct = cheapest((await searchPartNumber(query)).filter(offer => matchesPart(group, offer)), count)
    if (direct) return { offer: direct }
  }
  const parts = await findParts(query).catch(error => {
    if (error.status === 400) return []
    throw error
  })
  const matched = parts.filter(part => matchesPart(group, part)).slice(0, RESULT_LIMIT)
  return { offer: cheapest(await offersFor(matched), count) }
}
