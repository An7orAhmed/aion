import { httpError } from './files.js'

export const AGENT = 'local-research-client/1.0'
const WAIT_MS = 20000
const MAX_REST_S = 10
const MAX_RETRIES = 2
const isBusy = res => res.status === 429 || (res.status === 503 && res.headers.has('retry-after'))
const rest = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000))

const explain = url => error => {
  throw httpError(502, error.name === 'TimeoutError' ? `${new URL(url).host} did not answer in time` : `Cannot reach ${new URL(url).host}`)
}
const ask = (url, headers, body) => fetch(url, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { 'user-agent': AGENT, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, signal: AbortSignal.timeout(WAIT_MS) }).catch(explain(url))

export async function fetchText(url, { headers = {}, body, missing = 'Nothing found' } = {}) {
  let res = await ask(url, headers, body)
  for (let turn = 0; turn < MAX_RETRIES && isBusy(res); turn++) {
    await res.body?.cancel()
    await rest(Math.min(Number(res.headers.get('retry-after')) || 2, MAX_REST_S))
    res = await ask(url, headers, body)
  }
  if (res.status === 404) throw httpError(404, missing)
  if (isBusy(res)) throw httpError(429, `${new URL(url).host} is busy or asks to slow down, try again in a minute`)
  if (!res.ok) throw httpError(502, `${new URL(url).host} answered ${res.status}`)
  return res.text().catch(explain(url))
}

export const fetchJson = async (url, options) => JSON.parse(await fetchText(url, options))
export const withQuery = (base, query) => `${base}?${new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined && value !== ''))}`
