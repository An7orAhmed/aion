import fsp from 'node:fs/promises'
import { httpError } from '../../../core/files.js'

const MOST = 200
const DOES = {
  open: (screen, { open, fresh }) => screen.open({ what: open, fresh }),
  press: (screen, { press, how }) => screen.press({ what: press, how }),
  write: (screen, { write, text = '', enter }) => screen.write({ what: write, text: String(text), enter }),
  scroll: (screen, { scroll, what, find }) => screen.scroll({ to: scroll, what, find }),
  key: (screen, { key }) => screen.key({ key }),
  see: (screen, { see, seconds = 10 }) => screen.wait({ find: see, seconds }),
  gone: (screen, { gone, seconds = 10 }) => screen.wait({ find: gone, gone: true, seconds }),
  mode: (screen, { mode }) => screen.mode(mode)
}
const nameOf = step => step && typeof step === 'object' ? Object.keys(DOES).find(name => step[name] !== undefined) : null

export async function readSteps({ steps, file }) {
  const list = file ? JSON.parse(await fsp.readFile(file, 'utf8').catch(() => { throw httpError(404, 'No such file') })) : steps
  const found = Array.isArray(list) ? list : list?.steps
  if (!Array.isArray(found) || !found.length) throw httpError(400, 'Steps are a list like [{"press":"Sign in"},{"see":"Welcome"}]')
  if (found.length > MOST) throw httpError(400, `Up to ${MOST} steps`)
  found.forEach((step, i) => {
    if (!nameOf(step)) throw httpError(400, `Step ${i + 1} needs one of ${Object.keys(DOES).join(', ')}`)
  })
  return found
}

export async function runSteps(screen, steps) {
  const started = Date.now()
  const seconds = () => `${((Date.now() - started) / 1000).toFixed(1)} s`
  for (const [i, step] of steps.entries()) {
    try {
      await DOES[nameOf(step)](screen, step)
    } catch (error) {
      const now = await screen.look({ limit: 30 }).catch(problem => problem.message)
      return `failed at step ${i + 1} of ${steps.length} ${JSON.stringify(step)}: ${error.message}\nThe screen now: ${now}`
    }
  }
  return `passed, ${steps.length} steps in ${seconds()}`
}
