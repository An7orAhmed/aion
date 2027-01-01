import { icon } from '../../shell/ui/icons.js'
import { api, toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { subscribe } from '../../shell/ui/live.js'
import { openMicrophone } from '../../myvoice/ui/recorder.js'
import { chosenMicrophone } from './microphone.js'

const KEY = 'aion.dictation.hold'
const RATE = 16000
const RETRY_MS = 3000
const SOUND = { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
const LABELS = { off: 'Keep the microphone on', opening: 'Connecting the microphone', on: 'Disconnect the microphone' }
let state = 'off'
let isMuted = false
let isMuting = false
let muteVersion = 0
let held = null
let turn = 0
let retry = 0
let user = null

const holdGlyph = () => state === 'opening' ? '<span class="spin sm"></span>' : icon('mic')
const muteLabel = () => isMuted ? 'Unmute the microphone' : 'Mute the microphone'
export const isMicrophoneMuted = () => isMuted
export const holdButton = () => `<div class="btngroup mic-group">
  <button type="button" class="btn icon mic-btn mic-hold" data-act="micHold" data-hold="${state}" aria-pressed="${state !== 'off'}" title="${LABELS[state]}" aria-label="${LABELS[state]}">${holdGlyph()}</button>
  <button type="button" class="btn icon mic-btn mic-mute" data-act="micMute" data-muted="${isMuted}" aria-pressed="${isMuted}" title="${muteLabel()}" aria-label="${muteLabel()}">${icon('micOff')}</button>
</div>`

function paint() {
  for (const button of document.querySelectorAll('.mic-hold')) {
    button.dataset.hold = state
    button.setAttribute('aria-pressed', state !== 'off')
    button.title = button.ariaLabel = LABELS[state]
    button.innerHTML = holdGlyph()
  }
  for (const button of document.querySelectorAll('.mic-mute')) {
    button.dataset.muted = isMuted
    button.setAttribute('aria-pressed', isMuted)
    button.title = button.ariaLabel = muteLabel()
  }
}

function change(next) {
  state = next
  paint()
}

function letGo() {
  turn++
  clearTimeout(retry)
  user = null
  held?.close()
  held = null
}

function stop() {
  sessionStorage.removeItem(KEY)
  letGo()
  change('off')
}

function showMuted(next) {
  muteVersion++
  isMuted = Boolean(next)
  if (isMuted) return stop()
  paint()
}

async function open(isAgain = false) {
  if (isMuted) return
  letGo()
  const mine = turn
  change('opening')
  const events = {
    wanted: chosenMicrophone(),
    sound: SOUND,
    onLevel: peak => user?.onLevel(peak),
    onLost() {
      if (mine !== turn || isMuted) return
      user?.onLost()
      open(true)
    }
  }
  try {
    const opened = await openMicrophone({ ...events, rate: RATE }).catch(error => {
      if (error.name !== 'NotSupportedError') throw error
      return openMicrophone(events)
    })
    if (mine !== turn || isMuted) return opened.close()
    held = opened
    change('on')
  } catch (error) {
    if (mine !== turn || isMuted) return
    if (isAgain) return void (retry = setTimeout(() => open(true), RETRY_MS))
    stop()
    toast(error.message, 'bad')
  }
}

export function borrowMicrophone(events) {
  if (!held || isMuted) return null
  const mine = user = events
  const { start, stop: end, rate, since } = held
  return {
    rate,
    since,
    start,
    stop: end,
    close() {
      if (user !== mine) return
      user = null
      end()
    }
  }
}

function hold() {
  sessionStorage.setItem(KEY, '1')
  return open()
}

async function setMute(next) {
  if (isMuting) return
  isMuting = true
  try {
    showMuted((await api('/api/dictation/mute', { method: 'POST', body: { on: next } })).isMuted)
  } catch (error) {
    toast(error.message, 'bad')
  } finally {
    isMuting = false
  }
}

on('micHold', async () => {
  if (state !== 'off') return stop()
  if (isMuted) await setMute(false)
  if (!isMuted && state === 'off') await hold()
})
on('micMute', () => setMute(!isMuted))
document.addEventListener('change', ({ target }) => {
  if (!isMuted && state !== 'off' && target.matches('[data-dictation-microphone]')) queueMicrotask(() => open())
})
subscribe('dictation', ({ on: isOn }) => !isOn && stop())
subscribe('microphone', message => showMuted(message.isMuted))
api('/api/dictation').then(now => {
  if (!muteVersion) showMuted(now.isMuted)
  if (!isMuted && sessionStorage.getItem(KEY) && state === 'off') open(true)
}).catch(() => {
  if (!isMuted && sessionStorage.getItem(KEY) && state === 'off') open(true)
})
