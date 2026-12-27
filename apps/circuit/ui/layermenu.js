import { icon } from '../../shell/ui/icons.js'
import { esc } from '../../shell/ui/core.js'

export const SILK = 'Silkscreen'
const MENU = 'cv-layers'

export function openLayerMenu(anchor, { layers, state, tone, onPick, onToggle, onAll }) {
  const old = document.querySelector(`.${MENU}`)
  if (old) return old.remove()
  document.querySelectorAll('.cv-ctx').forEach(item => item.remove())
  const menu = document.createElement('div')
  menu.className = `ctx-menu cv-ctx ${MENU}`
  menu.setAttribute('role', 'group')
  menu.setAttribute('aria-label', 'Layers')
  const row = (name, { active, hidden }) => {
    const isShown = !hidden.has(name)
    const isCopper = name !== SILK
    return `<div class="cv-layer ${isShown ? '' : 'off'}">
      <button type="button" class="ctx-item ${name === active ? 'on' : ''}" data-pick="${esc(name)}" ${isCopper ? `aria-pressed="${name === active}" title="Work on ${esc(name)}"` : 'tabindex="-1" title="Names and part outlines"'}><i class="cv-layer-dot ${isCopper ? tone(name) : 'silk'}"></i><span>${esc(name)}</span></button>
      <button type="button" class="ctx-item cv-layer-eye" data-eye="${esc(name)}" aria-pressed="${isShown}" ${name === active ? 'disabled' : ''} title="${name === active ? 'The active layer stays visible' : isShown ? 'Hide' : 'Show'}" aria-label="Show ${esc(name)}">${icon(isShown ? 'eye' : 'eyeOff')}</button></div>`
  }
  const draw = () => {
    const now = state()
    const held = menu.contains(document.activeElement) ? document.activeElement.dataset : null
    menu.innerHTML = `${[...layers, SILK].map(name => row(name, now)).join('')}<div class="ctx-sep"></div><button type="button" class="ctx-item" data-all ${now.hidden.size ? '' : 'disabled'}>${icon('eye')}<span>Show all</span></button>`
    const again = held?.eye ? `[data-eye="${held.eye}"]` : held?.pick ? `[data-pick="${held.pick}"]` : ''
    if (again) menu.querySelector(again)?.focus()
  }
  const close = () => {
    menu.remove()
    removeEventListener('pointerdown', away, true)
    removeEventListener('keydown', escape, true)
  }
  const away = event => {
    if (!menu.isConnected || !menu.contains(event.target) && !anchor.contains(event.target)) close()
  }
  const escape = event => {
    if (event.key !== 'Escape' || !menu.isConnected) return
    event.stopPropagation()
    close()
    anchor.focus()
  }
  menu.addEventListener('click', event => {
    const button = event.target.closest('button')
    if (!button || button.disabled) return
    const { pick, eye } = button.dataset
    if (pick && pick !== SILK) onPick(pick)
    else if (pick || eye) onToggle(pick || eye)
    else onAll()
    draw()
  })
  draw()
  document.body.appendChild(menu)
  const { left, bottom } = anchor.getBoundingClientRect()
  menu.style.left = `${Math.max(8, Math.min(left, innerWidth - menu.offsetWidth - 8))}px`
  menu.style.top = `${Math.max(8, Math.min(bottom + 4, innerHeight - menu.offsetHeight - 8))}px`
  addEventListener('pointerdown', away, true)
  addEventListener('keydown', escape, true)
  menu.querySelector('[data-pick]')?.focus()
}
