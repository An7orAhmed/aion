import crypto from 'node:crypto'
import { httpError } from '../../../core/files.js'
import { broadcast } from '../../../core/ws.js'

const CLAIM_MS = 400
const ANSWER_MS = 20000
const USER_MS = 100000
const calls = new Map()
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))

async function ask(op, input) {
  const id = crypto.randomBytes(8).toString('hex')
  const call = { claims: [] }
  calls.set(id, call)
  try {
    broadcast({ type: 'control', id, step: 'who' })
    await pause(CLAIM_MS)
    const [best] = call.claims.sort((a, b) => b.isShown - a.isShown || b.seen - a.seen)
    if (!best) throw httpError(409, 'The AION window is not open. Ask the user to open it')
    return await new Promise((resolve, reject) => {
      call.page = best.page
      call.resolve = resolve
      call.reject = reject
      call.late = (ms, text) => {
        clearTimeout(call.timer)
        call.timer = setTimeout(() => reject(httpError(408, text)), ms)
      }
      call.late(ANSWER_MS, 'The window did not answer in time')
      broadcast({ type: 'control', id, step: 'do', page: best.page, op, input })
    })
  } finally {
    clearTimeout(call.timer)
    calls.delete(id)
    broadcast({ type: 'control', id, step: 'end' })
  }
}

function answer({ id, page, claim, waits, result, error }) {
  const call = calls.get(id)
  if (!call) return { ok: false }
  if (claim) call.claims.push({ page: String(page), seen: Number(claim.seen) || 0, isShown: Boolean(claim.isShown) })
  else if (page !== call.page) throw httpError(409, 'Another window answers this')
  else if (waits) call.late(USER_MS, 'The user did not answer. Ask in the chat, do not try again')
  else if (error) call.reject(httpError(409, String(error).slice(0, 500)))
  else call.resolve(result)
  return { ok: true }
}

export function routes(route) {
  route('POST', '/api/control/look', ({ body }) => ask('look', body))
  route('POST', '/api/control/open', ({ body }) => ask('open', body))
  route('POST', '/api/control/press', ({ body }) => ask('press', body))
  route('POST', '/api/control/write', ({ body }) => ask('write', body))
  route('POST', '/api/control/answer', ({ body }) => answer(body))
}
