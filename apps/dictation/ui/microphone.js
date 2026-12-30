import { icon } from '../../shell/ui/icons.js'
import { esc, toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { allowMicrophones, findMicrophone, listMicrophones, readMicrophone, saveMicrophone } from '../../myvoice/ui/recorder.js'

const KEY = 'aion.dictation.microphone'
let known = []

export const chosenMicrophone = () => readMicrophone(KEY)
export const microphoneSlot = () => '<span class="dict-mics" data-dictation-microphones></span>'

const option = (id, label, isChosen) => `<option value="${esc(id)}" ${isChosen ? 'selected' : ''}>${esc(label)}</option>`

function slotHtml() {
  const choice = chosenMicrophone()
  if (!known.length) return `<button type="button" class="btn sm" data-act="dictationMicrophones" title="Choose microphone">${icon('mic')}<span class="ellipsis">${esc(choice?.label || 'Choose')}</span></button>`
  const found = findMicrophone(known, choice)
  const missing = choice && !found ? option(choice.id, `${choice.label} (not connected)`, true) : ''
  return `<select data-dictation-microphone aria-label="Microphone">${option('', 'System default', !choice)}${known.map(({ id, label }) => option(id, label, id === found?.id)).join('')}${missing}</select>`
}

function paint() {
  const slot = document.querySelector('[data-dictation-microphones]')
  if (slot) slot.innerHTML = slotHtml()
}

export async function showMicrophones() {
  navigator.mediaDevices?.addEventListener('devicechange', showMicrophones)
  paint()
  const now = await listMicrophones().catch(() => [])
  if (now.length) known = now
  paint()
}

on('dictationMicrophones', async button => {
  button.disabled = true
  try {
    known = await allowMicrophones()
    if (!known.length) toast('No microphone found', 'bad')
  } catch (error) {
    toast(error.message, 'bad')
  }
  paint()
})

document.addEventListener('change', ({ target }) => {
  if (!target.matches('[data-dictation-microphone]')) return
  const choice = chosenMicrophone()
  saveMicrophone(KEY, known.find(({ id }) => id === target.value) || (target.value && choice) || null)
  toast('Saved', 'ok')
  paint()
})
