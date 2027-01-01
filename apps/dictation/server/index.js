import { httpError } from '../../../core/files.js'
import { readBytes } from '../../../core/http.js'
import { getSettings, setDictation, setMuted, setWake } from '../../../core/settings.js'
import { broadcast } from '../../../core/ws.js'
import { makeSwitch } from '../../system/server/turnon.js'
import { hear } from '../../voice/server/speech.js'
import { withEnglish } from '../shared/english.js'
import { forgetOwner, ownerSaved, prepare, teach } from './owner.js'
import { MAX_PIECE, startLive, stopLive, writePiece } from './live.js'
import { engine } from './parts.js'
import { restWake, startWake, stopWake, takeOrder, wakeState } from './wake.js'

const MAX_SOUND = 64 * 1024 * 1024

async function followSettings() {
  const { dictationEnabled, wakeEnabled, wakeMicrophone, microphoneMuted } = await getSettings()
  if (dictationEnabled && wakeEnabled && !microphoneMuted) await startWake(wakeMicrophone)
  else stopWake()
}

async function mute(isMuted) {
  if (isMuted) stopLive()
  await setMuted(isMuted)
  broadcast({ type: 'microphone', isMuted })
}

async function changeMute({ body }) {
  await mute(Boolean(body?.on))
  await followSettings().catch(console.error)
  return { isMuted: Boolean(body?.on) }
}

async function switchTo(on) {
  if (!on) {
    stopLive()
    await mute(false)
  }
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

async function openLiveText() {
  const { dictationEnabled, dictationLanguage, microphoneMuted } = await getSettings()
  if (!dictationEnabled) throw httpError(409, 'Turn on Dictation in Settings first')
  if (microphoneMuted) throw httpError(409, 'The microphone is muted')
  return startLive(dictationLanguage)
}

async function writeLiveText({ params: { id }, req }) {
  return writePiece(id, await readBytes(req, MAX_PIECE))
}

async function wake() {
  const { wakeEnabled: on, wakeOwnerOnly: ownerOnly } = await getSettings()
  return { on, ownerOnly, hasOwner: await ownerSaved(), ...(on ? wakeState() : {}) }
}

async function state() {
  const { dictationLanguage: language, microphoneMuted: isMuted } = await getSettings()
  return { ...await feature.state(), language, isMuted, wake: await wake() }
}

async function changeWake({ body: { on, ownerOnly, microphone } = {} }) {
  if (on && !(await getSettings()).dictationEnabled) throw httpError(409, 'Turn on Speak to AION first')
  if (ownerOnly && !await ownerSaved()) throw httpError(409, 'Teach AION your voice first')
  if (on) await mute(false)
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
  route('POST', '/api/dictation/live', openLiveText)
  route('POST', '/api/dictation/live/:id', writeLiveText, { rawBody: true })
  route('DELETE', '/api/dictation/live/:id', ({ params }) => stopLive(params.id))
  route('POST', '/api/dictation/mute', changeMute)
  route('POST', '/api/dictation/wake', changeWake)
  route('POST', '/api/dictation/wake/take', ({ body }) => takeOrder(body.id))
  route('POST', '/api/dictation/wake/rest', ({ body }) => restWake(Boolean(body?.on)))
  route('POST', '/api/dictation/voice', prepare)
  route('POST', '/api/dictation/voice/:line', teachLine, { rawBody: true })
  route('DELETE', '/api/dictation/voice', forgetVoice)
}

followSettings().catch(console.error)
