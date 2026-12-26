import path from 'node:path'
import { DATA_DIR, expand } from '../../../core/files.js'
import { broadcast } from '../../../core/ws.js'
import { createAuth } from './auth.js'
import { draftOf } from './details.js'
import { createUploads } from './uploads.js'

const DIR = path.join(DATA_DIR, 'youtube')
const auth = createAuth({ file: path.join(DIR, 'auth.json'), onChange: () => broadcast({ type: 'youtube-account' }) })
const uploads = createUploads({ file: path.join(DIR, 'uploads-auth.json'), auth, onChange: upload => broadcast({ type: 'youtube', upload }) })

const status = async () => {
  const now = await auth.status()
  return now.connected ? now : { ...now, next: 'The user connects it with the YouTube button of a video on the Studio page' }
}

export function routes(route) {
  route('GET', '/api/youtube/status', status)
  route('POST', '/api/youtube/client', async ({ body }) => {
    await auth.setClient(String(body.text || ''))
    return status()
  })
  route('POST', '/api/youtube/connect', () => auth.connect())
  route('POST', '/api/youtube/disconnect', async () => {
    await auth.disconnect()
    return status()
  })
  route('GET', '/api/youtube/draft', ({ query }) => draftOf(expand(query.get('file') || '')))
  route('GET', '/api/youtube/uploads', () => uploads.list())
  route('POST', '/api/youtube/uploads', ({ body }) => uploads.start(body))
  route('POST', '/api/youtube/resume', ({ body }) => uploads.resume(body.id))
  route('POST', '/api/youtube/stop', ({ body }) => uploads.stop(body.id))
  route('POST', '/api/youtube/remove', ({ body }) => uploads.remove(body.id))
}

export const stop = () => auth.stop()
