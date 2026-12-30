import { httpError } from '../../../core/files.js'
import { readBytes } from '../../../core/http.js'
import { getSettings, setDictation } from '../../../core/settings.js'
import { broadcast } from '../../../core/ws.js'
import { makeSwitch } from '../../system/server/turnon.js'
import { hear } from '../../voice/server/speech.js'
import { withEnglish } from '../shared/english.js'
import { engine } from './parts.js'

const MAX_SOUND = 64 * 1024 * 1024

async function switchTo(on) {
  await setDictation(on)
  broadcast({ type: 'dictation', on })
}

const feature = makeSwitch({ id: 'dictation', engine, isOn: async () => (await getSettings()).dictationEnabled, switchTo })

async function write({ req }) {
  const { dictationEnabled, dictationLanguage } = await getSettings()
  if (!dictationEnabled) throw httpError(409, 'Turn on Dictation in Settings first')
  const sound = await readBytes(req, MAX_SOUND)
  if (sound.toString('latin1', 0, 4) !== 'RIFF') throw httpError(400, 'This is no WAV recording')
  const { text, language } = await hear(sound, { language: dictationLanguage })
  return { text: language === 'bn' ? withEnglish(text) : text, language }
}

async function state() {
  const { dictationLanguage: language } = await getSettings()
  return { ...await feature.state(), language }
}

export function routes(route) {
  route('GET', '/api/dictation', state)
  route('POST', '/api/dictation', ({ body }) => feature.set(body))
  route('POST', '/api/dictation/write', write, { rawBody: true })
}
