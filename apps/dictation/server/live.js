import crypto from 'node:crypto'
import { httpError } from '../../../core/files.js'
import { LIVE_RATE, openLive } from '../../voice/server/live.js'
import { withEnglish } from '../shared/english.js'

const QUIET_MS = 15 * 1000
const MAX_SAMPLES = 310 * LIVE_RATE
export const MAX_PIECE = 2 * 1024 * 1024
let current = null

export function stopLive(id) {
  if (!current || (id && current.id !== id)) return { ok: false }
  clearTimeout(current.timer)
  current.writer.close()
  current = null
  return { ok: true }
}

export function startLive(language) {
  stopLive()
  const id = crypto.randomUUID()
  current = { id, writer: openLive({ language }), samples: 0, isBusy: false, timer: setTimeout(() => stopLive(id), QUIET_MS) }
  current.timer.unref()
  return { id }
}

function needLive(id) {
  if (current?.id !== id) throw httpError(404, 'This recording is over')
  if (current.isBusy) throw httpError(409, 'The last piece is still being written')
  return current
}

export async function writePiece(id, bytes) {
  const live = needLive(id)
  if (!bytes.length || bytes.length % 2) throw httpError(400, 'This is no sound')
  live.samples += bytes.length / 2
  if (live.samples > MAX_SAMPLES) {
    stopLive(id)
    throw httpError(413, 'This recording is too long')
  }
  live.isBusy = true
  live.timer.refresh()
  try {
    const { text, language } = await live.writer.push(Float32Array.from({ length: bytes.length / 2 }, (_, i) => bytes.readInt16LE(i * 2) / 32768))
    return { text: language === 'bn' ? withEnglish(text.replace(/\s*।$/, '')) : text, language }
  } catch (error) {
    stopLive(id)
    throw httpError(503, error.message)
  } finally {
    live.isBusy = false
    live.timer.refresh()
  }
}
