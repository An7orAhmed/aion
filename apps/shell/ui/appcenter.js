import { $, esc } from './core.js'
import { icon } from './icons.js'
import { on } from './shared.js'
import { POPOUT, addTaskbarStart, markTaskbarButton } from './dockwin.js'

const panel = $('#appcenter')
const apps = []
let isOpen = false

function paint() {
  panel.innerHTML = apps.map(({ act, icon: name, label, hint = label, isOn }) => {
    const active = Boolean(isOn?.())
    return `<button class="ac-app ${active ? 'on' : ''}" data-act="${esc(act)}" title="${esc(hint)}">${icon(name)}<span>${esc(label)}</span></button>`
  }).join('')
}

function setOpen(open) {
  if (open === isOpen) return
  isOpen = open
  if (open) paint()
  panel.hidden = !open
  markTaskbarButton('appCenter', open)
}

export function addApp(app) {
  if (POPOUT) return
  apps.push(app)
  apps.sort((a, b) => a.label.localeCompare(b.label))
  paint()
}

if (!POPOUT) {
  addTaskbarStart(() => `<button class="ac-btn ${isOpen ? 'on' : ''}" data-act="appCenter" title="Apps" aria-label="Apps" aria-expanded="${isOpen}" aria-controls="appcenter">${icon('apps')}</button>`)
  on('appCenter', () => setOpen(!isOpen))
  panel.addEventListener('click', event => event.target.closest('[data-act]') && setOpen(false))
  document.addEventListener('pointerdown', event => {
    if (isOpen && !event.target.closest('#appcenter, [data-act="appCenter"]')) setOpen(false)
  }, true)
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !isOpen) return
    event.stopPropagation()
    setOpen(false)
    $('[data-act="appCenter"]')?.focus()
  }, true)
}
