import { httpError } from '../../../core/files.js'

const KEEP_MS = 15000
const LEVELS = new Set(['brightness', 'contrast', 'volume'])

export function createDisplays({ call, keepMs = KEEP_MS, onChange = () => {} }) {
  let trial = null

  const list = () => call('displays')
  const waiting = () => trial && { id: trial.id, left: Math.max(0, Math.ceil((trial.until - Date.now()) / 1000)) }

  function keep() {
    if (trial) clearTimeout(trial.timer)
    trial = null
    onChange()
    return { ok: true }
  }

  async function goBack() {
    if (!trial) return { ok: true }
    const { id, before, timer } = trial
    clearTimeout(timer)
    trial = null
    await call('mode', id, before)
    onChange()
    return { ok: true }
  }

  async function setMode(id, mode) {
    const display = (await list()).find(item => item.id === id)
    if (!display) throw httpError(404, `No display ${id}`)
    if (!display.modes.some(item => item.id === mode)) throw httpError(400, 'The display does not have this size')
    if (display.mode.id === mode) return { ok: true }
    const before = trial?.id === id ? trial.before : display.mode.id
    if (trial && trial.id !== id) keep()
    await call('mode', id, mode)
    if (trial) clearTimeout(trial.timer)
    trial = { id, before, until: Date.now() + keepMs, timer: setTimeout(() => goBack().catch(console.error), keepMs) }
    onChange()
    return { ok: true, note: `Goes back in ${Math.round(keepMs / 1000)} seconds if the user does not press Keep` }
  }

  async function set({ id, what, value }) {
    const [display, number] = [Number(id), Number(value)]
    if (what === 'mode') return setMode(display, number)
    if (!LEVELS.has(what)) throw httpError(400, `A display has no "${what}"`)
    if (!(number >= 0 && number <= 100)) throw httpError(400, '"value" is 0 to 100')
    return call('set', display, what, number)
  }
  return { list, set, keep, goBack, waiting }
}
