import path from 'node:path'
import { DATA_DIR, httpError } from '../../../core/files.js'
import { createAccess } from './access.js'
import { phoneApi } from './chats.js'
import { createLan } from './lan.js'
import { projectApi } from './projects.js'

const PORTS = process.env.PHONE_PORT ? [Number(process.env.PHONE_PORT)] : [80, 9998]

const access = createAccess({ file: path.join(DATA_DIR, 'phone.json') })
const lan = createLan({ access, api: { ...phoneApi, ...projectApi }, ports: PORTS })
const status = async () => ({ ...await access.status(), ...lan.status() })

async function setOn({ on }) {
  await access.setOn(on)
  if (on) await lan.start()
  else lan.stop()
  return status()
}

export function routes(route) {
  route('GET', '/api/phone', status)
  route('POST', '/api/phone', ({ body }) => setOn(body))
  route('POST', '/api/phone/code', () => {
    const { running, url, direct } = lan.status()
    if (!running) throw httpError(409, 'Turn on phone access first')
    return { ...access.makeCode(), url, direct }
  })
  route('POST', '/api/phone/remove', async ({ body }) => {
    await access.remove(body.id)
    return status()
  })
}

export async function start() {
  if ((await access.status()).on) await lan.start()
}

export const stop = () => lan.stop()
