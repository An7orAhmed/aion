import { icon } from '../../shell/ui/icons.js'
import { $, esc } from '../../shell/ui/core.js'

const MAX_TEXT = 40000

export function createMonitor(host, onSend) {
  let texts = {}
  let bauds = {}
  let chips = []
  let chosen = ''
  host.innerHTML = `<form class="cv-serial-bar"><div class="cv-serial-chips" role="group" aria-label="Chip"></div><input class="input mono" aria-label="Serial input" placeholder="${esc('Send')}" maxlength="500" autocomplete="off" spellcheck="false">
      <button class="btn sm icon" title="Send" aria-label="Send">${icon('send')}</button><span class="mono small muted" data-baud></span><button type="button" class="btn sm icon" data-clear title="Clear" aria-label="Clear">${icon('trash')}</button></form><pre class="cv-serial-text mono" tabindex="0" aria-label="Serial output"></pre>`
  const output = $('.cv-serial-text', host)
  const field = $('input', host)
  const show = () => {
    const isAtEnd = output.scrollHeight - output.scrollTop - output.clientHeight < 30
    output.textContent = texts[chosen] || ''
    if (isAtEnd) output.scrollTop = output.scrollHeight
    $('[data-baud]', host).textContent = bauds[chosen] ? `${bauds[chosen]} baud` : ''
  }
  const showChips = () => {
    $('.cv-serial-chips', host).innerHTML = chips.length > 1 ? chips.map(name => `<button type="button" class="btn sm ${name === chosen ? 'primary' : ''}" data-chip="${esc(name)}">${esc(name)}</button>`).join('') : ''
  }
  $('form', host).addEventListener('submit', event => {
    event.preventDefault()
    if (!field.value || !chosen) return
    onSend(chosen, `${field.value}\n`)
    field.value = ''
  })
  host.addEventListener('click', event => {
    const chip = event.target.closest('[data-chip]')?.dataset.chip
    if (chip) chosen = chip
    if (event.target.closest('[data-clear]')) texts[chosen] = ''
    if (chip || event.target.closest('[data-clear]')) {
      showChips()
      show()
    }
  })
  return {
    setup(names) {
      chips = names
      texts = {}
      bauds = {}
      if (!names.includes(chosen)) chosen = names[0] || ''
      output.dataset.empty = chosen ? 'Nothing yet' : 'No firmware in a chip'
      for (const control of [field, $('form .btn', host)]) control.disabled = !chosen
      showChips()
      show()
      return names.length
    },
    add(serial, rates) {
      const isNew = Object.keys(serial).length > 0 || rates[chosen] !== bauds[chosen]
      for (const [name, text] of Object.entries(serial)) texts[name] = ((texts[name] || '') + text.replaceAll('\r\n', '\n')).slice(-MAX_TEXT)
      bauds = rates
      if (isNew) show()
    }
  }
}
