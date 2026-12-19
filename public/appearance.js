const root = document.documentElement

export const THEMES = [
  ['dark', 'moon', 'Dark'],
  ['light', 'sun', 'Light'],
  ['jarvis', 'hud', 'JARVIS'],
  ['oled', 'eclipse', 'OLED Pitch'],
  ['hc', 'contrast', 'High Contrast'],
  ['phosphor', 'terminal', 'Phosphor'],
  ['amber', 'gauge', 'Amber Deck'],
  ['crimson', 'target', 'Crimson Ops'],
  ['synthwave', 'zap', 'Synthwave']
]

export const THEME_DEFAULTS = {
  dark: '#3987e5',
  light: '#2a78d6',
  jarvis: '#00e5ff',
  oled: '#4ea8ff',
  hc: '#ffd400',
  phosphor: '#33ff66',
  amber: '#ffb000',
  crimson: '#ff3855',
  synthwave: '#ff2e97'
}

export const ACCENT_COLORS = [
  ['#00e5ff', 'Cyan'],
  ['#3d8bff', 'Blue'],
  ['#00ff9c', 'Green'],
  ['#ffb000', 'Amber'],
  ['#ff3b5c', 'Red'],
  ['#ff2e97', 'Magenta'],
  ['#b46bff', 'Violet'],
  ['#ffd400', 'Gold'],
  ['#f0f4ff', 'White']
]

export const accentSwatches = theme =>
  theme === 'light'
    ? ACCENT_COLORS.map(([c, label]) => c === '#f0f4ff' ? ['#18181b', 'Ink'] : [c, label])
    : ACCENT_COLORS

function loadAccents() {
  try { return JSON.parse(localStorage.getItem('themeAccents') || '{}') } catch { return {} }
}

function saveAccents(map) {
  localStorage.setItem('themeAccents', JSON.stringify(map))
}

function contrastFg(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return '#fff'
  const n = parseInt(m[1], 16)
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255
  return lum > 0.58 ? '#000' : '#fff'
}

export const currentTheme = () => root.dataset.theme

export function savedAccent(theme = currentTheme()) {
  const map = loadAccents()
  if (map[theme]) return map[theme]
  if (theme === 'jarvis') {
    const legacy = localStorage.getItem('hud')
    if (legacy && legacy.toLowerCase() !== THEME_DEFAULTS.jarvis) return legacy
  }
  return ''
}

export const currentAccent = (theme = currentTheme()) =>
  savedAccent(theme) || THEME_DEFAULTS[theme] || THEME_DEFAULTS.dark

export const hasCustomAccent = (theme = currentTheme()) => Boolean(savedAccent(theme))

export function applyAccent(theme = currentTheme()) {
  const color = savedAccent(theme)
  if (color) {
    root.style.setProperty('--accent', color)
    root.style.setProperty('--accent-soft', `color-mix(in srgb, ${color} 16%, transparent)`)
    root.style.setProperty('--glow', `0 0 12px color-mix(in srgb, ${color} 45%, transparent)`)
    root.style.setProperty('--accent-fg', contrastFg(color))
  } else {
    root.style.removeProperty('--accent')
    root.style.removeProperty('--accent-soft')
    root.style.removeProperty('--glow')
    root.style.removeProperty('--accent-fg')
  }
  root.style.setProperty('--hud', savedAccent('jarvis') || THEME_DEFAULTS.jarvis)
}

export function setTheme(name) {
  root.dataset.theme = name
  localStorage.setItem('theme', name)
  applyAccent(name)
}

export function setAccent(color, theme = currentTheme()) {
  const map = loadAccents()
  const norm = color ? color.toLowerCase() : ''
  if (!norm || norm === THEME_DEFAULTS[theme]) {
    delete map[theme]
    if (theme === 'jarvis') localStorage.removeItem('hud')
  } else {
    map[theme] = norm
    if (theme === 'jarvis') localStorage.setItem('hud', norm)
  }
  saveAccents(map)
  applyAccent(theme)
}

export function nextTheme() {
  const index = THEMES.findIndex(([id]) => id === currentTheme())
  return THEMES[(index + 1) % THEMES.length]
}
