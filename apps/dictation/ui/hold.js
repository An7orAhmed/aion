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
const LABELS = { off: 'Keep the microphone on', opening: 'Connecting the microphone', on: 'Mute the microphone', muted: 'Unmute the microphone' }
let state = 'off'
let isMuted = false
let held = null
let turn = 0
let retry = 0
let user = null

const view = () => isMuted ? 'muted' : state
const glyph = () => view() === 'opening' ? '<span class="spin sm"></span>' : icon(isMuted ? 'micOff' : 'mic')
export const isMicrophoneMuted = () => isMuted
export const holdButton = () => `<div class="btngroup">
  <button type="button" class="btn icon mic-btn mic-hold" data-act="micHold" data-hold="${view()}" title="${LABELS[view()]}" aria-label="${LABELS[view()]}">${glyph()}</button>
  <button type="button" class="btn icon mic-release" data-act="micRelease" title="Disconnect the microphone" aria-label="Disconnect the microphone" ${view() === 'on' ? '' : 'hidden'}>${icon('x')}</button>
</div>`

function paint() {
  for (const button of document.querySelectorAll('.mic-hold')) {
    button.dataset.hold = view()
    button.title = button.ariaLabel = LABELS[view()]
    button.innerHTML = glyph()
  }
  for (const button of document.querySelectorAll('.mic-release')) button.hidden = view() !== 'on'
}

function change(next) {
  state = next
  paint()
}

function showMuted(next) {
  isMuted = Boolean(next)
  held?.mute(isMuted)
  paint()
}

function letGo() {
  turn++
  clearTimeout(retry)
  held?.close()
  held = null
}

async function open(isAgain = false) {
  letGo()
  const mine = turn
  change('opening')
  const events = {
    wanted: chosenMicrophone(),
    sound: SOUND,
    onLevel: peak => user?.onLevel(peak),
    onLost() {
      if (mine !== turn) return
      user?.onLost()
      open(true)
    }
  }
  try {
    const opened = await openMicrophone({ ...events, rate: RATE }).catch(error => {
      if (error.name !== 'NotSupportedError') throw error
      return openMicrophone(events)
    })
    if (mine !== turn) return opened.close()
    held = opened
    held.mute(isMuted)
    change('on')
  } catch (error) {
    if (mine !== turn) return
    if (isAgain) return void (retry = setTimeout(() => open(true), RETRY_MS))
    stop()
    toast(error.message, 'bad')
  }
}

function stop() {
  sessionStorage.removeItem(KEY)
  letGo()
  change('off')
}

export function borrowMicrophone(events) {
  if (!held) return null
  const mine = user = events
  const { start, stop: end } = held
  return {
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
  try {
    showMuted((await api('/api/dictation/mute', { method: 'POST', body: { on: next } })).isMuted)
  } catch (error) {
    toast(error.message, 'bad')
  }
}

on('micHold', async () => {
  if (view() === 'opening') return stop()
  if (view() === 'on') return setMute(true)
  if (isMuted) await setMute(false)
  if (!isMuted && state === 'off') await hold()
})
on('micRelease', stop)
document.addEventListener('change', ({ target }) => {
  if (state !== 'off' && target.matches('[data-dictation-microphone]')) queueMicrotask(() => open())
})
subscribe('dictation', ({ on: isOn }) => !isOn && stop())
subscribe('microphone', message => showMuted(message.isMuted))
api('/api/dictation').then(now => showMuted(now.isMuted)).catch(() => {})
if (sessionStorage.getItem(KEY)) open(true)
