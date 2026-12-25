import { rgbOf } from '../shared/mesh.js'

const FALLBACK = { accent: '#4b8ff0', ink: '#30343c' }

export function paletteOf(host) {
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const style = getComputedStyle(host)
  const read = (name, fallback) => {
    probe.fillStyle = fallback
    probe.fillStyle = style.getPropertyValue(name).trim() || fallback
    probe.fillRect(0, 0, 1, 1)
    return [...probe.getImageData(0, 0, 1, 1).data].slice(0, 3).map(value => value / 255)
  }
  return { accent: read('--accent', FALLBACK.accent), ink: read('--text', FALLBACK.ink) }
}

export function inkFor(color) {
  const rgb = rgbOf(color)
  const light = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11
  return light > 0.32 ? [...rgb.map(value => value * 0.3), 0.6] : [...rgb.map(value => value * 0.45 + 0.5), 0.4]
}
