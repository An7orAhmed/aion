import fs from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { DATA_DIR } from '../../../core/files.js'
import { broadcast, clientCount } from '../../../core/ws.js'
import { reply } from '../../ai-agents/server/runs.js'
import { PAGE_HEADERS } from './page.js'
import { createShows } from './shows.js'

const BIG_PAGE = 30 * 1024 * 1024

export const shows = createShows({ dir: path.join(DATA_DIR, 'presenter'), tell: message => broadcast({ type: 'presenter', ...message }), isWatched: () => clientCount() > 0, tellChat: reply })

async function sendPage({ res, query }) {
  const body = Buffer.from(await shows.page(query.get('id'), query.get('theme')))
  res.writeHead(200, { ...PAGE_HEADERS, 'content-length': body.length })
  res.end(body)
}

async function sendMedia({ res, query }) {
  const { file, type, size } = await shows.media(query.get('id'), query.get('name'))
  res.writeHead(200, { 'content-type': type, 'content-length': size, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "sandbox; default-src 'none'" })
  await pipeline(fs.createReadStream(file, { end: Math.max(0, size - 1) }), res).catch(() => {})
}

export function routes(route) {
  route('GET', '/api/presenter', () => shows.list())
  route('GET', '/api/presenter/meta', ({ query }) => shows.meta(query.get('id')))
  route('GET', '/api/presenter/page', sendPage, { stream: true })
  route('GET', '/api/presenter/media', sendMedia, { stream: true })
  route('GET', '/api/presenter/read', ({ query }) => shows.read({ id: query.get('id'), wait: query.get('wait') }))
  route('POST', '/api/presenter/show', ({ body }) => shows.show(body), { maxBody: BIG_PAGE })
  route('POST', '/api/presenter/send', ({ body }) => shows.send(body))
  route('POST', '/api/presenter/hear', ({ body }) => shows.hear(body))
  route('POST', '/api/presenter/close', ({ body }) => shows.close(body))
  route('POST', '/api/presenter/delete', ({ body }) => shows.remove(body))
}
