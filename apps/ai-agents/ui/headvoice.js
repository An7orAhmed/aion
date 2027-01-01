import { icon } from '../../shell/ui/icons.js'
import { $, esc, toast } from '../../shell/ui/core.js'
import { heardText } from '../../dictation/ui/index.js'
import { MAX_SECONDS, startTalk } from '../../dictation/ui/session.js'
import { drawWave, waveHtml } from '../../dictation/ui/wave.js'
import { react } from './companion.js'

const SEND_MS = 1500

export const voiceHtml = () => '<div class="ch-voice" role="status" hidden></div><div class="ch-live" aria-hidden="true" hidden><span></span></div>'

const VIEWS = {
  opening: () => '<span class="spin sm"></span>',
  hold: () => `${waveHtml()}<span class="dict-time">0:00</span><span class="ch-tip" data-send="Let go to send" data-drop="Let go to cancel"></span>`,
  long: () => `<button type="button" class="ch-key" data-voice="cancel" title="Cancel" aria-label="Cancel">${icon('x')}</button>${waveHtml()}<span class="dict-time">0:00</span><button type="button" class="ch-key ok" data-voice="finish" title="Done" aria-label="Done">${icon('check')}</button>`,
  writing: () => `<span class="ch-dots" aria-label="Writing"><i></i><i></i><i></i></span><button type="button" class="ch-key" data-voice="cancel" title="Cancel" aria-label="Cancel">${icon('x')}</button>`,
  waiting: () => `<span class="ch-dots" aria-label="Listening"><i></i><i></i><i></i></span>${icon('mic')}<button type="button" class="ch-key" data-voice="cancel" title="Cancel" aria-label="Cancel">${icon('x')}</button>`,
  sending: text => `<button type="button" class="ch-heard" data-voice="edit" title="Edit">${esc(text)}</button><button type="button" class="ch-key ch-stop" data-voice="cancel" title="Cancel" aria-label="Cancel" style="--wait:${SEND_MS}ms">${icon('x')}</button>`
}

export function mountVoice(root, { onCommand, onLong }) {
  const pill = $('.ch-voice', root)
  const live = $('.ch-live', root)
  let talk = null
  let wave = null
  let kind = ''
  let pending = null
  let isCalled = false
  let isRefused = false

  function show(view, text) {
    pill.dataset.view = view
    pill.innerHTML = VIEWS[view](text)
    pill.hidden = false
    root.classList.add('talking')
  }

  function hide() {
    clearTimeout(pending?.timer)
    pending = null
    isCalled = false
    pill.hidden = true
    pill.innerHTML = ''
    live.hidden = true
    root.classList.remove('talking', 'listening', 'away')
  }

  function follow(state) {
    wave?.stop()
    wave = null
    root.classList.toggle('listening', state === 'listening')
    if (state === 'opening') return show('opening')
    if (state === 'over') return hide()
    if (state === 'writing') {
      react('thinking', 60 * 1000)
      return show('writing')
    }
    react('listening', MAX_SECONDS * 1000)
    show(kind)
    wave = drawWave({ host: root, startedAt: () => talk.startedAt, onGone: () => talk.cancel() })
  }

  function showWords(text) {
    live.firstChild.textContent = text
    live.hidden = false
  }

  function begin(next) {
    hide()
    kind = next
    talk = startTalk({ onState: follow, onLevel: peak => wave?.push(peak), onFull: finish, onText: showWords })
    talk.ready.catch(error => {
      react('worried', 4000)
      toast(error.message, 'bad')
    })
  }

  async function finish() {
    const isCommand = kind === 'hold'
    const text = await heardText(talk).catch(error => void toast(error.message, 'bad'))
    react(text ? 'happy' : 'curious', 2500)
    if (!text) return
    if (!isCommand) return onLong(text)
    offer(text, onCommand)
  }

  function offer(text, use) {
    show('sending', text)
    pending = { text, timer: setTimeout(() => take(use), SEND_MS) }
  }

  const calls = {
    listening() {
      isRefused = false
      isCalled = true
      react('listening', 30 * 1000)
      show('waiting')
    },
    writing() {
      if (!isCalled) return
      react('thinking', 60 * 1000)
      show('writing')
    },
    over() {
      if (isCalled) hide()
      react('calm', 1200)
    }
  }

  function take(use) {
    const { text } = pending
    hide()
    use(text)
  }

  function cancel() {
    if (pending) return hide()
    if (isCalled) {
      isRefused = true
      hide()
    } else talk?.cancel()
    react('calm', 1200)
  }

  const isBusy = () => Boolean(pending) || root.classList.contains('talking')

  pill.addEventListener('click', event => {
    const action = event.target.closest('[data-voice]')?.dataset.voice
    if (action === 'cancel') cancel()
    if (action === 'finish') finish()
    if (action === 'edit') take(onLong)
  })
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !isBusy() || !root.isConnected) return
    event.stopPropagation()
    event.preventDefault()
    cancel()
  }, true)

  return {
    isBusy,
    called(state) {
      if (isCalled || !isBusy()) calls[state]?.()
    },
    canTake: () => !isRefused && (isCalled || !isBusy()),
    heard(text, use) {
      react('happy', 2500)
      offer(text, use)
    },
    tap() {
      if (kind === 'long' && talk?.state === 'listening') finish()
    },
    hold: () => begin('hold'),
    long: () => begin('long'),
    away: isAway => root.classList.toggle('away', isAway),
    release: isCancelled => isCancelled || talk.state !== 'listening' ? cancel() : finish()
  }
}
