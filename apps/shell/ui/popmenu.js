import { icon } from './icons.js'
import { esc } from './core.js'

export const pageMenu = []

let menu = null

export function closePopMenu() {
  menu?.remove()
  menu = null
}

export function openPopMenu(event, items) {
  closePopMenu()
  const doc = event.target.ownerDocument
  const page = doc.defaultView
  menu = Object.assign(doc.createElement('div'), {
    className: 'ctx-menu pop-menu',
    innerHTML: items.map((item, i) => item
      ? `<button class="ctx-item ${item.danger ? 'danger' : ''}" data-pick="${i}">${icon(item.icon)}<span>${esc(item.label)}</span></button>`
      : '<div class="ctx-sep"></div>').join('')
  })
  doc.body.append(menu)
  const { width, height } = menu.getBoundingClientRect()
  menu.style.left = `${Math.max(6, Math.min(event.clientX, page.innerWidth - width - 6))}px`
  menu.style.top = `${Math.max(6, Math.min(event.clientY, page.innerHeight - height - 6))}px`
  menu.addEventListener('click', click => {
    const pick = click.target.closest('[data-pick]')?.dataset.pick
    if (pick == null) return
    closePopMenu()
    items[pick].run()
  })
  doc.addEventListener('pointerdown', function dismiss(down) {
    if (menu?.contains(down.target)) return
    doc.removeEventListener('pointerdown', dismiss, true)
    closePopMenu()
  }, true)
}

addEventListener('keydown', event => event.key === 'Escape' && closePopMenu(), true)
addEventListener('blur', closePopMenu)
addEventListener('wheel', closePopMenu, { passive: true })
