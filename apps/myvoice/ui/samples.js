import { $$, api, esc, toast } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { on } from '../../shell/ui/shared.js'

const FACES = { making: ['refresh', 'Speaking'], playing: ['stop', 'Stop'], idle: ['play', 'Listen'] }
let player = null
let current = { name: '', state: 'idle' }

const stateOf = name => name === current.name ? current.state : 'idle'

export function sampleButton({ name, ready }) {
  const [mark, label] = FACES[stateOf(name)]
  return `<button class="btn icon sm voice-sample" data-act="voiceSample" data-voice="${esc(name)}" data-state="${stateOf(name)}" title="${label}" aria-label="${label} ${esc(name)}" ${ready ? '' : 'disabled'}>${icon(mark)}</button>`
}

function become(name, state) {
  current = { name, state }
  for (const button of $$('.voice-sample')) {
    const { voice } = button.dataset
    if (button.dataset.state !== stateOf(voice)) button.outerHTML = sampleButton({ name: voice, ready: !button.disabled })
  }
}

export function stopSample() {
  player?.pause()
  player = null
  become('', 'idle')
}

export async function playSample(name, take = 1) {
  stopSample()
  become(name, 'making')
  const turn = current
  try {
    const { result } = await api('/api/tools/studio.sample', { method: 'POST', body: { by: 'user', input: { voice: name, take } } })
    if (current !== turn) return
    player = new Audio(`/api/myvoice/sample?file=${encodeURIComponent(result.file.split('/').at(-1))}`)
    player.addEventListener('ended', stopSample)
    await player.play()
    if (current === turn) become(name, 'playing')
  } catch (error) {
    if (current !== turn) return
    stopSample()
    throw error.name === 'NotSupportedError' ? new Error('The sample did not load') : error
  }
}

on('voiceSample', ({ dataset: { voice, state } }) => state === 'idle' ? playSample(voice).catch(error => toast(error.message, 'bad')) : stopSample())
