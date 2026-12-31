import { $, esc } from './core.js'
import { icon } from './icons.js'
import { on } from './shared.js'
import { POPOUT, addTaskbarStart, markTaskbarButton } from './dockwin.js'

const GROUPS = ['Create', 'Test', 'System']
const panel = $('#appcenter')
const apps = []
let isOpen = false

const appHtml = ({ act, icon: name, label }) => `<button class="ac-app" data-act="${esc(act)}">${icon(name)}<span>${esc(label)}</span></button>`

function groupHtml(name) {
  const members = apps.filter(({ group }) => group === name)
  return members.length ? `<section class="ac-group" role="group" aria-label="${name}"><h3>${name}</h3>${members.map(appHtml).join('')}</section>` : ''
}

export function markApps() {
  for (const { act, label, hint = label, isOn } of apps) {
    const button = $(`[data-act="${act}"]`, panel)
    const isRunning = Boolean(isOn?.())
    button.classList.toggle('on', isRunning)
    button.title = isRunning ? `${hint}, open` : hint
  }
}

function checkApps() {
  const checks = new Set(apps.map(({ check }) => check).filter(Boolean))
  for (const check of checks) check().then(markApps, () => {})
}

function setOpen(open) {
  if (open === isOpen) return
  isOpen = open
  panel.hidden = !open
  markTaskbarButton('appCenter', open)
  if (!open) return
  markApps()
  checkApps()
}

export function addApp(app) {
  if (POPOUT) return
  apps.push({ ...app, group: GROUPS.includes(app.group) ? app.group : 'System' })
  apps.sort((a, b) => a.label.localeCompare(b.label))
  panel.innerHTML = GROUPS.map(groupHtml).join('')
  markApps()
}

if (!POPOUT) {
  addTaskbarStart(() => `<button class="ac-btn ${isOpen ? 'on' : ''}" data-act="appCenter" title="Apps" aria-label="Apps" aria-expanded="${isOpen}" aria-controls="appcenter">${icon('apps')}</button>`)
  addEventListener('dock:active', markApps)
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
