import { subscribe } from '../../shell/ui/live.js'
import { openMicrophone } from '../../myvoice/ui/recorder.js'
import { LIVE_RATE, writeLive } from './live.js'
import { borrowMicrophone, isMicrophoneMuted } from './hold.js'
import { chosenMicrophone } from './microphone.js'

export const MAX_SECONDS = 300
const SPEECH_RATE = 16000
const SPEECH = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
let current = null

async function openForSpeech(events) {
  if (isMicrophoneMuted()) throw new Error('The microphone is muted on Home')
  const held = borrowMicrophone(events)
  if (held) return held
  const open = rate => openMicrophone({ ...events, wanted: chosenMicrophone(), sound: SPEECH, rate })
  return open(SPEECH_RATE).catch(error => {
    if (error.name !== 'NotSupportedError') throw error
    return open()
  })
}

async function writeDown(sound) {
  const res = await fetch('/api/dictation/write', { method: 'POST', headers: { 'x-aion': '1' }, body: sound })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}

export function startTalk({ onState, onLevel, onFull, onText }) {
  current?.cancel()
  let microphone = null
  let limit = 0
  let stopLive = null
  const talk = { state: 'opening', startedAt: 0 }
  const isOver = () => talk.state === 'over'
  const change = state => {
    talk.state = state
    if (state === 'over' && current === talk) current = null
    onState(state)
  }
  const close = () => {
    clearTimeout(limit)
    stopLive?.()
    stopLive = null
    microphone?.close()
    microphone = null
  }

  talk.cancel = () => {
    if (isOver()) return
    close()
    change('over')
  }

  talk.finish = async () => {
    if (talk.state !== 'listening') return talk.cancel()
    const sound = microphone.stop()
    close()
    change('writing')
    try {
      const out = await writeDown(sound)
      return isOver() ? undefined : out
    } finally {
      if (!isOver()) change('over')
    }
  }

  talk.ready = openForSpeech({ onLevel, onLost: () => onFull() }).then(opened => {
    if (isOver()) return opened.close()
    microphone = opened
    microphone.start()
    talk.startedAt = performance.now()
    limit = setTimeout(onFull, MAX_SECONDS * 1000)
    if (onText && microphone.rate === LIVE_RATE) stopLive = writeLive({ since: microphone.since, onText })
    change('listening')
  }).catch(error => {
    if (isOver()) return
    change('over')
    throw error
  })

  current = talk
  onState('opening')
  return talk
}

subscribe('microphone', ({ isMuted }) => isMuted && current?.cancel())
