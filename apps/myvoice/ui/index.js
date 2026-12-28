import { icon } from '../../shell/ui/icons.js'
import { $, api, confirmBox, esc, run, toast } from '../../shell/ui/core.js'
import { views } from '../../presenter/ui/index.js'
import { LINES, PARTS } from '../shared/lines.js'
import { findMicrophone, listMicrophones, openMicrophone } from './recorder.js'

const PROBLEMS = { short: 'Too short, read the whole line', long: 'Too long, try again', quiet: 'Too quiet, come closer', loud: 'Too loud, move back', noisy: 'Noisy room' }
const SAMPLE = '[voice Me] [neutral] এটা আমার গলা, কিন্তু কথাগুলো বলছে এআইওএন।\n[excited] শুনতে কেমন লাগছে?\n[neutral] And this is me, speaking English.'
const LEVEL_FALL = 0.85
const MIC_KEY = 'aion.myvoice.microphone'
const readChoice = () => {
  try {
    return JSON.parse(localStorage.getItem(MIC_KEY))
  } catch {
    return null
  }
}
const partOf = id => PARTS.find(part => part.id === id)
const clock = seconds => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`

export const openMyVoice = () => api('/api/myvoice/open', { method: 'POST', body: {} })

async function send(id, sound) {
  const res = await fetch(`/api/myvoice/take?line=${id}`, { method: 'POST', headers: { 'x-aion': '1' }, body: sound })
  const out = await res.json()
  if (!res.ok) throw new Error(out.error)
  return out
}

function draw(host) {
  let voice = { takes: {} }
  let current = LINES[0].id
  let mode = 'idle'
  let microphone = null
  let microphones = []
  let choice = readChoice()
  let startedAt = 0
  let level = 0
  let note = ''
  let player = null
  let isAlive = true

  const box = document.createElement('div')
  box.className = 'mv'
  box.tabIndex = -1
  host.append(box)

  const lineNow = () => LINES.find(({ id }) => id === current)
  const isOpen = id => id === LINES[0].id || Boolean(voice.takes[LINES[0].id])
  const nextOpen = () => LINES.slice(LINES.findIndex(({ id }) => id === current)).concat(LINES).find(({ id }) => !voice.takes[id])

  const railHtml = () => PARTS.map(({ id, icon: mark, name }) => {
    const lines = LINES.filter(({ part }) => part === id)
    const done = lines.filter(line => voice.takes[line.id]).length
    return `<button class="mv-part ${lineNow().part === id ? 'on' : ''} ${done === lines.length ? 'done' : ''}" data-go="${lines[0].id}" ${isOpen(lines[0].id) && mode === 'idle' ? '' : 'disabled'}>${icon(done === lines.length ? 'check' : mark)}<span>${esc(name)}</span><small>${done}/${lines.length}</small></button>`
  }).join('')

  function microphoneHtml() {
    if (!microphones.length) return `<button class="btn sm" data-do="choose" ${mode === 'idle' ? '' : 'disabled'}>${icon('mic')}Choose microphone</button>`
    const chosen = findMicrophone(microphones, choice)?.id
    return `${icon('mic')}<select data-microphone title="Microphone" aria-label="Microphone" ${mode === 'idle' ? '' : 'disabled'}><option value="">System default</option>${microphones.map(({ id, label }) => `<option value="${esc(id)}" ${id === chosen ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`
  }

  function paint() {
    const line = lineNow()
    const { how, icon: mark, name } = partOf(line.part)
    const take = voice.takes[line.id]
    const left = LINES.filter(({ id }) => !voice.takes[id]).reduce((sum, { seconds }) => sum + seconds, 0)
    const isBusy = mode !== 'idle' && mode !== 'recording'
    box.dataset.mode = mode
    box.innerHTML = `<nav class="mv-rail">${railHtml()}</nav>
      <section class="mv-stage">
        <header><span class="chip">${icon(mark)}${esc(name)}</span><b>${esc(how)}</b><span class="mv-left">${icon('clock')}${left ? clock(left) : icon('check')}</span></header>
        <p class="mv-text" lang="${line.part === 'english' ? 'en' : 'bn'}">${esc(line.text)}</p>
        <div class="mv-time" role="progressbar" aria-label="Time"><i></i></div>
        <div class="mv-level" aria-hidden="true"><i></i></div>
        <div class="mv-mic">${microphoneHtml()}</div>
        <div class="mv-note" role="status">${esc(note)}</div>
        <footer>
          <button class="btn icon" data-do="hear" title="Listen" aria-label="Listen" ${take && mode === 'idle' ? '' : 'disabled'}>${icon('play')}</button>
          <button class="mv-record" data-do="record" title="Space" aria-label="${mode === 'recording' ? 'Stop' : 'Record'}" ${isBusy ? 'disabled' : ''}>${icon(mode === 'recording' ? 'stop' : 'mic')}</button>
          <button class="btn icon" data-do="next" title="Next" aria-label="Next line" ${mode === 'idle' && isOpen(LINES[1].id) ? '' : 'disabled'}>${icon('right')}</button>
        </footer>
        <div class="mv-end">${voice.ready ? `<button class="btn primary" data-do="try" ${mode === 'idle' ? '' : 'disabled'}>${icon('sparkles')}${mode === 'speaking' ? 'Speaking' : 'Hear my clone'}</button>` : ''}${voice.done ? `<button class="btn icon" data-do="remove" title="Delete my voice" aria-label="Delete my voice" ${mode === 'idle' ? '' : 'disabled'}>${icon('trash')}</button>` : ''}</div>
      </section>`
  }

  function follow() {
    if (!isAlive || !box.isConnected) return end()
    level *= LEVEL_FALL
    if (mode === 'recording') $('.mv-time i', box).style.width = `${Math.min(100, (performance.now() - startedAt) / 10 / lineNow().seconds)}%`
    $('.mv-level i', box).style.width = `${Math.min(100, level * 110)}%`
    requestAnimationFrame(follow)
  }

  function end() {
    isAlive = false
    player?.pause()
    navigator.mediaDevices?.removeEventListener?.('devicechange', updateMicrophones)
    closeMicrophone()
  }

  function closeMicrophone() {
    const closing = microphone?.close()
    microphone = null
    level = 0
    return closing
  }

  async function updateMicrophones() {
    microphones = await listMicrophones()
    if (isAlive && mode === 'idle') paint()
  }

  function loseMicrophone() {
    closeMicrophone()
    if (mode === 'recording') mode = 'idle'
    note = 'Microphone is gone'
    paint()
  }

  async function useMicrophone() {
    if (microphone) return
    mode = 'opening'
    paint()
    microphone = await openMicrophone({ wanted: choice, onLevel: peak => (level = Math.max(level, peak)), onLost: loseMicrophone })
    if (!isAlive) return end()
    microphones = await listMicrophones()
    mode = 'idle'
    paint()
  }

  async function changeMicrophone(id) {
    choice = microphones.find(item => item.id === id) || null
    localStorage.setItem(MIC_KEY, JSON.stringify(choice))
    note = voice.done ? 'Use one microphone for all lines' : ''
    await closeMicrophone()
    await useMicrophone()
  }

  function play(address) {
    player?.pause()
    player = new Audio(address)
    return player.play()
  }

  async function refresh() {
    voice = await api('/api/myvoice')
  }

  async function record() {
    player?.pause()
    await useMicrophone()
    if (!isAlive || !microphone) return
    microphone.start()
    startedAt = performance.now()
    note = ''
    mode = 'recording'
    paint()
  }

  async function finish() {
    const sound = microphone.stop()
    mode = 'saving'
    paint()
    try {
      const { saved, problem, warning } = await send(current, sound)
      note = PROBLEMS[problem || warning] || ''
      await refresh()
      if (saved && !warning) current = nextOpen()?.id ?? current
    } finally {
      mode = 'idle'
      paint()
    }
  }

  async function speakSample() {
    mode = 'speaking'
    paint()
    try {
      const { result } = await api('/api/tools/studio.voice', { method: 'POST', body: { by: 'user', input: { script: SAMPLE, take: 1 + Math.floor(Math.random() * 1000) } } })
      const [folder, file] = [result.file.slice(0, result.file.lastIndexOf('/')), result.file.slice(result.file.lastIndexOf('/') + 1)]
      await play(`/api/media/raw?project=${encodeURIComponent(folder)}&path=${encodeURIComponent(file)}`)
    } finally {
      mode = 'idle'
      paint()
    }
  }

  const acts = {
    record: () => mode === 'recording' ? finish() : mode === 'idle' ? record() : null,
    hear: () => play(`/api/myvoice/take?line=${current}&v=${voice.takes[current].at}`),
    next() {
      current = LINES[(LINES.findIndex(({ id }) => id === current) + 1) % LINES.length].id
      note = ''
      paint()
    },
    choose: useMicrophone,
    try: speakSample,
    async remove() {
      if (!await confirmBox('Delete my voice?', 'All recordings', 'Delete')) return
      await run(api('/api/myvoice/remove', { method: 'POST', body: {} }), 'Deleted')
      current = LINES[0].id
      await refresh()
      paint()
    }
  }

  const attempt = work => Promise.resolve().then(work).catch(error => {
    mode = 'idle'
    paint()
    toast(error.message, 'bad')
  })

  const act = name => attempt(acts[name])

  box.addEventListener('change', ({ target }) => {
    if (!target.matches('[data-microphone]')) return
    attempt(() => changeMicrophone(target.value))
    box.focus({ preventScroll: true })
  })
  box.addEventListener('click', ({ target }) => {
    const button = target.closest('button:not([disabled])')
    if (!button) return
    if (button.dataset.go) {
      current = button.dataset.go
      note = ''
      paint()
    } else act(button.dataset.do)
    box.focus({ preventScroll: true })
  })
  box.addEventListener('keydown', event => {
    if (event.code !== 'Space' || event.repeat || event.target.closest('button, select')) return
    event.preventDefault()
    act('record')
  })

  paint()
  refresh().then(() => {
    current = nextOpen()?.id ?? current
    paint()
    box.focus({ preventScroll: true })
  }).catch(error => toast(error.message, 'bad'))
  navigator.mediaDevices?.addEventListener?.('devicechange', updateMicrophones)
  updateMicrophones().catch(console.error)
  requestAnimationFrame(follow)
}

views.myvoice = draw
