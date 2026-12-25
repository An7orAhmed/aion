import { esc } from './core.js'
import { icon } from './icons.js'

const TYPES = {
  flutter: ['flutter', '#02569b'], dart: ['dart', '#0175c2'], next: ['next', '#111111'], react: ['react', '#149eca'], vite: ['vite', '#646cff'], expo: ['expo', '#4630eb'],
  'react-native': ['react', '#1f9fbf'], vue: ['vue', '#42b883'], nuxt: ['nuxt', '#00a86b'], svelte: ['svelte', '#ff3e00'], astro: ['astro', '#bc52ee'], electron: ['electron', '#47848f'],
  nest: ['nest', '#e0234e'], node: ['node', '#5fa04e'], python: ['python', '#3776ab'], django: ['django', '#0c4b33'], fastapi: ['fastapi', '#009688'], streamlit: ['streamlit', '#ff4b4b'],
  flask: ['flask', '#555555'], go: ['go', '#00add8'], swift: ['swift', '#f05138'], xcode: ['xcode', '#1575f9'], android: ['android', '#2e9e5b'], rust: ['rust', '#ce422b'],
  docker: ['docker', '#2496ed'], platformio: ['platformio', '#f5822a'], arduino: ['arduino', '#00979d'], 'esp-idf': ['espressif', '#e7352c'], zephyr: ['cpu', '#6e3fa3'], kicad: ['pcbMode', '#314cb0'],
  mplabx: ['microchip', '#e31b23'], stm32cube: ['st', '#03234b'], keil: ['keil', '#0a7cc1'], iar: ['cpu', '#d52b1e'], atmelstudio: ['microchip', '#3a6ea5'], mikroc: ['microchip', '#e5332a'],
  ccs: ['cpu', '#2c5aa0'], picbasic: ['microchip', '#8a2be2'], firmware: ['microchip', '#5a6b7b'], proteus: ['pcbMode', '#1d6fb8'], altium: ['altium', '#a5915f'], easyeda: ['easyeda', '#1765f2'],
  fusion: ['autodesk', '#ff6b00'], eagle: ['autodesk', '#e25b1d'], ltspice: ['wave', '#c8102e'], fritzing: ['wire', '#b52a2a'], make: ['hammer', '#6d6d6d'], kaggle: ['kaggle', '#20beff'],
  circuit: ['pcbMode', '#0f9d74'], enclosure: ['box3d', '#e8590c'], media: ['images', '#e0559a'], repo: ['git', '#f05032'], folder: ['folder', '#888888']
}

const FILES = [
  [/^package(-lock)?\.json$/, 'npm', '#cb3837'], [/^\.git/, 'git', '#f05032'], [/^(dockerfile|(docker-)?compose\.ya?ml)/, 'docker', '#2496ed'], [/^makefile$/, 'hammer', '#8a8a8a'],
  [/\.[cm]?jsx?$/, 'javascript', '#d4a800'], [/\.[cm]?tsx?$/, 'typescript', '#3178c6'], [/\.html?$/, 'html', '#e34f26'], [/\.(css|scss|less)$/, 'css', '#8a5cc9'],
  [/\.(md|mdx)$/, 'markdown', '#5b8fc7'], [/\.json[5c]?$/, 'json', '#a08b3a'], [/\.(py|pyi|ipynb)$/, 'python', '#3776ab'], [/\.dart$/, 'dart', '#0175c2'],
  [/\.swift$/, 'swift', '#f05138'], [/\.kts?$/, 'kotlin', '#7f52ff'], [/\.java$/, 'java', '#e76f00'], [/\.go$/, 'go', '#00add8'], [/\.rs$/, 'rust', '#ce422b'],
  [/\.[ch]$/, 'c', '#5c8dbc'], [/\.(cpp|cc|hpp|ino)$/, 'cpp', '#4a7fb5'], [/\.php$/, 'php', '#777bb4'], [/\.rb$/, 'ruby', '#cc342d'], [/\.vue$/, 'vue', '#42b883'], [/\.svelte$/, 'svelte', '#ff3e00'],
  [/\.(sh|bash|zsh)$/, 'shell', '#4eaa25'], [/\.kicad_\w+$/, 'pcbMode', '#5b74d6'], [/\.ah(sch|pcb)$/, 'pcbMode', '#0f9d74'], [/\.(ahcase|stl|3mf)$/, 'box3d', '#e8590c'],
  [/\.(png|jpe?g|gif|webp|svg|ico|bmp|heic)$/, 'fileImage', '#26a269'], [/\.(mp4|mov|mkv|webm|avi)$/, 'fileVideo', '#c061cb'], [/\.(mp3|wav|flac|m4a|ogg)$/, 'fileAudio', '#e0559a'],
  [/\.(zip|gz|tgz|rar|7z|xz|dmg)$/, 'fileZip', '#c08a2e'], [/\.(csv|tsv|xlsx?|ods)$/, 'fileSheet', '#1f9d55'], [/\.pdf$/, 'file', '#e5322d'], [/\.(ya?ml|toml|ini|cfg|conf|lock|plist)$/, 'fileCog'], [/\.(xml|sql|cs|lua|gradle|asm|s)$/, 'fileCode']
]

export const typeBadge = (type, cls = '') => {
  const [name, color] = TYPES[type] || TYPES.folder
  return `<span class="tbadge ${cls}" style="--c:${color}" title="${esc(type)}">${icon(name)}</span>`
}

export const fileIcon = name => {
  const [, glyph = 'file', color = 'var(--muted)'] = FILES.find(([rx]) => rx.test(name.toLowerCase())) || []
  return `<span class="ficon" style="color:${color}">${icon(glyph)}</span>`
}
