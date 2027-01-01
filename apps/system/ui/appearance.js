const root = document.documentElement

export const THEMES = [
  ['light', 'sun', 'Light', 'light'],
  ['paper', 'book', 'Paper', 'light'],
  ['frost', 'snow', 'Frost', 'light'],
  ['mint', 'leaf', 'Mint', 'light'],
  ['sakura', 'flower', 'Sakura', 'light'],
  ['dark', 'moon', 'Dark', 'dark'],
  ['midnight', 'eclipse', 'Midnight', 'dark'],
  ['forest', 'tree', 'Forest', 'dark'],
  ['mocha', 'coffee', 'Mocha', 'dark'],
  ['oled', 'eclipse', 'OLED Pitch', 'dark'],
  ['hc', 'contrast', 'High Contrast', 'dark'],
  ['jarvis', 'hud', 'JARVIS', 'dark'],
  ['phosphor', 'terminal', 'Phosphor', 'dark'],
  ['amber', 'gauge', 'Amber Deck', 'dark'],
  ['crimson', 'target', 'Crimson Ops', 'dark'],
  ['synthwave', 'zap', 'Synthwave', 'dark']
]

export const isLightTheme = theme => THEMES.some(([id, , , mode]) => id === theme && mode === 'light')

export const THEME_DEFAULTS = {
  dark: '#4b8ff0',
  light: '#2468d8',
  paper: '#b5541c',
  frost: '#0f7bd8',
  mint: '#0b7d57',
  sakura: '#d23f78',
  midnight: '#6d8dff',
  forest: '#4cc38a',
  mocha: '#e0915a',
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
  isLightTheme(theme)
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
  dispatchEvent(new Event('themechange'))
}

const modeOf = theme => isLightTheme(theme) ? 'light' : 'dark'
const rememberTheme = theme => localStorage.setItem(`theme.${modeOf(theme)}`, theme)

export function setTheme(name) {
  rememberTheme(currentTheme())
  rememberTheme(name)
  localStorage.setItem('theme', name)
  applyTheme(name)
}

const LOOK_KEYS = new Set(['theme', 'themeAccents', 'hud'])
const systemLight = matchMedia('(prefers-color-scheme: light)')
const wantedTheme = () => localStorage.getItem('theme') || (systemLight.matches ? 'light' : 'dark')

export function applyTheme(name = wantedTheme()) {
  root.dataset.theme = name
  applyAccent(name)
}

addEventListener('storage', ({ key }) => (key === null || LOOK_KEYS.has(key)) && applyTheme())
systemLight.addEventListener('change', () => localStorage.getItem('theme') || applyTheme())

export function nextModeTheme() {
  const mode = isLightTheme(currentTheme()) ? 'dark' : 'light'
  const last = localStorage.getItem(`theme.${mode}`)
  return THEMES.find(([id, , , themeMode]) => id === last && themeMode === mode) || THEMES.find(([id]) => id === mode)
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

const SLIDE_MS = 220
export const SIDE_LOOKS = [['full', 'Full height'], ['float', 'Floating']]
export const currentSideLook = () => document.documentElement.dataset.sideLook

export function setSideLook(look) {
  if (!SIDE_LOOKS.some(([id]) => id === look)) return
  document.documentElement.dataset.sideLook = look
  localStorage.setItem('sideLook', look)
  setTimeout(() => dispatchEvent(new Event('resize')), SLIDE_MS)
}
