const root = document.documentElement
const theme = localStorage.getItem('theme') || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
root.dataset.theme = theme
let accents = {}
try { accents = JSON.parse(localStorage.getItem('themeAccents') || '{}') } catch {}
const saved = accents[theme] || (theme === 'jarvis' ? localStorage.getItem('hud') : '')
if (saved) {
  root.style.setProperty('--accent', saved)
  root.style.setProperty('--accent-soft', `color-mix(in srgb, ${saved} 16%, transparent)`)
  root.style.setProperty('--glow', `0 0 12px color-mix(in srgb, ${saved} 45%, transparent)`)
  const m = /^#([0-9a-f]{6})$/i.exec(saved)
  if (m) {
    const n = parseInt(m[1], 16)
    const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
    root.style.setProperty('--accent-fg', lum > 0.58 ? '#000' : '#fff')
  }
}
root.style.setProperty('--hud', accents.jarvis || localStorage.getItem('hud') || '#00e5ff')
root.dataset.side = localStorage.getItem('side') || 'open'
root.dataset.sideLook = localStorage.getItem('sideLook') === 'float' ? 'float' : 'full'
