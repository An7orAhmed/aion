import { $, api, esc, toast } from '../../shell/ui/core.js'
import { icon } from '../../shell/ui/icons.js'
import { views } from '../../presenter/ui/index.js'
import { sampleButton, stopSample } from '../../myvoice/ui/samples.js'
import { readVoices, voiceNote } from './voices.js'

const fits = ({ languages }, { language }) => !language || languages.includes(language)

function firstChoices(roles, voices) {
  const taken = new Set(roles.map(({ suggest }) => suggest).filter(Boolean))
  return Object.fromEntries(roles.map(role => {
    if (role.suggest) return [role.role, role.suggest]
    const usable = voices.filter(voice => fits(voice, role))
    const { name = '' } = usable.find(voice => voice.kind === 'ai' && !taken.has(voice.name)) || usable[0] || {}
    taken.add(name)
    return [role.role, name]
  }))
}

views.cast = (host, { id, version, data: { roles } }) => {
  const box = document.createElement('div')
  box.className = 'cast'
  host.append(box)
  let voices = []
  let chosen = {}
  let isSending = false

  const optionHtml = (role, voice) => `<div class="cast-voice ${chosen[role.role] === voice.name ? 'on' : ''}"><button data-role="${esc(role.role)}" data-pick="${esc(voice.name)}" aria-pressed="${chosen[role.role] === voice.name}">${icon(voice.kind === 'own' ? 'person' : 'bot')}<span class="col"><b class="ellipsis">${esc(voice.name)}</b><small class="ellipsis">${esc(voiceNote(voice))}</small></span></button>${sampleButton(voice)}</div>`
  const roleHtml = role => `<section><h3>${esc(role.role)}<small>${esc(role.about)}</small></h3><div class="cast-voices">${voices.filter(voice => fits(voice, role)).map(voice => optionHtml(role, voice)).join('')}</div></section>`

  function paint() {
    const names = Object.values(chosen)
    const isShared = new Set(names).size < names.length
    box.innerHTML = `<div class="cast-roles">${roles.map(roleHtml).join('')}</div><footer><span class="small muted">${isShared ? 'Two speakers share a voice' : ''}</span><button class="btn primary" data-send ${isSending || !names.every(Boolean) ? 'disabled' : ''}>${icon('check')}Use ${roles.length === 1 ? 'this voice' : 'these voices'}</button></footer>`
  }

  async function send() {
    isSending = true
    paint()
    stopSample()
    try {
      const say = `Voices: ${roles.map(({ role }) => `${role} = [voice ${chosen[role]}]`).join(', ')}`
      const { ok, chat } = await api('/api/presenter/hear', { method: 'POST', body: { id, version, reply: { say, cast: chosen } } })
      if (!ok) throw new Error('This window is old, ask AION to open it again')
      await api(`/api/presenter/${chat ? 'delete' : 'close'}`, { method: 'POST', body: { id } }).catch(() => {})
    } finally {
      isSending = false
      if (box.isConnected) paint()
    }
  }

  box.addEventListener('click', ({ target }) => {
    const pick = target.closest('[data-pick]')
    if (pick) {
      chosen[pick.dataset.role] = pick.dataset.pick
      const { scrollTop } = $('.cast-roles', box)
      paint()
      $('.cast-roles', box).scrollTop = scrollTop
    } else if (target.closest('[data-send]')) send().catch(error => toast(error.message, 'bad'))
  })

  box.innerHTML = '<div class="loading"><div class="spin"></div></div>'
  readVoices().then(all => {
    voices = all.filter(({ ready }) => ready)
    chosen = firstChoices(roles, voices)
    paint()
  }).catch(error => toast(error.message, 'bad'))
}
