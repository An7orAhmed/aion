import { icon } from '../../shell/ui/icons.js'
import { $, api, closeLayer, confirmBox, esc, modal, run, setLayerCloseHandler, toast } from '../../shell/ui/core.js'
import { on } from '../../shell/ui/shared.js'
import { subscribe } from '../../shell/ui/live.js'
import { openMicrophone } from '../../myvoice/ui/recorder.js'
import { chosenMicrophone } from './microphone.js'
import { drawWave, waveHtml } from './wave.js'

const LINES = ['Hey AION', 'Hey AION', 'Hey AION, open the settings page', 'Hey AION, ক্যালকুলেটর খোলো', 'Hey AION, আজকে আবহাওয়া কেমন']
const LINE_MS = 3500
const REST_AGAIN_MS = 5000
let repaint = () => {}

const row = (glyph, label, control) => `<div class="set-row"><span class="set-ic">${icon(glyph)}</span><span class="set-label">${label}</span>${control}</div>`
const toggle = (isOn, label, act) => `<button type="button" class="switch ${isOn ? 'on' : ''}" role="switch" aria-checked="${isOn}" aria-label="${label}" data-act="${act}" data-on="${isOn}"></button>`

export function wakeRows({ on: isOn, ownerOnly, hasOwner, problem }) {
  const teach = hasOwner
    ? `<button type="button" class="btn sm icon" data-act="wakeForget" title="Forget my voice" aria-label="Forget my voice">${icon('trash')}</button>${toggle(ownerOnly, 'Only my voice', 'wakeOwner')}`
    : `<button type="button" class="btn sm" data-act="wakeTeach">${icon('mic')}Teach my voice</button>`
  return `${row('volume', '"Hey AION"', toggle(isOn, 'Hey AION', 'wakeToggle'))}
    ${isOn ? row('lock', 'Only my voice', teach) : ''}
    ${isOn && problem ? `<div class="set-row small">${icon('alert')}<span class="set-label">${esc(problem)}</span></div>` : ''}`
}

export const onWakeChange = fn => (repaint = fn)
const change = (body, done) => run(api('/api/dictation/wake', { method: 'POST', body }), done).catch(() => {}).finally(() => repaint())
const flip = (key, name) => ({ dataset }) => {
  const isOn = dataset.on !== 'true'
  return change({ [key]: isOn, ...(isOn && key === 'on' ? { microphone: chosenMicrophone()?.label || '' } : {}) }, `${name}: ${isOn ? 'on' : 'off'}`)
}

on('wakeToggle', flip('on', 'Hey AION'))
on('wakeOwner', flip('ownerOnly', 'Only my voice'))
on('wakeForget', async () => {
  if (!await confirmBox('Forget your voice?', 'Then every voice can wake AION.', 'Forget')) return
  await run(api('/api/dictation/voice', { method: 'DELETE' }), 'Forgotten').catch(() => {})
  repaint()
})

const rest = isOn => api('/api/dictation/wake/rest', { method: 'POST', body: { on: isOn } }).catch(() => {})
async function restWhileOpen(body) {
  const timer = setInterval(() => body.isConnected ? rest(true) : clearInterval(timer), REST_AGAIN_MS)
  setLayerCloseHandler(() => {
    clearInterval(timer)
    rest(false)
    repaint()
  })
  await rest(true)
}

async function send(line, sound) {
  const res = await fetch(`/api/dictation/voice/${line}`, { method: 'POST', headers: { 'x-aion': '1' }, body: sound })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}

async function record(host) {
  let wave = null
  const microphone = await openMicrophone({ wanted: chosenMicrophone(), onLevel: peak => wave?.push(peak), onLost: () => {} })
  try {
    host.innerHTML = `${waveHtml()}<span class="dict-time">0:00</span>`
    const startedAt = performance.now()
    wave = drawWave({ host, startedAt: () => startedAt, onGone: () => {} })
    microphone.start()
    await new Promise(resolve => setTimeout(resolve, LINE_MS))
    return microphone.stop()
  } finally {
    wave?.stop()
    await microphone.close()
  }
}

on('wakeTeach', async () => {
  const box = modal('Teach my voice', '<div class="wake-teach"></div>', '')
  const body = $('.wake-teach', box)
  let line = 0
  let isBusy = false
  const paint = (problem = '') => {
    body.innerHTML = `<div class="wake-steps">${LINES.map((_, i) => `<i class="${i < line ? 'done' : ''}"></i>`).join('')}</div>
      <p class="wake-line">${esc(LINES[line])}</p>
      <div class="wake-talk"><button type="button" class="btn primary" data-record>${icon('mic')}Speak</button></div>
      ${problem ? `<p class="small bad">${esc(problem)}</p>` : ''}`
  }
  body.innerHTML = '<div class="wake-talk"><span class="spin"></span>Getting ready</div>'
  await restWhileOpen(body)
  try {
    await api('/api/dictation/voice', { method: 'POST' })
  } catch (error) {
    if (body.isConnected) body.innerHTML = `<p class="bad">${esc(error.message)}</p>`
    return
  }
  if (body.isConnected) paint()
  body.addEventListener('click', async ({ target }) => {
    if (isBusy || !target.closest('[data-record]')) return
    isBusy = true
    const talk = $('.wake-talk', body)
    try {
      const sound = await record(talk)
      if (!body.isConnected) return
      talk.innerHTML = '<span class="spin"></span>'
      const { isDone } = await send(line, sound)
      if (!body.isConnected) return
      if (isDone) {
        closeLayer()
        return toast('AION knows your voice', 'ok')
      }
      line++
      paint()
    } catch (error) {
      if (line === LINES.length - 1 && /different voices/.test(error.message)) line = 0
      paint(error.message)
    } finally {
      isBusy = false
    }
  })
})

document.addEventListener('change', ({ target }) => {
  if (target.matches('[data-dictation-microphone]') && document.querySelector('[data-act="wakeToggle"][data-on="true"]')) queueMicrotask(() => change({ microphone: chosenMicrophone()?.label || '' }))
})
subscribe('wake', ({ state }) => state === 'off' && repaint())
