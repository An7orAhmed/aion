import { readBytes } from '../../../core/http.js'
import { shows } from '../../presenter/server/index.js'
import { removeVoice, saveTake, takeOf, voiceState } from './store.js'

const MAX_TAKE = 12 * 1024 * 1024
const WINDOW = { id: 'my-voice', title: 'My voice', view: 'myvoice', width: 960, height: 660 }

async function open() {
  await shows.show(WINDOW)
  const { ready, done, lines } = await voiceState()
  return { opened: true, ready, done, lines }
}

const status = async () => {
  const { takes, ...rest } = await voiceState()
  return rest
}

export function routes(route) {
  route('GET', '/api/myvoice', voiceState)
  route('GET', '/api/myvoice/status', status)
  route('GET', '/api/myvoice/take', async ({ query }) => ({ __raw: { data: await takeOf(query.get('line')), type: 'audio/wav' } }))
  route('POST', '/api/myvoice/take', async ({ req, query }) => saveTake(query.get('line'), await readBytes(req, MAX_TAKE)), { rawBody: true })
  route('POST', '/api/myvoice/open', open)
  route('POST', '/api/myvoice/remove', async () => {
    await removeVoice()
    return { removed: true }
  })
}
