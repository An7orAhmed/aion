import { callHost, stopHost } from '../../../core/host.js'
import { getSettings, setStudio } from '../../../core/settings.js'
import { makeSwitch } from './turnon.js'

const HOUR_MS = 3600 * 1000
const ask = (name, input = {}, timeout = 300 * 1000) => callHost('studio', 'server/index.js', name, input, { timeout })

const studio = makeSwitch({
  id: 'studio',
  engine: {
    parts: () => ask('parts'),
    check: input => ask('check', input),
    repair: input => ask('repair', input, HOUR_MS),
    progress: input => ask('progress', input),
    health: () => ask('health')
  },
  isOn: async () => (await getSettings()).studioEnabled,
  async switchTo(on) {
    await setStudio(on)
    if (!on) stopHost('studio')
  }
})

export const studioState = studio.state

export async function switchStudio(body) {
  const done = await studio.set(body)
  return done.job ? { ...done, note: 'It checks and repairs every part, then it is on. See system.studio' } : done
}
