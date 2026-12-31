import path from 'node:path'
import { DATA_DIR } from '../../../core/files.js'
import { callHost } from '../../../core/host.js'
import { readBytes } from '../../../core/http.js'
import { placeOf } from '../../../core/output.js'
import { broadcast } from '../../../core/ws.js'
import { createPersonal } from './personal.js'

const MAX_FILE = 20 * 1024 * 1024

const personal = createPersonal({
  file: path.join(DATA_DIR, 'personal', 'personal.json'),
  folder: () => path.join(placeOf('files'), 'Personal'),
  call: (app, tool, input) => callHost(app, 'server/index.js', tool, input),
  tell: () => broadcast({ type: 'changed', topic: 'personal', at: Date.now() })
})

export function routes(route) {
  route('GET', '/api/personal', ({ query }) => personal.look({ kind: query.get('kind') }))
  route('POST', '/api/personal/items', ({ body }) => personal.save(body))
  route('DELETE', '/api/personal/items', ({ body }) => personal.remove(body))
  route('POST', '/api/personal/pdf', ({ body }) => personal.pdf(body))
  route('POST', '/api/personal/check', ({ body }) => personal.check(body))
  route('POST', '/api/personal/file', async ({ req, query }) => personal.attach({ kind: query.get('kind'), id: query.get('id'), name: query.get('name'), bytes: await readBytes(req, MAX_FILE) }), { rawBody: true })
}
