import { esc } from './core.js'

export const TYPES = {
  flutter: ['Fl', '#02569b'], dart: ['Da', '#0175c2'], next: ['Nx', '#111111'], react: ['Re', '#149eca'], vite: ['Vi', '#646cff'], expo: ['Ex', '#4630eb'],
  'react-native': ['RN', '#1f9fbf'], vue: ['Vu', '#42b883'], nuxt: ['Nu', '#00a86b'], svelte: ['Sv', '#ff3e00'], astro: ['As', '#bc52ee'], electron: ['El', '#47848f'],
  nest: ['Ne', '#e0234e'], node: ['Js', '#5fa04e'], python: ['Py', '#3776ab'], django: ['Dj', '#0c4b33'], fastapi: ['Fa', '#009688'], streamlit: ['St', '#ff4b4b'],
  flask: ['Fk', '#555555'], go: ['Go', '#00add8'], swift: ['Sw', '#f05138'], xcode: ['Xc', '#1575f9'], android: ['An', '#2e9e5b'], rust: ['Rs', '#ce422b'], docker: ['Dk', '#2496ed'], platformio: ['Pi', '#f5822a'], arduino: ['Ar', '#00979d'], 'esp-idf': ['Es', '#e7352c'], zephyr: ['Ze', '#6e3fa3'], kicad: ['Ki', '#314cb0'], mplabx: ['MX', '#e31b23'], stm32cube: ['ST', '#03234b'], keil: ['Ke', '#0a7cc1'], iar: ['IA', '#d52b1e'], atmelstudio: ['AS', '#3a6ea5'], mikroc: ['mC', '#e5332a'], ccs: ['CC', '#2c5aa0'], picbasic: ['PB', '#8a2be2'], firmware: ['Hx', '#5a6b7b'], proteus: ['Pr', '#1d6fb8'], altium: ['Al', '#a5915f'], easyeda: ['EE', '#1765f2'], fusion: ['F3', '#ff6b00'], eagle: ['Ea', '#e25b1d'], ltspice: ['LT', '#c8102e'], fritzing: ['Fz', '#b52a2a'], make: ['Mk', '#6d6d6d'], research: ['Rd', '#7c5cff'], kaggle: ['Kg', '#20beff'], circuit: ['Ct', '#0f9d74'], media: ['Me', '#e0559a'], repo: ['Gi', '#f05032'], folder: ['··', '#888888']
}
export const typeBadge = (type, cls = '') => {
  const [label, color] = TYPES[type] || TYPES.folder
  return `<span class="tbadge ${cls}" style="--c:${color}" title="${esc(type)}">${label}</span>`
}
