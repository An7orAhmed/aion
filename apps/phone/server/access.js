import crypto from 'node:crypto'
import { httpError } from '../../../core/files.js'
import { createStore } from '../../../core/store.js'

const CODE_MS = 5 * 60 * 1000
const CODE_TRIES = 5
const SEEN_EVERY_MS = 60 * 1000
export const DEVICE_MS = 90 * 24 * 60 * 60 * 1000

const hashOf = text => crypto.createHash('sha256').update(text).digest('hex')
const isSame = (one, other) => one.length === other.length && crypto.timingSafeEqual(Buffer.from(one), Buffer.from(other))
const publicDevice = ({ id, name, at, seenAt }) => ({ id, name, at, seenAt })

export function createAccess({ file, now = Date.now }) {
  const store = createStore(file, { on: false, devices: [] })
  let open = null
  let known = null

  const load = async () => (known ??= await store.load())
  const change = async work => {
    const result = await store.change(work)
    known = await store.load()
    return result
  }

  return {
    status: async () => {
      const { on, devices } = await load()
      return { on, devices: devices.map(publicDevice) }
    },
    setOn: on => change(data => void (data.on = Boolean(on))),
    makeCode() {
      open = { code: String(crypto.randomInt(1e6)).padStart(6, '0'), until: now() + CODE_MS, tries: 0 }
      return { code: open.code, until: open.until }
    },
    async pair({ code, name } = {}) {
      if (!open || now() > open.until) throw httpError(403, 'Make a new code on the computer')
      if (!isSame(hashOf(String(code ?? '')), hashOf(open.code))) {
        if (++open.tries >= CODE_TRIES) open = null
        throw httpError(403, 'Wrong code')
      }
      open = null
      const token = crypto.randomBytes(32).toString('base64url')
      const device = { id: crypto.randomUUID(), name: String(name || 'Phone').slice(0, 40), at: now(), seenAt: now(), hash: hashOf(token) }
      await change(data => void data.devices.push(device))
      return { token, device: publicDevice(device) }
    },
    async check(token) {
      if (!token) return null
      const hash = hashOf(token)
      const device = (await load()).devices.find(item => isSame(item.hash, hash))
      if (!device || now() - device.at > DEVICE_MS) return null
      if (now() - device.seenAt > SEEN_EVERY_MS) {
        await change(data => {
          const saved = data.devices.find(({ id }) => id === device.id)
          if (saved) saved.seenAt = now()
        })
      }
      return publicDevice(device)
    },
    remove: id => change(data => void (data.devices = data.devices.filter(device => device.id !== id)))
  }
}
