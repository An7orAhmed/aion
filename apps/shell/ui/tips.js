let box = null
let timer = null

function hide() {
  clearTimeout(timer)
  box?.remove()
  box = null
}

function show(el) {
  hide()
  box = Object.assign(document.createElement('div'), { className: 'tipbox', textContent: el.dataset.tip })
  document.body.append(box)
  const r = el.getBoundingClientRect()
  const b = box.getBoundingClientRect()
  const below = r.bottom + b.height + 8 < innerHeight
  box.style.left = `${Math.max(6, Math.min(r.left + r.width / 2 - b.width / 2, innerWidth - b.width - 6))}px`
  box.style.top = `${below ? r.bottom + 6 : r.top - b.height - 6}px`
}

addEventListener('pointerover', e => {
  const el = e.target.closest?.('[data-tip]')
  if (!el) return
  if (el.contains(e.relatedTarget)) return
  hide()
  timer = setTimeout(() => el.isConnected && show(el), 350)
})
addEventListener('pointerout', e => {
  const el = e.target.closest?.('[data-tip]')
  if (el && !el.contains(e.relatedTarget)) hide()
})
addEventListener('pointerdown', hide, true)
addEventListener('scroll', hide, true)
addEventListener('blur', hide)

addEventListener('contextmenu', e => {
  if (!e.target.closest?.('input, textarea, [contenteditable=""], [contenteditable="true"], .cm-content')) e.preventDefault()
})
