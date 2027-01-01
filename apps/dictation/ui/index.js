import { icon } from '../../shell/ui/icons.js'
import { toast } from '../../shell/ui/core.js'
import { on, state } from '../../shell/ui/shared.js'
import { subscribe } from '../../shell/ui/live.js'
import { rememberDictated, wasDictated } from '../shared/dictated.js'
import { showLive } from './live.js'
import { startTalk } from './session.js'
import { drawWave, waveHtml } from './wave.js'

export { rememberDictated, wasDictated }
const BUTTON_BARS = 9
let active = null

export const canDictate = () => state.dictationEnabled === true
export const micButton = () => `<button type="button" class="btn sm icon mic-btn" data-act="dictate" title="Speak" aria-label="Speak">${icon('mic')}</button>`

export function setDictation(isOn) {
  state.dictationEnabled = isOn
  document.documentElement.toggleAttribute('data-dictation', isOn)
}

export function insertText(field, text) {
  const { value, selectionStart: from, selectionEnd: to } = field
  const before = value.slice(0, from)
  const after = value.slice(to)
  field.setRangeText(`${before && !/\s$/.test(before) ? ' ' : ''}${text}${after && !/^\s/.test(after) ? ' ' : ''}`, from, to, 'end')
  field.dispatchEvent(new Event('input', { bubbles: true }))
  field.focus()
}

export async function heardText(talk) {
  const out = await talk.finish()
  if (!out) return ''
  if (!out.text) toast('Heard nothing', 'bad')
  rememberDictated(out.text)
  return out.text
}

const LOOKS = {
  opening: () => '<span class="spin sm"></span>',
  listening: () => `${waveHtml(BUTTON_BARS)}<span class="dict-time">0:00</span>${icon('stop')}`,
  writing: () => '<span class="spin sm"></span>',
  over: () => icon('mic')
}
const LABELS = { opening: 'Cancel', listening: 'Stop', writing: 'Cancel', over: 'Speak' }

function dictate(button, field) {
  let wave = null
  const live = showLive(field)
  const paint = now => {
    wave?.stop()
    wave = null
    button.dataset.talk = now
    button.innerHTML = LOOKS[now]()
    button.title = LABELS[now]
    button.setAttribute('aria-label', LABELS[now])
    if (now === 'listening') wave = drawWave({ host: button, startedAt: () => talk.startedAt, onGone: finish })
    if (now !== 'over') return
    live.clear()
    if (active?.button === button) active = null
  }
  const finish = async () => {
    const text = await heardText(talk).catch(error => void toast(error.message, 'bad'))
    if (text) insertText(field, text)
  }
  const talk = startTalk({ onState: paint, onLevel: peak => wave?.push(peak), onFull: finish, onText: live.write })
  active = { button, talk, finish }
  talk.ready.catch(error => toast(error.message, 'bad'))
}

on('dictate', button => {
  if (active?.button === button) return active.talk.state === 'listening' ? active.finish() : active.talk.cancel()
  const field = button.closest('form, .field')?.querySelector('textarea')
  if (field && !field.disabled) dictate(button, field)
})

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !active) return
  event.stopPropagation()
  event.preventDefault()
  active.talk.cancel()
}, true)

subscribe('dictation', ({ on: isOn }) => setDictation(isOn))
setDictation(canDictate())
