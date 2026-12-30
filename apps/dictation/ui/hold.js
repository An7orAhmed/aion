import { icon } from '../../shell/ui/icons.js'
import { toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { subscribe } from '../../shell/ui/live.js'
import { openMicrophone } from '../../myvoice/ui/recorder.js'
import { chosenMicrophone } from './microphone.js'

const KEY = 'aion.dictation.hold'
const RATE = 16000
const RETRY_MS = 3000
const SOUND = { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
const LABELS = { off: 'Keep the microphone on', opening: 'Connecting the microphone', on: 'Microphone stays on' }
let state = 'off'
let held = null
let turn = 0
let retry = 0
let user = null

const look = button => {
  button.dataset.hold = state
  button.title = button.ariaLabel = LABELS[state]
  button.setAttribute('aria-pressed', state !== 'off')
  button.innerHTML = state === 'opening' ? '<span class="spin sm"></span>' : icon('mic')
}
export const holdButton = () => `<button type="button" class="btn icon mic-btn mic-hold" data-act="micHold" data-hold="${state}" aria-pressed="${state !== 'off'}" title="${LABELS[state]}" aria-label="${LABELS[state]}">${state === 'opening' ? '<span class="spin sm"></span>' : icon('mic')}</button>`

function change(next) {
  state = next
  document.querySelectorAll('.mic-hold').forEach(look)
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

on('micHold', () => {
  if (state !== 'off') return stop()
  sessionStorage.setItem(KEY, '1')
  open()
})
document.addEventListener('change', ({ target }) => {
  if (state !== 'off' && target.matches('[data-dictation-microphone]')) queueMicrotask(() => open())
})
subscribe('dictation', ({ on: isOn }) => !isOn && stop())
if (sessionStorage.getItem(KEY)) open(true)
