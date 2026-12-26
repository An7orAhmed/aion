import fsp from 'node:fs/promises'
import { httpError } from '../../../core/files.js'

const START = 'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'
const THUMBNAIL = 'https://www.googleapis.com/upload/youtube/v3/thumbnails/set'
const CHUNK = 8 * 1024 * 1024
const CALL_MS = 10 * 60 * 1000
const MAX_MISSES = 10
const MAX_PAUSE_MS = 60 * 1000
const REASONS = {
  uploadLimitExceeded: 'YouTube takes no more videos from this channel today, try again in 24 hours',
  quotaExceeded: 'The daily limit of your Google Cloud project is reached, try again tomorrow',
  youtubeSignupRequired: 'This Google account has no YouTube channel',
  accessNotConfigured: 'Turn on the YouTube Data API v3 in your Google Cloud project',
  insufficientPermissions: 'The permission to upload is missing, sign in again',
  forbidden: 'YouTube does not allow this upload'
}
const SLOW_DOWN = new Set(['rateLimitExceeded', 'userRateLimitExceeded'])

export const lost = text => httpError(400, text, { isFinal: true })

async function reasonOf(res) {
  const { error } = await res.json().catch(() => ({}))
  return { reason: error?.errors?.[0]?.reason || '', message: String(error?.message || res.status).replace(/<[^>]*>/g, '').slice(0, 200) }
}

function sessionFrom(res) {
  const url = URL.parse(res.headers.get('location') || '')
  if (url?.protocol !== 'https:' || !url.hostname.endsWith('.googleapis.com')) throw httpError(502, 'YouTube gave no upload address')
  return url.href
}

async function readChunk(file, from, size) {
  const chunk = Buffer.alloc(Math.min(CHUNK, size - from))
  const handle = await fsp.open(file)
  try {
    const { bytesRead } = await handle.read(chunk, 0, chunk.length, from)
    if (bytesRead !== chunk.length) throw lost('The video changed during the upload')
  } finally {
    await handle.close()
  }
  return chunk
}

export async function sendFile({ file, size, type, details, session, token, signal, pause, onSession, onProgress }) {
  let sent = 0
  let misses = 0
  let isUnsure = Boolean(session)
  let isTokenOld = false

  const call = async (url, { headers, ...options }) => fetch(url, {
    ...options,
    headers: { authorization: `Bearer ${await token({ fresh: isTokenOld })}`, ...headers },
    redirect: 'manual',
    signal: AbortSignal.any([signal, AbortSignal.timeout(CALL_MS)])
  })

  const step = async () => {
    if (!session) return call(START, { method: 'POST', body: JSON.stringify(details), headers: { 'content-type': 'application/json; charset=UTF-8', 'x-upload-content-length': String(size), 'x-upload-content-type': type } })
    if (isUnsure) return call(session, { method: 'PUT', headers: { 'content-range': `bytes */${size}` } })
    const chunk = await readChunk(file, sent, size)
    return call(session, { method: 'PUT', body: chunk, headers: { 'content-range': `bytes ${sent}-${sent + chunk.length - 1}/${size}` } })
  }

  for (;;) {
    signal.throwIfAborted()
    let res = null
    let why = 'The connection is gone'
    try {
      res = await step()
    } catch (error) {
      if (signal.aborted || error.status) throw error
    }
    if (res?.ok && !session) {
      session = sessionFrom(res)
      await onSession(session)
      continue
    }
    if (res?.ok) return res.json()
    if (res?.status === 308) {
      const reached = Number(/-(\d+)$/.exec(res.headers.get('range') || '')?.[1] ?? -1) + 1
      if (reached > sent) misses = 0
      sent = reached
      isUnsure = false
      isTokenOld = false
      onProgress(sent)
      if (misses) await pause(Math.min(1000 * 2 ** misses, MAX_PAUSE_MS), signal)
      continue
    }
    if (res) {
      if (session && (res.status === 404 || res.status === 410)) throw lost('The upload is too old to go on. Look in YouTube Studio, then upload it again')
      const { reason, message } = await reasonOf(res)
      isTokenOld = res.status === 401
      const canRepeat = isTokenOld || res.status === 429 || res.status >= 500 || SLOW_DOWN.has(reason)
      if (!canRepeat) throw lost(REASONS[reason] || `YouTube refused it: ${message}`)
      why = `YouTube answered ${res.status}`
    }
    isUnsure = Boolean(session)
    if (++misses >= MAX_MISSES) throw httpError(502, why)
    if (!isTokenOld) await pause(Math.min(1000 * 2 ** misses, MAX_PAUSE_MS), signal)
  }
}

export async function sendPicture({ video, picture, type, token }) {
  const res = await fetch(`${THUMBNAIL}?videoId=${encodeURIComponent(video)}`, { method: 'POST', body: await fsp.readFile(picture), headers: { authorization: `Bearer ${await token()}`, 'content-type': type }, signal: AbortSignal.timeout(CALL_MS) })
  if (!res.ok) throw new Error((await reasonOf(res)).message)
}
