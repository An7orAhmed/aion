import crypto from 'node:crypto'

const realFetch = globalThis.fetch
const HOSTS = new Set(['oauth2.googleapis.com', 'www.googleapis.com'])
const STEP = 256 * 1024
const sessions = new Map()
export const google = { videos: [], faults: [], calls: [], thumbnails: [], revoked: [], scope: null, refresh: 'refresh-1', access: 0 }

const answer = (status, body, headers = {}) => new Response(body === null ? null : JSON.stringify(body), { status, headers })
const problem = (status, reason) => answer(status, { error: { code: status, message: reason, errors: [{ reason }] } })
const isSigned = headers => headers.get('authorization') === `Bearer access-${google.access}`

function token(form) {
  if (form.get('client_id') !== 'test.apps.googleusercontent.com' || form.get('client_secret') !== 'sample-secret') return answer(401, { error: 'invalid_client' })
  if (form.get('grant_type') === 'refresh_token') {
    if (form.get('refresh_token') !== google.refresh) return answer(400, { error: 'invalid_grant' })
  } else if (crypto.createHash('sha256').update(form.get('code_verifier') || '').digest('base64url') !== form.get('code')) return answer(400, { error: 'invalid_grant' })
  google.access++
  return answer(200, { access_token: `access-${google.access}`, expires_in: 3600, refresh_token: google.refresh, scope: google.scope || 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly' })
}

function put(session, headers, body) {
  if (!session) return problem(404, 'notFound')
  const [, from, to, total] = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(headers.get('content-range')) || []
  if (Number(total) !== session.size) return problem(400, 'badRange')
  if (from !== undefined) {
    if (Number(from) !== session.bytes.length || body.length !== to - from + 1) return problem(400, 'badRange')
    if (Number(to) + 1 < session.size && body.length % STEP) return problem(400, 'badChunk')
    session.bytes = Buffer.concat([session.bytes, body])
  }
  if (session.bytes.length < session.size) return answer(308, null, session.bytes.length ? { range: `bytes=0-${session.bytes.length - 1}` } : {})
  session.video ||= google.videos[google.videos.push({ id: `video-${google.videos.length + 1}`, ...session.details, bytes: session.bytes }) - 1]
  const { id, snippet, status } = session.video
  return answer(200, { id, snippet, status: { ...status, uploadStatus: 'uploaded' } })
}

async function reply(url, { method = 'GET', headers, body }) {
  if (url.pathname === '/token') return token(new URLSearchParams(String(body)))
  if (url.pathname === '/revoke') {
    google.revoked.push(new URLSearchParams(String(body)).get('token'))
    return answer(200, {})
  }
  if (!isSigned(headers)) return problem(401, 'authError')
  if (url.pathname === '/youtube/v3/channels') return answer(200, { items: [{ id: 'UC1', snippet: { title: 'My <b>channel</b>' } }] })
  if (url.pathname === '/upload/youtube/v3/thumbnails/set') {
    google.thumbnails.push(url.searchParams.get('videoId'))
    return answer(200, {})
  }
  if (method === 'POST') {
    const id = String(sessions.size + 1)
    sessions.set(id, { size: Number(headers.get('x-upload-content-length')), details: JSON.parse(body), bytes: Buffer.alloc(0) })
    return answer(200, null, { location: `https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&upload_id=${id}` })
  }
  return put(sessions.get(url.searchParams.get('upload_id')), headers, body)
}

globalThis.fetch = async (address, options = {}) => {
  const url = new URL(address)
  if (!HOSTS.has(url.hostname)) return realFetch(address, options)
  options.signal?.throwIfAborted()
  const headers = new Headers(options.headers)
  google.calls.push(`${options.method || 'GET'} ${url.pathname} ${headers.get('content-range') || ''}`.trim())
  const isChunk = /^bytes \d/.test(headers.get('content-range') || '')
  const fault = isChunk ? google.faults.shift() : null
  if (fault === 'lost') throw new TypeError('fetch failed')
  if (typeof fault === 'function') await fault()
  if (typeof fault === 'number') return problem(fault, 'backendError')
  if (typeof fault === 'string' && fault !== 'answer lost') return problem(403, fault)
  const out = await reply(url, { ...options, headers })
  if (fault === 'answer lost') throw new TypeError('fetch failed')
  return out
}
