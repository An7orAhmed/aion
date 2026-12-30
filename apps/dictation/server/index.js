import { httpError } from '../../../core/files.js'
import { readBytes } from '../../../core/http.js'
import { getSettings, setDictation, setWake } from '../../../core/settings.js'
import { broadcast } from '../../../core/ws.js'
import { makeSwitch } from '../../system/server/turnon.js'
import { hear } from '../../voice/server/speech.js'
import { withEnglish } from '../shared/english.js'
import { forgetOwner, ownerSaved, prepare, teach } from './owner.js'
import { engine } from './parts.js'
import { startWake, stopWake, takeOrder, wakeState } from './wake.js'

const MAX_SOUND = 64 * 1024 * 1024

async function followSettings() {
  const { dictationEnabled, wakeEnabled, wakeMicrophone } = await getSettings()
  if (dictationEnabled && wakeEnabled) await startWake(wakeMicrophone)
  else stopWake()
}

async function switchTo(on) {
  await setDictation(on)
  followSettings().catch(console.error)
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

async function wake() {
  const { wakeEnabled: on, wakeOwnerOnly: ownerOnly } = await getSettings()
  return { on, ownerOnly, hasOwner: await ownerSaved(), ...(on ? wakeState() : {}) }
}

async function state() {
  const { dictationLanguage: language } = await getSettings()
  return { ...await feature.state(), language, wake: await wake() }
}

async function changeWake({ body: { on, ownerOnly, microphone } = {} }) {
  if (on && !(await getSettings()).dictationEnabled) throw httpError(409, 'Turn on Speak to AION first')
  if (ownerOnly && !await ownerSaved()) throw httpError(409, 'Teach AION your voice first')
  await setWake({ wakeEnabled: on, wakeOwnerOnly: ownerOnly, wakeMicrophone: microphone })
  if (on !== undefined || microphone !== undefined) await followSettings()
  return wake()
}

async function teachLine({ params, req }) {
  const out = await teach(Number(params.line), await readBytes(req, MAX_SOUND))
  if (out.isDone) await setWake({ wakeOwnerOnly: true })
  return out
}

async function forgetVoice() {
  await setWake({ wakeOwnerOnly: false })
  await forgetOwner()
  return wake()
}

export function routes(route) {
  route('GET', '/api/dictation', state)
  route('POST', '/api/dictation', ({ body }) => feature.set(body))
  route('POST', '/api/dictation/write', write, { rawBody: true })
  route('POST', '/api/dictation/wake', changeWake)
  route('POST', '/api/dictation/wake/take', ({ body }) => takeOrder(body.id))
  route('POST', '/api/dictation/voice', prepare)
  route('POST', '/api/dictation/voice/:line', teachLine, { rawBody: true })
  route('DELETE', '/api/dictation/voice', forgetVoice)
}

followSettings().catch(console.error)
