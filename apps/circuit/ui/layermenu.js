import { icon } from '../../shell/ui/icons.js'
import { esc } from '../../shell/ui/core.js'

export const SILK = 'Silkscreen'
const MENU = 'cv-layers'

const LAYER_COLORS = {
  'F.Cu': '#e04f47',
  'B.Cu': '#3b82e6',
  'In1.Cu': '#e0b23f',
  'In2.Cu': '#46b86a',
  'In3.Cu': '#b46be0',
  'In4.Cu': '#3fc4c4',
  'In5.Cu': '#e07f3f',
  'In6.Cu': '#d65f9a',
  [SILK]: '#d8dee9'
}

export function layerLabel(layer) {
  if (layer === 'F.Cu') return 'Top Copper'
  if (layer === 'B.Cu') return 'Bottom Copper'
  if (layer === SILK) return 'Silkscreen'
  const match = /^In(\d+)\.Cu$/.exec(layer || '')
  if (match) return `Inner ${match[1]} Copper`
  return String(layer || '')
}

export function layerMiniIcon(layer) {
  const pos = layer === 'F.Cu' ? 0 : layer === 'B.Cu' ? 2 : 1
  const color = LAYER_COLORS[layer] || LAYER_COLORS['F.Cu']
  const ys = [3, 7, 11]
  return `<svg class="cv-layer-mini" viewBox="0 0 16 14" aria-hidden="true">${ys.map((y, i) => `<rect x="${i === pos ? 1 : 2.5}" y="${y}" width="${i === pos ? 14 : 11}" height="${i === pos ? 2.4 : 1.5}" rx="0.8" fill="${i === pos ? color : 'currentColor'}" opacity="${i === pos ? 1 : 0.28}"/>`).join('')}</svg>`
}

function stackupSvg(layers, { active, hidden }) {
  const count = layers.length
  const w = 224
  const padX = 28
  const boardW = w - padX * 2
  const inner = layers.filter(name => name.startsWith('In'))
  const hasTop = layers.includes('F.Cu')
  const hasBot = layers.includes('B.Cu')
  const coreTop = 24
  const coreH = Math.max(26, inner.length * 11 + 14)
  const coreBot = coreTop + coreH
  const totalH = coreBot + 16
  const silkOff = hidden.has(SILK)
  const slots = []
  if (hasTop) slots.push({ name: 'F.Cu', y: coreTop - 4 })
  inner.forEach((name, i) => {
    const step = coreH / (inner.length + 1)
    slots.push({ name, y: coreTop + step * (i + 1) - 1.5 })
  })
  if (hasBot) slots.push({ name: 'B.Cu', y: coreBot + 1 })
  const bars = slots.map(({ name, y }) => {
    const isOn = name === active
    const isOff = hidden.has(name)
    const color = LAYER_COLORS[name] || '#e04f47'
    const h = isOn ? 4.5 : 3
    const barY = isOn ? y - 0.75 : y
    const marker = isOn ? `<polygon points="${padX - 10},${barY + h / 2 - 3.5} ${padX - 4},${barY + h / 2} ${padX - 10},${barY + h / 2 + 3.5}" fill="${color}"/>` : ''
    return `<g class="cv-stack-layer ${isOn ? 'on' : ''} ${isOff ? 'off' : ''}" data-stack-pick="${esc(name)}"><title>${esc(layerLabel(name))}</title>${marker}<rect x="${padX}" y="${barY}" width="${boardW}" height="${h}" rx="1.5" fill="${color}"/></g>`
  }).join('')
  return `<div class="cv-stack" aria-hidden="true">
    <svg class="cv-stack-svg" viewBox="0 0 ${w} ${totalH}">
      <rect class="cv-stack-core" x="${padX}" y="${coreTop}" width="${boardW}" height="${coreH}" rx="3"/>
      <line class="cv-stack-silk ${silkOff ? 'off' : ''}" x1="${padX + 8}" y1="${coreTop - 10}" x2="${padX + boardW - 8}" y2="${coreTop - 10}"/>
      <text class="cv-stack-lbl" x="${padX + boardW + 6}" y="${coreTop - 8}">Silk</text>
      <text class="cv-stack-lbl" x="${padX + boardW + 6}" y="${coreTop + coreH / 2 + 3}">FR-4</text>
      ${bars}
    </svg>
    <div class="cv-stack-cap"><span>${esc(layerLabel(active))}</span><small>${count}L PCB</small></div>
  </div>`
}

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
    const label = layerLabel(name)
    return `<div class="cv-layer ${isShown ? '' : 'off'}">
      <button type="button" class="ctx-item ${name === active ? 'on' : ''}" data-pick="${esc(name)}" ${isCopper ? `aria-pressed="${name === active}" title="Work on ${esc(label)}"` : 'tabindex="-1" title="Names and part outlines"'}><i class="cv-layer-dot ${isCopper ? tone(name) : 'silk'}"></i><span>${esc(label)}</span></button>
      <button type="button" class="ctx-item cv-layer-eye" data-eye="${esc(name)}" aria-pressed="${isShown}" ${name === active ? 'disabled' : ''} title="${name === active ? 'The active layer stays visible' : isShown ? 'Hide' : 'Show'}" aria-label="Show ${esc(label)}">${icon(isShown ? 'eye' : 'eyeOff')}</button></div>`
  }
  const draw = () => {
    const now = state()
    const held = menu.contains(document.activeElement) ? document.activeElement.dataset : null
    menu.innerHTML = `${stackupSvg(layers, now)}${[...layers, SILK].map(name => row(name, now)).join('')}<div class="ctx-sep"></div><button type="button" class="ctx-item" data-all ${now.hidden.size ? '' : 'disabled'}>${icon('eye')}<span>Show all</span></button>`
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
    const target = event.target.closest('button, [data-stack-pick]')
    if (!target || target.disabled) return
    const { pick, stackPick, eye } = target.dataset
    const chosen = pick || stackPick
    if (chosen && chosen !== SILK) onPick(chosen)
    else if (chosen || eye) onToggle(chosen || eye)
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
  menu.querySelector('button[data-pick]')?.focus()
}
